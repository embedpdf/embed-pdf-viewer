import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test, vi, type MockInstance } from 'vitest';
import { createLocalEngine } from '@embedpdf/engine';
import { EngineErrorCode, type DocumentHandle, type Engine } from '@embedpdf/engine-core/runtime';

import { parseCmsInternal } from '../src/cms/parse';
import { checkTimestampToken, signatureValueOf } from '../src/cms/verify-timestamp';
import {
  buildDetachedCms,
  createTestSigner,
  createTestTimestampAuthority,
  httpTimestampAuthority,
  remoteSigner,
  sign,
  validateSignatures,
  type CmsSigner,
  type RawSigner,
  type TestSigner,
  type TestTimestampAuthority,
} from '../src/index';
import { roomFor } from '../src/room';
import { createIdentity, type TestIdentity, type TestKey } from './helpers/pki';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
const field = { kind: 'fqn', name: 'sig' } as const;
const STEP = 4096;
const roundedUp = (size: number) => Math.ceil(size / STEP) * STEP;

/**
 * A signer and its issuers, `length` certificates in all, every one with `key` and `padding`
 * bytes of filler. Each certificate is issued by the next.
 */
async function chainOf(length: number, key?: TestKey, padding?: number): Promise<RawSigner> {
  let issuer: TestIdentity | undefined;
  for (let depth = length - 1; depth >= 1; depth--) {
    issuer = await createIdentity({ commonName: `CA ${depth}`, issuer, ca: true, key, padding });
  }
  return (await createIdentity({ commonName: 'Signer', issuer, key, padding })).signer;
}

/** The CMS `key` makes for a SHA-256 digest. */
const cmsOf = (key: RawSigner) =>
  buildDetachedCms({ digest: new Uint8Array(32), hash: key.hash, profile: 'cades-b', signer: key });

const cmsSizeOf = async (key: RawSigner) => (await cmsOf(key)).byteLength;

/**
 * How much longer the signature value in `cms` can be: an ECDSA signature's DER is longest when
 * both its numbers have their first bit set, and RSA's has one length.
 */
function shortOfLongest(cms: Uint8Array, key: TestKey): number {
  if (key.name === 'RSA') return 0;
  const size = { 'P-256': 32, 'P-384': 48 }[key.curve];
  const longest = 2 + 2 * (2 + size + 1);
  return longest - signatureValueOf(parseCmsInternal(cms).signerInfo).byteLength;
}

/** What `roomFor()` throws for `input`. */
function refusalOf(input: Parameters<typeof roomFor>[0]): unknown {
  try {
    roomFor(input);
  } catch (error) {
    return error;
  }
  throw new Error('roomFor() did not refuse');
}

/** A raw key over `from` that counts how often it signs. */
function counting(from: RawSigner): RawSigner & { signed: number } {
  const key = {
    ...from,
    signed: 0,
    sign: (data: Uint8Array) => (key.signed++, from.sign(data)),
  };
  return key;
}

