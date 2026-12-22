/** Facts a key holder states, through a whole signing: in the file, and out of it again. */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';
import { createLocalEngine } from '@embedpdf/engine';
import type { DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';

import {
  addValidationInfo,
  buildDetachedCms,
  claimedBytes,
  claimedBytesOf,
  claimedEmailAddress,
  claimedText,
  claimedTextOf,
  createTestCertificateAuthority,
  createTestTimestampAuthority,
  EMAIL_ADDRESS_OID,
  parseDetachedCms,
  remoteSigner,
  sign,
  validateSignatures,
  type ClaimedAttribute,
  type RawSigner,
  type SignerPort,
  type TestCertificateAuthority,
  type TestSigner,
  type TestTimestampAuthority,
  type TrustPort,
} from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
const field = { kind: 'fqn', name: 'sig' } as const;
const DEPARTMENT = '2.25.329800735698586629295641978511506172918';
const RECORD = '2.25.268013497524874630210986470583029481552';
const EMAIL = 'marcus@example.com';

describe('facts stated inside a signature', () => {
  let engine: Engine;
  let bytes: Uint8Array;
  let ca: TestCertificateAuthority;
  let signer: TestSigner;
  let timestampAuthority: TestTimestampAuthority;
  let trust: TrustPort;
  let opened = 0;

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    ca = await createTestCertificateAuthority();
    signer = await ca.issueSigner({ commonName: 'Seal' });
    timestampAuthority = await createTestTimestampAuthority();
    trust = {
      anchors: async () => [ca.certificate],
      timestampAnchors: async () => [timestampAuthority.certificate],
    };
    bytes = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
  });
  afterAll(async () => {
    await engine.destroy();
  });

  async function withDocument<T>(
    body: (doc: DocumentHandle) => Promise<T>,
    of: Uint8Array = bytes,
  ): Promise<T> {
    const doc = await engine.open({ kind: 'bytes', id: `claims-${opened++}`, bytes: of });
    try {
      return await body(doc);
    } finally {
      await doc.close();
    }
  }

  const stating = (...claimedAttributes: NonNullable<RawSigner['claimedAttributes']>) => ({
    ...signer,
    claimedAttributes,
  });
  const facts = () => [
    claimedEmailAddress(EMAIL),
    claimedText(DEPARTMENT, 'Finance'),
    claimedBytes(RECORD, new Uint8Array(32).fill(7)),
  ];

  test('come back from a signature with a timestamp, long-term data and a document timestamp', async () => {
    await withDocument(async (doc) => {
      await sign(doc, { field, key: stating(...facts()), timestampAuthority });
      await addValidationInfo(doc, { trust, revocation: ca.revocation });
      await sign(doc, { kind: 'timestamp', key: timestampAuthority });

      const [signature, timestamp] = await validateSignatures(doc, { trust });
      expect(signature!.summary).toBe('valid');
      expect(signature!.longTerm.enabled).toBe(true);
      const claims = signature!.cms!.claimedAttributes;
      expect(claims).toEqual(facts());
      expect(claimedTextOf(claims.find((claim) => claim.oid === EMAIL_ADDRESS_OID)!)).toBe(EMAIL);
      expect(claimedBytesOf(claims[2]!)).toEqual(new Uint8Array(32).fill(7));
      expect(timestamp!.summary).toBe('valid');
      expect(timestamp!.cms!.claimedAttributes).toEqual([]);
    });
  });

  test('make the signature invalid when one is changed in the file', async () => {
    const signed = await withDocument(async (doc) => {
      await sign(doc, { field, key: stating(...facts()) });
      return new Uint8Array(await doc.download());
    });
    // `/Contents` is written in hex: change the first letter of the address, `m`, to `n`.
    const written = Buffer.from(signed).toString('latin1').toLowerCase();
    const at = written.indexOf(Buffer.from(EMAIL).toString('hex'));
    expect(at).toBeGreaterThan(0);
    signed[at + 1] = 'e'.charCodeAt(0);
    await withDocument(async (doc) => {
      const [signature] = await validateSignatures(doc, { trust });
      expect(signature!.summary).toBe('invalid');
    }, signed);
  });

  test('are counted in the room reserved', async () => {
    await withDocument(async (doc) => {
      const key = stating(claimedBytes(RECORD, new Uint8Array(20_000).fill(1)));
      const { signature } = await sign(doc, { field, key });
      expect(signature.signed).toBe(true);
      const [verdict] = await validateSignatures(doc, { trust });
      expect(verdict!.summary).toBe('valid');
      expect(claimedBytesOf(verdict!.cms!.claimedAttributes[0]!)).toHaveLength(20_000);
    });
  });

  test('are refused before anything is prepared, and before the key is asked', async () => {
    await withDocument(async (doc) => {
      const prepare = vi.spyOn(doc.signatures, 'prepare');
      const keySigns = vi.fn(signer.sign);
      const refused = (key: SignerPort, more: object = {}) =>
        expect(sign(doc, { field, key, ...more })).rejects.toMatchObject({
          code: 'InvalidArg',
          details: { field: expect.stringMatching(/^claimedAttributes/) },
        });
      const claim = claimedText(DEPARTMENT, 'Finance');
      await refused({ ...stating(claim, claim), sign: keySigns });
      await refused({ ...stating(claim), sign: keySigns }, { subFilter: 'adbe.pkcs7.detached' });
      // A service returns a finished signature: nothing could be added to it.
      const service = remoteSigner({ sign: ({ digest }) => keySigns(digest) });
      await refused({ ...service, claimedAttributes: [claim] } as SignerPort);
      expect(prepare).not.toHaveBeenCalled();
      expect(keySigns).not.toHaveBeenCalled();
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
    });
  });

  test('are the ones given when the signing started, whatever happens to them after', async () => {
    const alice = () => claimedEmailAddress('alice@example.com');
    const bob = () => claimedEmailAddress('bob@example.com');
    type Changeable = { claimedAttributes: ClaimedAttribute[] };
    const changes: Record<string, (key: Changeable) => void> = {
      'another list': (key) => void (key.claimedAttributes = [bob()]),
      'another claim in the list': (key) => void (key.claimedAttributes[0] = bob()),
      'other bytes in a value': (key) =>
        void key.claimedAttributes[0]!.values[0]!.set(new TextEncoder().encode('mallo'), 2),
      'an empty list': (key) => void (key.claimedAttributes.length = 0),
      'a claim that cannot be written': (key) =>
        void (key.claimedAttributes[0] = { oid: 'x', values: [] }),
    };
    for (const [what, change] of Object.entries(changes)) {
      await withDocument(async (doc) => {
        const key = { ...signer, claimedAttributes: [alice()] };
        const signing = sign(doc, { field, key });
        change(key);
        await signing;
        const [signature] = await validateSignatures(doc, { trust });
        expect(signature!.cms!.claimedAttributes, what).toEqual([alice()]);
      });
      await withDocument(async (doc) => {
        const key = { ...signer, claimedAttributes: [alice()] };
        await sign(doc, { field, key, afterPrepare: () => change(key) });
        const [signature] = await validateSignatures(doc, { trust });
        expect(signature!.cms!.claimedAttributes, `${what}, once prepared`).toEqual([alice()]);
      });
      const key = { ...signer, claimedAttributes: [alice()] };
      const building = buildDetachedCms({
        digest: new Uint8Array(32),
        hash: signer.hash,
        profile: 'cades-b',
        signer: key,
      });
      change(key);
      expect(parseDetachedCms(await building).claimedAttributes, what).toEqual([alice()]);
    }
  });

  test('do not mix when one key signs two documents at once', async () => {
    const key: { -readonly [K in keyof RawSigner]: RawSigner[K] } = { ...signer };
    const signedFor = (email: string) =>
      withDocument(async (doc) => {
        key.claimedAttributes = [claimedEmailAddress(email)];
        await sign(doc, { field, key });
        const [signature] = await validateSignatures(doc, { trust });
        return signature!.cms!.claimedAttributes.map(claimedTextOf);
      });
    const emails = ['alice@example.com', 'bob@example.com', 'carol@example.com'];
    expect(await Promise.all(emails.map(signedFor))).toEqual(emails.map((email) => [email]));
  });

  test('can be stated by a server that builds the signature from the digest alone', async () => {
    const onTheServer = (digest: Uint8Array) =>
      buildDetachedCms({ digest, hash: 'sha256', profile: 'cades-b', signer: stating(...facts()) });
    await withDocument(async (doc) => {
      await sign(doc, {
        field,
        key: remoteSigner({ sign: ({ digest }) => onTheServer(digest) }),
        timestampAuthority,
      });
      const [signature] = await validateSignatures(doc, { trust });
      expect(signature!.summary).toBe('valid');
      expect(signature!.cms!.claimedAttributes).toEqual(facts());
    });
  });
});