describe('the room a raw key is measured for', () => {
  const keys: { name: string; key: TestKey }[] = [
    { name: 'RSA 2048', key: { name: 'RSA', bits: 2048 } },
    { name: 'RSA 4096', key: { name: 'RSA', bits: 4096 } },
    { name: 'ECDSA P-256', key: { name: 'ECDSA', curve: 'P-256' } },
    { name: 'ECDSA P-384', key: { name: 'ECDSA', curve: 'P-384' } },
  ];

  for (const { name, key } of keys) {
    test(`${name}: a chain of one to four certificates is measured as the key signs it`, async () => {
      const full = await chainOf(4, key);
      for (let length = 1; length <= 4; length++) {
        const signer = { ...full, certificateChain: full.certificateChain.slice(0, length) };
        const cms = await cmsOf(signer);
        const size = cms.byteLength;
        const longest = size + shortOfLongest(cms, key);
        expect(
          refusalOf({
            key: signer,
            claims: null,
            profile: 'cades-b',
            contentsSizeBytes: longest - 1,
          }),
        ).toMatchObject({
          code: EngineErrorCode.SignatureRefused,
          details: { reason: 'too-large' },
        });
        expect(
          roomFor({ key: signer, claims: null, profile: 'cades-b', contentsSizeBytes: longest }),
        ).toBe(longest);

        // Small chains keep the defaults: the engine's, and 16384 with an authority.
        expect(size + 10240 + 64).toBeLessThanOrEqual(16384);
        expect(roomFor({ key: signer, claims: null, profile: 'cades-b' })).toBeUndefined();
        const timestampAuthority: CmsSigner = { kind: 'cms', sign: vi.fn() };
        expect(roomFor({ key: signer, claims: null, profile: 'cades-b', timestampAuthority })).toBe(
          16384,
        );
      }
    }, 60_000);
  }

  test('a chain larger than the default gets its size, rounded up, and a token 10 KB more', async () => {
    const signer = await chainOf(4, undefined, 2500);
    const size = await cmsSizeOf(signer);
    expect(size).toBeGreaterThan(8192);
    expect(roomFor({ key: signer, claims: null, profile: 'cades-b' })).toBe(roundedUp(size));
    const authority: CmsSigner = { kind: 'cms', sign: vi.fn() };
    expect(
      roomFor({ key: signer, claims: null, profile: 'cades-b', timestampAuthority: authority }),
    ).toBe(roundedUp(size + 10240 + 64));
    const declaring = { ...authority, maxCmsBytes: 3000 };
    expect(
      roomFor({ key: signer, claims: null, profile: 'cades-b', timestampAuthority: declaring }),
    ).toBe(roundedUp(size + 3000 + 64));
    expect(authority.sign).not.toHaveBeenCalled();
  }, 60_000);

  test('the PKCS#7 profile carries a signing time, and is measured with it', async () => {
    const signer = await chainOf(1);
    const cms = await buildDetachedCms({
      digest: new Uint8Array(32),
      hash: 'sha256',
      profile: 'pkcs7',
      signer,
      signingTime: new Date().toISOString(),
    });
    expect(
      refusalOf({
        key: signer,
        claims: null,
        profile: 'pkcs7',
        contentsSizeBytes: cms.byteLength - 1,
      }),
    ).toMatchObject({ details: { reason: 'too-large' } });
    expect(
      roomFor({ key: signer, claims: null, profile: 'pkcs7', contentsSizeBytes: cms.byteLength }),
    ).toBe(cms.byteLength);
  });
});

describe('the room sign() reserves', () => {
  let engine: Engine;
  let signer: TestSigner;
  let authority: TestTimestampAuthority;
  let bytes: Uint8Array;
  let opened = 0;

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    signer = await createTestSigner({ commonName: 'EmbedPDF test signer' });
    authority = await createTestTimestampAuthority();
    bytes = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
  });
  afterAll(async () => {
    await engine.destroy();
  });

  /** Run `body` on a fresh copy of the unsigned document. */
  async function withDocument<T>(body: (doc: DocumentHandle) => Promise<T>): Promise<T> {
    const doc = await engine.open({ kind: 'bytes', id: `room-${opened++}`, bytes });
    try {
      return await body(doc);
    } finally {
      await doc.close();
    }
  }

  /** The room `sign()` prepared with; `undefined` is the engine's default. */
  const roomPrepared = (prepare: MockInstance<DocumentHandle['signatures']['prepare']>) =>
    prepare.mock.calls[0]![0].contentsSizeBytes;

  /** A signing service over the test signer: a finished CMS for each digest. */
  const service = (maxCmsBytes?: number): CmsSigner =>
    remoteSigner({
      sign: ({ digest, algorithm }) =>
        buildDetachedCms({ digest, hash: algorithm as 'sha256', profile: 'cades-b', signer }),
      ...(maxCmsBytes !== undefined ? { maxCmsBytes } : {}),
    });

  test('a raw key whose signature and token need more than 16 KB signs in one go', async () => {
    // Four certificates the size of qualified ones with long policies: about 15.5 KB of CMS.
    const chain = await chainOf(4, undefined, 3000);
    const size = await cmsSizeOf(chain);
    const key = counting(chain);
    expect(size).toBeGreaterThan(15_000);
    expect(size).toBeLessThan(16384);

    // The room a timestamped signature had: the key signs, and the result is refused.
    await withDocument(async (doc) => {
      const refusal = sign(doc, {
        field,
        key,
        timestampAuthority: authority,
        contentsSizeBytes: 16384,
      });
      await expect(refusal).rejects.toMatchObject({
        code: EngineErrorCode.SignatureRefused,
        details: { reason: 'too-large' },
      });
      expect(key.signed).toBe(1);
    });

    await withDocument(async (doc) => {
      const prepare = vi.spyOn(doc.signatures, 'prepare');
      const result = await sign(doc, { field, key, timestampAuthority: authority });
      expect(result.status).toBe('completed');
      expect(key.signed).toBe(2);
      expect(roomPrepared(prepare)).toBe(roundedUp(size + 10240 + 64));

      const internal = parseCmsInternal(await doc.signatures.getContents(field));
      const stamp = await checkTimestampToken({
        token: internal.timestampTokens[0]!,
        stamped: { kind: 'bytes', bytes: signatureValueOf(internal.signerInfo) },
      });
      expect(stamp.verdict).toBe('valid');
      const [verdict] = await validateSignatures(doc);
      expect(verdict).toMatchObject({ integrity: 'valid', cryptography: 'valid' });
    });
  }, 60_000);

  test('a room a raw key cannot fit is refused before anything is prepared', async () => {
    const size = await cmsSizeOf(signer);
    const key = counting(signer);
    await withDocument(async (doc) => {
      const prepare = vi.spyOn(doc.signatures, 'prepare');
      const refusal = sign(doc, { field, key, contentsSizeBytes: 1024 });
      await expect(refusal).rejects.toMatchObject({
        code: EngineErrorCode.SignatureRefused,
        details: { reason: 'too-large' },
      });
      await expect(refusal).rejects.toThrow(`takes up to ${size} bytes and 1024 were asked for`);
      await expect(refusal).rejects.toThrow('pass `contentsSizeBytes: 4096`');
      expect(prepare).not.toHaveBeenCalled();
      expect(key.signed).toBe(0);
      expect((await doc.signatures.list()).signatures[0]!.signed).toBe(false);
    });
  });

  test("a CMS key's maxCmsBytes is the room it gets, with an authority's token on top", async () => {
    const cases: {
      key: CmsSigner;
      timestampAuthority?: CmsSigner;
      room: number | undefined;
    }[] = [
      { key: service(12_000), room: 12_288 },
      { key: service(12_000), timestampAuthority: authority, room: 24_576 },
      {
        key: service(12_000),
        timestampAuthority: { ...authority, maxCmsBytes: 3000 },
        room: 16_384,
      },
      // A size the defaults already hold gets the defaults.
      { key: service(1000), room: undefined },
      { key: service(1000), timestampAuthority: authority, room: 16_384 },
      // A key that declares nothing gets the defaults.
      { key: service(), room: undefined },
      { key: service(), timestampAuthority: authority, room: 16_384 },
    ];
    for (const { key, timestampAuthority, room } of cases) {
      await withDocument(async (doc) => {
        const prepare = vi.spyOn(doc.signatures, 'prepare');
        const result = await sign(doc, { field, key, timestampAuthority });
        expect(result.status).toBe('completed');
        expect(roomPrepared(prepare)).toBe(room);
      });
    }
  });

  test("the room a call asks for wins over a key's maxCmsBytes", async () => {
    await withDocument(async (doc) => {
      const prepare = vi.spyOn(doc.signatures, 'prepare');
      await sign(doc, { field, key: service(12_000), contentsSizeBytes: 4096 });
      expect(roomPrepared(prepare)).toBe(4096);
    });
  });

  test("a document timestamp's room is its authority's maxCmsBytes", async () => {
    for (const [key, room] of [
      [{ ...authority, maxCmsBytes: 9000 }, 12_288],
      [authority, undefined],
    ] as const) {
      await withDocument(async (doc) => {
        const prepare = vi.spyOn(doc.signatures, 'prepare');
        const result = await sign(doc, { field, kind: 'timestamp', key });
        expect(result.status).toBe('completed');
        expect(roomPrepared(prepare)).toBe(room);
      });
    }
  });

  test('a maxCmsBytes that is no size is refused before anything is prepared', async () => {
    for (const maxCmsBytes of [0, 1.5, 4 * 1024 * 1024 + 1]) {
      for (const input of [
        { key: service(maxCmsBytes) },
        { key: signer, timestampAuthority: { ...authority, maxCmsBytes } },
      ]) {
        await withDocument(async (doc) => {
          const prepare = vi.spyOn(doc.signatures, 'prepare');
          await expect(sign(doc, { field, ...input })).rejects.toMatchObject({
            code: EngineErrorCode.InvalidArg,
            details: { field: 'maxCmsBytes' },
          });
          expect(prepare).not.toHaveBeenCalled();
        });
      }
    }
  });

  test('remoteSigner() and httpTimestampAuthority() carry maxCmsBytes, and only when given', () => {
    expect(service(12_000).maxCmsBytes).toBe(12_000);
    expect('maxCmsBytes' in service()).toBe(false);
    const url = 'https://tsa.example.com/';
    expect(httpTimestampAuthority({ url, maxCmsBytes: 9000 }).maxCmsBytes).toBe(9000);
    expect('maxCmsBytes' in httpTimestampAuthority({ url })).toBe(false);
  });
});
