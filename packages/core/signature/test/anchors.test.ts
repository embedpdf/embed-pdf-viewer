/**
 * Whom a check trusts, and for what: anchors with a use, a source and limits, several sources
 * at once, and sources that can't answer. Paths are judged on their own first, then in a signed
 * document, where revocation and long-term validation follow the same rules.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createLocalEngine } from '@embedpdf/engine';
import {
  EngineError,
  EngineErrorCode,
  type DocumentHandle,
  type Engine,
} from '@embedpdf/engine-core/runtime';

import { certificateFromDer, parseCmsInternal } from '../src/cms/parse';
import { checkTimestampToken } from '../src/cms/verify-timestamp';
import { buildCrl, issueCertificate, type Issuer } from '../src/signers/test-authority';
import { validateChainAmong, validateTimestampAuthority } from '../src/trust';
import {
  addValidationInfo,
  buildDetachedCms,
  combineTrust,
  generateSigningKeyPair,
  sign,
  trustedCertificates,
  validateChain,
  validateSignatures,
  webCryptoSigner,
  type CmsSigner,
  type RawSigner,
  type RevocationRequest,
  type TrustAnchor,
  type TrustPort,
  type TrustRequest,
  type TrustSourceGap,
  type TrustUse,
  type ValidationTime,
} from '../src/index';
import {
  createAuthorityRoot,
  createIdentity,
  createTimestampAuthorityIdentity,
  reissued,
  type TestIdentity,
} from './helpers/pki';
import { buildTestToken } from './helpers/tokens';

const digest = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);
const stamped = { kind: 'digest', digest, algorithm: 'sha256' } as const;
const MINUTE = 60 * 1000;
const HOUR = 60 * MINUTE;
const DAY = 24 * HOUR;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
const at = (time: Date): ValidationTime => ({
  kind: 'timestamp',
  genTime: time.toISOString(),
  tokenVerified: true,
});
const hexes = (path: readonly Uint8Array[] | null | undefined) =>
  path ? path.map((der) => Buffer.from(der).toString('hex')) : null;

/** A CAdES signature by `signer`, carrying `carried` after the signer's own certificate. */
function signatureBy(signer: TestIdentity, carried: Uint8Array[] = []): Promise<Uint8Array> {
  const key: RawSigner = { ...signer.signer, certificateChain: [signer.certificate, ...carried] };
  return buildDetachedCms({ digest, hash: 'sha256', profile: 'cades-b', signer: key });
}

/** A verified token of `authority`, with the trust verdict for its authority. */
async function authorityTrust(authority: TestIdentity, trust: TrustPort) {
  const genTime = new Date();
  const token = await buildTestToken({ digest, authority: authority.signer, genTime });
  const check = await checkTimestampToken({ token, stamped });
  expect(check.verdict).toBe('valid');
  return validateTimestampAuthority({ token: check.token!, trust, genTime });
}

/** A source that isn't the app's own, as a list is: every anchor of it named `name`. */
function listPort(
  name: string,
  anchors: Omit<TrustAnchor, 'source'>[],
  missing: TrustSourceGap[] = [],
): TrustPort & { requests: TrustRequest[] } {
  const requests: TrustRequest[] = [];
  return {
    requests,
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async (request) => {
      requests.push(request);
      return {
        anchors: anchors.map((anchor) => ({ ...anchor, source: { kind: 'other', name } })),
        missing,
      };
    },
  };
}

const latin1 = (bytes: Uint8Array) => new TextDecoder('latin1').decode(bytes);

/** The body of object `number` as the last revision of `text` writes it. */
function latestObject(text: string, number: string): string {
  const bodies = [
    ...text.matchAll(new RegExp(`(?:^|\\s)${number} 0 obj\\s*([\\s\\S]*?)endobj`, 'g')),
  ];
  return bodies[bodies.length - 1]![1]!;
}

/** `bytes` with one more revision, unsigned, that writes `objects` (by number) again. */
function withLaterRevision(bytes: Uint8Array, objects: Record<string, string>): Uint8Array {
  const text = latin1(bytes);
  const last = (pattern: RegExp) => [...text.matchAll(pattern)].pop()![1]!;
  let out = text.endsWith('\n') ? text : `${text}\n`;
  let table = 'xref\n0 1\n0000000000 65535 f \n';
  for (const [number, body] of Object.entries(objects)) {
    table += `${number} 1\n${String(out.length).padStart(10, '0')} 00000 n \n`;
    out += `${number} 0 obj\n${body.trim()}\nendobj\n`;
  }
  const at = out.length;
  out +=
    `${table}trailer\n<< /Size ${last(/\/Size (\d+)/g)} /Root ${last(/\/Root (\d+) 0 R/g)} 0 R` +
    ` /Prev ${last(/startxref\s+(\d+)/g)} >>\nstartxref\n${at}\n%%EOF\n`;
  return Uint8Array.from(out, (character) => character.charCodeAt(0));
}

/** `doc`, its signatures answered by `changed` where it says, and by `doc` elsewhere. */
function withSignatures(
  doc: DocumentHandle,
  changed: Partial<Record<keyof DocumentHandle['signatures'], () => Promise<unknown>>>,
): DocumentHandle {
  const signatures = new Proxy(doc.signatures, {
    get: (target, key) =>
      key in changed
        ? changed[key as keyof typeof changed]
        : (Reflect.get(target, key) as (...args: unknown[]) => unknown).bind(target),
  });
  return new Proxy(doc, {
    get: (target, key) => (key === 'signatures' ? signatures : Reflect.get(target, key)),
  });
}

const gapOf = (name: string, reason: TrustSourceGap['reason']): TrustSourceGap => ({
  source: { kind: 'other', name },
  reason,
  detail: null,
});

describe('trustedCertificates()', () => {
  test('an entry vouches for every use, named after its certificate, unless it says otherwise', async () => {
    const root = await createAuthorityRoot('Acme root');
    const port = trustedCertificates([
      { certificate: root.certificate },
      { certificate: root.certificate, uses: ['timestamps'], name: 'Acme time' },
    ]);
    const answer = await port.trustAnchors!({
      use: 'signatures',
      at: new Date().toISOString(),
      atKind: 'now',
      check: {},
      certificate: root.certificate,
      candidates: [],
    });
    expect(answer.missing).toEqual([]);
    expect(answer.anchors.map(({ uses, source }) => ({ uses, source }))).toEqual([
      {
        uses: ['signatures', 'certification', 'timestamps'],
        source: { kind: 'app', name: 'Acme root' },
      },
      { uses: ['timestamps'], source: { kind: 'app', name: 'Acme time' } },
    ]);
  });

  test('an entry whose certificate cannot be read fails at once', () => {
    let caught: unknown;
    try {
      trustedCertificates([{ certificate: new Uint8Array([1, 2, 3]) }]);
    } catch (error) {
      caught = error;
    }
    expect(EngineError.is(caught, EngineErrorCode.InvalidArg)).toBe(true);
    expect((caught as EngineError).details).toMatchObject({ field: 'certificate', index: 0 });
  });

  test('a caller that knows only the older members sees nothing', async () => {
    const root = await createAuthorityRoot('a root');
    const ports = [
      trustedCertificates([{ certificate: root.certificate, uses: ['timestamps'] }]),
      combineTrust(
        listPort('a list', [
          {
            certificate: root.certificate,
            uses: ['signatures'],
            policies: ['1.3.6.1.4.1.32473.2'],
          },
        ]),
        { anchors: async () => [root.certificate] },
      ),
    ];
    for (const port of ports) {
      expect(await port.anchors()).toEqual([]);
      expect(await port.timestampAnchors!()).toEqual([]);
    }
  });
});

describe('only our seal', () => {
  let issuer: TestIdentity;
  let seal: TestIdentity;
  let other: TestIdentity;
  const ours = (signers = [seal.certificate]) =>
    trustedCertificates([
      { certificate: issuer.certificate, signers, uses: ['signatures'], name: 'Acme seal' },
    ]);

  beforeAll(async () => {
    issuer = await createAuthorityRoot('Acme issuing authority');
    seal = await createIdentity({ commonName: 'Acme seal', issuer });
    other = await createIdentity({ commonName: 'another customer', issuer });
  });

  test('the seal reads trusted, through the name the app gave it', async () => {
    const verdict = await validateChain(await signatureBy(seal, [issuer.certificate]), ours());
    expect(verdict).toMatchObject({
      status: 'trusted',
      trustedThrough: { kind: 'app', name: 'Acme seal' },
      gaps: [],
    });
    expect(verdict.problem).toBeUndefined();
    expect(hexes(verdict.path)).toEqual(hexes([seal.certificate, issuer.certificate]));
  });

  test('the issuer can be missing from the signature: it is the anchor', async () => {
    expect((await validateChain(await signatureBy(seal), ours())).status).toBe('trusted');
  });

  test('listing both an issued signer and its issuer allows the issuer path', async () => {
    const cms = await signatureBy(seal);
    for (const anchors of [
      [seal.certificate, issuer.certificate],
      [issuer.certificate, seal.certificate],
    ]) {
      const verdict = await validateChain(cms, { anchors: async () => anchors });
      expect(verdict.status).toBe('trusted');
      expect(hexes(verdict.path)).toEqual(hexes([seal.certificate, issuer.certificate]));
    }
  });

  test('another signer under the same issuer is refused', async () => {
    const verdict = await validateChain(await signatureBy(other, [issuer.certificate]), ours());
    expect(verdict).toMatchObject({ status: 'untrusted', problem: 'outside-limits' });
    expect(verdict.reason).toBe(
      '"Acme seal" vouches only for the certificates it names, and "another customer" is not one of them',
    );
    expect(verdict.path).toBeUndefined();
  });

  test('two pins, while a seal is being replaced', async () => {
    const renewed = await createIdentity({ commonName: 'Acme seal', issuer });
    const port = ours([seal.certificate, renewed.certificate]);
    for (const signer of [seal, renewed]) {
      expect((await validateChain(await signatureBy(signer), port)).status).toBe('trusted');
    }
    expect((await validateChain(await signatureBy(renewed), ours())).status).toBe('untrusted');
  });

  test('a certificate issued again with the same name and key is another certificate', async () => {
    const copy = await reissued(seal, issuer);
    const cms = await buildDetachedCms({
      digest,
      hash: 'sha256',
      profile: 'cades-b',
      signer: { ...seal.signer, certificateChain: [copy, issuer.certificate] },
    });
    expect(await validateChain(cms, ours())).toMatchObject({
      status: 'untrusted',
      problem: 'outside-limits',
    });
  });

  test("listing the seal's own certificate says to list its issuer instead", async () => {
    const verdict = await validateChain(await signatureBy(seal, [issuer.certificate]), {
      anchors: async () => [seal.certificate],
    });
    expect(verdict.status).toBe('untrusted');
    expect(verdict.reason).toBe(
      '"Acme seal" is trusted without the certificate that issued it, so nobody could say ' +
        'whether it was withdrawn: trust its issuer, with this certificate as its signer',
    );
    expect(verdict.problem).toBe('no-path');
  });

  test('listing an issued seal alone gives guidance even when its issuer is absent', async () => {
    const verdict = await validateChain(await signatureBy(seal), {
      anchors: async () => [seal.certificate],
    });
    expect(verdict.status).toBe('untrusted');
    expect(verdict.reason).toContain('trust its issuer');
    expect(verdict.withoutIssuer).toEqual(seal.certificate);
  });

  test('a certificate that signed itself is its own root', async () => {
    const own = await createIdentity({ commonName: 'a seal of its own', ca: true });
    const verdict = await validateChain(
      await signatureBy(own),
      trustedCertificates([{ certificate: own.certificate }]),
    );
    expect(verdict).toMatchObject({
      status: 'trusted',
      trustedThrough: { kind: 'app', name: 'a seal of its own' },
    });
  });

  test("a certificate that signed itself needn't be a certificate authority", async () => {
    // The shapes real self-signed signers have: a digital ID Acrobat made carries no basic
    // constraints, and some services sign with a version 1 certificate, which has no extensions.
    const shapes = [
      await createIdentity({ commonName: 'no basic constraints', ca: null }),
      await createIdentity({ commonName: 'not a certificate authority', ca: false }),
      await createIdentity({ commonName: 'version 1', version: 1 }),
    ];
    for (const own of shapes) {
      const cms = await signatureBy(own);
      for (const trust of [
        trustedCertificates([{ certificate: own.certificate }]),
        { anchors: async () => [own.certificate] },
      ]) {
        const verdict = await validateChain(cms, trust);
        expect(verdict.reason).toBeUndefined();
        expect(verdict.status).toBe('trusted');
        expect(hexes(verdict.path)).toEqual(hexes([own.certificate, own.certificate]));
      }
    }
  });

  test('a certificate that signed itself is trusted only within its own dates', async () => {
    const own = await createIdentity({
      commonName: 'an expired seal of its own',
      ca: null,
      notBefore: daysAgo(30),
      notAfter: daysAgo(10),
    });
    const cms = await signatureBy(own);
    const trust = trustedCertificates([{ certificate: own.certificate }]);
    expect(await validateChain(cms, trust)).toMatchObject({
      status: 'untrusted',
      problem: 'outside-dates',
    });
    expect((await validateChain(cms, trust, at(daysAgo(20)))).status).toBe('trusted');
  });
});

describe('paths', () => {
  test('an issuing anchor that did not sign itself', async () => {
    const root = await createAuthorityRoot('a root');
    const intermediate = await createAuthorityRoot('an intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const verdict = await validateChain(
      await signatureBy(signer, [intermediate.certificate]),
      trustedCertificates([{ certificate: intermediate.certificate }]),
    );
    expect(verdict.status).toBe('trusted');
    expect(hexes(verdict.path)).toEqual(hexes([signer.certificate, intermediate.certificate]));
  });

  test('source order picks the displayed path, with or without a carried issuer', async () => {
    const root = await createAuthorityRoot('a root');
    const issuer = await createAuthorityRoot('the issuer', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer });
    const short = [signer.certificate, issuer.certificate];
    const long = [...short, root.certificate];
    for (const carried of [[], [issuer.certificate]]) {
      const cms = await signatureBy(signer, carried);
      const farther = await validateChain(cms, {
        anchors: async () => [root.certificate, issuer.certificate],
      });
      const closer = await validateChain(cms, {
        anchors: async () => [issuer.certificate, root.certificate],
      });
      expect(hexes(farther.path)).toEqual(hexes(long));
      expect(hexes(closer.path)).toEqual(hexes(short));
    }
  });

  test('an anchor on the way to another never widens its own limits', async () => {
    const root = await createAuthorityRoot('a root');
    const issuer = await createAuthorityRoot('the issuer', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer });
    const cms = await signatureBy(signer);
    const limited = trustedCertificates([
      { certificate: issuer.certificate, uses: ['timestamps'] },
    ]);
    const blocked = trustedCertificates([{ certificate: root.certificate, signers: [] }]);
    const allowed = listPort('the root', [{ certificate: root.certificate, uses: ['signatures'] }]);
    expect(await validateChain(cms, combineTrust(limited, blocked))).toMatchObject({
      status: 'untrusted',
      problem: 'outside-limits',
    });
    for (const trust of [combineTrust(limited, allowed), combineTrust(allowed, limited)]) {
      expect(await validateChain(cms, trust)).toMatchObject({
        status: 'untrusted',
        problem: 'outside-limits',
        reason: '"the issuer" is not trusted for signatures',
      });
    }
    expect(allowed.requests[0]!.candidates).toEqual([]);
    expect(
      await validateChain(await signatureBy(signer, [issuer.certificate]), allowed),
    ).toMatchObject({
      status: 'trusted',
      trustedThrough: { name: 'the root' },
    });
  });

  test('an anchor on the way holds the path to its signers, policies and periods', async () => {
    const policy = '1.3.6.1.4.1.32473.2.1';
    const root = await createAuthorityRoot('a root');
    // An anchor's own certificate needn't name a policy, on the way or at the end.
    const issuer = await createAuthorityRoot('the issuer', root);
    const seal = await createIdentity({ commonName: 'the seal', issuer, policies: [policy] });
    const other = await createIdentity({ commonName: 'someone else', issuer });
    const rootList = listPort('the root', [
      { certificate: root.certificate, uses: ['signatures'] },
    ]);
    const judged = async (signer: TestIdentity, limits: Partial<TrustAnchor>) =>
      validateChain(
        await signatureBy(signer, [issuer.certificate]),
        combineTrust(
          rootList,
          listPort('the issuer', [
            { certificate: issuer.certificate, uses: ['signatures'], ...limits },
          ]),
        ),
      );
    expect(await judged(other, { signers: [seal.certificate] })).toMatchObject({
      status: 'untrusted',
      reason:
        '"the issuer" vouches only for the certificates it names, and "someone else" is not one of them',
    });
    expect(await judged(other, { policies: [policy] })).toMatchObject({
      status: 'untrusted',
      reason: '"someone else" was not issued under a policy "the issuer" accepts',
    });
    const ended = new Date(Date.now() - DAY).toISOString();
    expect(
      await judged(seal, { periods: [{ from: daysAgo(30).toISOString(), until: ended }] }),
    ).toMatchObject({ status: 'untrusted', problem: 'outside-limits' });
    for (const limits of [{ signers: [seal.certificate] }, { policies: [policy] }]) {
      expect(await judged(seal, limits)).toMatchObject({
        status: 'trusted',
        trustedThrough: { name: 'the root' },
      });
    }
  });

  test('a listed key holds every certificate for it, whatever its name', async () => {
    const root = await createAuthorityRoot('a root');
    const issuer = await createAuthorityRoot('the issuer', root);
    const renamed = await createIdentity({
      commonName: 'the issuer, under another name',
      issuer: root,
      ca: true,
      keys: issuer.keys,
    });
    const signer = await createIdentity({ commonName: 'the signer', issuer });
    const trust = combineTrust(
      listPort('the root', [{ certificate: root.certificate, uses: ['signatures'] }]),
      trustedCertificates([{ certificate: renamed.certificate, uses: ['timestamps'] }]),
    );
    expect(
      await validateChain(await signatureBy(signer, [issuer.certificate]), trust),
    ).toMatchObject({
      status: 'untrusted',
      problem: 'outside-limits',
      reason: '"the issuer, under another name" is not trusted for signatures',
    });
  });

  test('the certificate that signed is held to its own listing too', async () => {
    const root = await createAuthorityRoot('a root');
    const authority = await createAuthorityRoot('an authority that signs', root);
    const trust = combineTrust(
      listPort('the root', [{ certificate: root.certificate, uses: ['signatures'] }]),
      trustedCertificates([{ certificate: authority.certificate, uses: ['timestamps'] }]),
    );
    expect(await validateChain(await signatureBy(authority), trust)).toMatchObject({
      status: 'untrusted',
      problem: 'outside-limits',
      reason: '"an authority that signs" is not trusted for signatures',
    });
  });

  test('an anchor trusted for the other use vouches for nothing here', async () => {
    const root = await createAuthorityRoot('a root');
    const signer = await createIdentity({ commonName: 'the signer', issuer: root });
    const forTime = trustedCertificates([
      { certificate: root.certificate, uses: ['timestamps'], name: 'time only' },
    ]);
    const verdict = await validateChain(await signatureBy(signer), forTime);
    expect(verdict).toMatchObject({ status: 'untrusted', problem: 'outside-limits' });
    expect(verdict.reason).toBe('"time only" is not trusted for signatures');

    const authority = await createTimestampAuthorityIdentity('a clock', root);
    const forSigners = trustedCertificates([
      { certificate: root.certificate, uses: ['signatures'], name: 'signers only' },
    ]);
    expect(await authorityTrust(authority, forSigners)).toMatchObject({
      status: 'untrusted',
      problem: 'outside-limits',
      reason: '"signers only" is not trusted for timestamps',
    });
    expect((await authorityTrust(authority, forTime)).status).toBe('trusted');
  });

  test('a policy on the whole path, and on the signer only', async () => {
    const policy = '1.3.6.1.4.1.32473.2.1';
    const another = '1.3.6.1.4.1.32473.2.2';
    const root = await createAuthorityRoot('a root with policies');
    const issuers = {
      named: await createIdentity({
        commonName: 'names it',
        issuer: root,
        ca: true,
        policies: [policy],
      }),
      any: await createIdentity({
        commonName: 'names any policy',
        issuer: root,
        ca: true,
        policies: ['2.5.29.32.0'],
      }),
      none: await createIdentity({ commonName: 'names none', issuer: root, ca: true }),
    };
    const judged = async (
      issuer: TestIdentity,
      signerPolicies: string[],
      policiesOn: 'path' | 'signer' | undefined,
    ) => {
      const signer = await createIdentity({
        commonName: 'the signer',
        issuer,
        policies: signerPolicies,
      });
      const port = listPort('a list', [
        {
          certificate: root.certificate,
          uses: ['signatures'],
          policies: [policy],
          ...(policiesOn ? { policiesOn } : {}),
        },
      ]);
      const verdict = await validateChain(await signatureBy(signer, [issuer.certificate]), port);
      return verdict.problem ?? verdict.status;
    };
    const cases: [TestIdentity, string[], 'path' | 'signer' | undefined, string][] = [
      [issuers.named, [policy], 'path', 'trusted'],
      [issuers.named, [policy], undefined, 'trusted'],
      [issuers.any, [policy], 'path', 'trusted'],
      [issuers.none, [policy], 'path', 'outside-limits'],
      [issuers.none, [policy], undefined, 'outside-limits'],
      [issuers.none, [policy], 'signer', 'trusted'],
      [issuers.named, [another], 'path', 'outside-limits'],
      [issuers.named, [another], 'signer', 'outside-limits'],
      [issuers.named, [], 'signer', 'outside-limits'],
    ];
    for (const [issuer, signerPolicies, policiesOn, expected] of cases) {
      expect(await judged(issuer, signerPolicies, policiesOn), `${policiesOn}`).toBe(expected);
    }
  });

  test('a time outside every period', async () => {
    const longValid = { notBefore: daysAgo(60) };
    const root = await createAuthorityRoot('a root', undefined, longValid);
    const signer = await createIdentity({ commonName: 'the signer', issuer: root, ...longValid });
    const cms = await signatureBy(signer);
    const port = (periods: TrustAnchor['periods']) =>
      listPort('a list', [{ certificate: root.certificate, uses: ['signatures'], periods }]);
    const periods = [
      { from: daysAgo(10).toISOString(), until: daysAgo(5).toISOString() },
      { from: daysAgo(3).toISOString(), until: daysAgo(2).toISOString() },
    ];

    const now = await validateChain(cms, port(periods));
    expect(now).toMatchObject({ status: 'untrusted', problem: 'outside-limits' });
    expect(now.reason).toMatch(/^"a list" did not count at /);
    expect((await validateChain(cms, port(periods), at(daysAgo(7)))).status).toBe('trusted');
    expect((await validateChain(cms, port(periods), at(daysAgo(2.5)))).status).toBe('trusted');
    expect((await validateChain(cms, port(periods), at(daysAgo(4)))).status).toBe('untrusted');
    // From is in the period, until is not.
    const from = new Date(periods[0]!.from);
    const until = new Date(periods[0]!.until!);
    expect((await validateChain(cms, port(periods), at(from))).status).toBe('trusted');
    expect((await validateChain(cms, port(periods), at(until))).status).toBe('untrusted');
    // A period with no end.
    const open = port([{ from: daysAgo(1).toISOString(), until: null }]);
    expect((await validateChain(cms, open)).status).toBe('trusted');
  });

  test('two sources with the same certificate and different limits', async () => {
    const root = await createAuthorityRoot('a shared root');
    const seal = await createIdentity({ commonName: 'the seal', issuer: root });
    const other = await createIdentity({ commonName: 'someone else', issuer: root });
    const limited = trustedCertificates([
      { certificate: root.certificate, signers: [seal.certificate], name: 'only the seal' },
    ]);
    const everyone = listPort('everyone', [
      { certificate: root.certificate, uses: ['signatures'] },
    ]);

    const someone = await signatureBy(other);
    expect(await validateChain(someone, limited)).toMatchObject({
      status: 'untrusted',
      problem: 'outside-limits',
    });
    for (const port of [combineTrust(limited, everyone), combineTrust(everyone, limited)]) {
      expect(await validateChain(someone, port)).toMatchObject({
        status: 'trusted',
        trustedThrough: { kind: 'other', name: 'everyone' },
      });
    }

    const sealed = await signatureBy(seal);
    expect((await validateChain(sealed, combineTrust(limited, everyone))).trustedThrough).toEqual({
      kind: 'app',
      name: 'only the seal',
    });
    expect((await validateChain(sealed, combineTrust(everyone, limited))).trustedThrough).toEqual({
      kind: 'other',
      name: 'everyone',
    });
  });

  test('a certificate that signed itself, from two sources: each vouches within its own limits', async () => {
    const own = await createIdentity({ commonName: 'a seal that signed itself' });
    const cms = await signatureBy(own);
    const limited = trustedCertificates([
      { certificate: own.certificate, uses: ['timestamps'], name: 'time only' },
    ]);
    const everyone = listPort('everyone', [{ certificate: own.certificate, uses: ['signatures'] }]);
    for (const trust of [combineTrust(limited, everyone), combineTrust(everyone, limited)]) {
      expect(await validateChain(cms, trust)).toMatchObject({
        status: 'trusted',
        trustedThrough: { name: 'everyone' },
      });
    }
  });

  test('the same sources in any order: one answer, and the first that vouches is named', async () => {
    const root = await createAuthorityRoot('a list root');
    const intermediate = await createAuthorityRoot('our issuer', root);
    const signer = await createIdentity({ commonName: 'the seal', issuer: intermediate });
    const own = trustedCertificates([
      { certificate: intermediate.certificate, signers: [signer.certificate], name: 'our seal' },
    ]);
    const list = listPort('a list', [{ certificate: root.certificate, uses: ['signatures'] }]);
    const cms = await signatureBy(signer, [intermediate.certificate]);

    const first = await validateChain(cms, combineTrust(own, list));
    const second = await validateChain(cms, combineTrust(list, own));
    expect(first).toMatchObject({ status: 'trusted', trustedThrough: { name: 'our seal' } });
    expect(second).toMatchObject({ status: 'trusted', trustedThrough: { name: 'a list' } });
    expect(hexes(first.path)).toEqual(hexes([signer.certificate, intermediate.certificate]));
    expect(hexes(second.path)).toEqual(
      hexes([signer.certificate, intermediate.certificate, root.certificate]),
    );
  });

  test('a service trusted today cannot vouch for a token issued before its first period', async () => {
    const authority = await createTimestampAuthorityIdentity('listed later', undefined, {
      notBefore: daysAgo(30),
    });
    const genTime = daysAgo(20);
    const token = await buildTestToken({ digest, authority: authority.signer, genTime });
    const check = await checkTimestampToken({ token, stamped });
    const current = {
      certificate: authority.certificate,
      uses: ['timestamps'] as const,
      periods: [{ from: daysAgo(1).toISOString(), until: null }],
    };
    const past = {
      ...current,
      periods: [{ from: daysAgo(25).toISOString(), until: daysAgo(10).toISOString() }],
    };
    const evaluate = (...records: Omit<TrustAnchor, 'source'>[]) =>
      validateTimestampAuthority({
        token: check.token!,
        trust: listPort('clock', records),
        genTime,
      });
    const refused = { status: 'untrusted', problem: 'outside-limits' };
    expect(await evaluate(current)).toMatchObject(refused);
    expect(await evaluate(past)).toMatchObject(refused);
    expect(await evaluate(current, { ...past, uses: ['signatures'] })).toMatchObject(refused);
    expect(await evaluate(current, { ...past, signers: [] })).toMatchObject(refused);
    // A restriction on this key cannot supply the missing trust record at issuance.
    const limited = listPort('clock', [current]);
    const restricted = await validateTimestampAuthority({
      token: check.token!,
      trust: {
        ...limited,
        trustAnchors: async (request) => ({
          ...(await limited.trustAnchors!(request)),
          restrictions: [{ ...past, source: { kind: 'app', name: 'past limits' } }],
        }),
      },
      genTime,
    });
    expect(restricted).toMatchObject(refused);
    expect(await evaluate(current, past)).toMatchObject({ status: 'trusted' });
  });

  test("a timestamp authority's own certificate as an anchor is a path of one", async () => {
    const authority = await createTimestampAuthorityIdentity('our clock');
    const verdict = await authorityTrust(
      authority,
      trustedCertificates([{ certificate: authority.certificate, uses: ['timestamps'] }]),
    );
    expect(verdict).toMatchObject({
      status: 'trusted',
      trustedThrough: { kind: 'app', name: 'our clock' },
    });
    expect(hexes(verdict.path)).toEqual(hexes([authority.certificate]));
  });

  test('a list is asked with the signer, the time and every other certificate at hand', async () => {
    const root = await createAuthorityRoot('a root');
    const intermediate = await createAuthorityRoot('an intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const list = listPort('a list', [{ certificate: root.certificate, uses: ['signatures'] }]);
    const time = daysAgo(0.5);
    await validateChain(await signatureBy(signer, [intermediate.certificate]), list, at(time));
    expect(list.requests).toHaveLength(1);
    const [request] = list.requests;
    expect(request).toMatchObject({ use: 'signatures', at: time.toISOString() });
    expect(hexes([request!.certificate])).toEqual(hexes([signer.certificate]));
    expect(hexes([...request!.candidates])).toEqual(hexes([intermediate.certificate]));
  });
});

describe('sources that cannot answer', () => {
  let root: TestIdentity;
  let unrelated: TestIdentity;
  let cms: Uint8Array;

  beforeAll(async () => {
    root = await createAuthorityRoot('a root');
    unrelated = await createAuthorityRoot('an unrelated root');
    cms = await signatureBy(await createIdentity({ commonName: 'the signer', issuer: root }));
  });

  test('a synchronous source failure does not reject a check of an unreadable CMS', async () => {
    const port: TrustPort = {
      anchors() {
        throw new Error('offline');
      },
    };
    await expect(validateChain(new Uint8Array([0]), port)).resolves.toMatchObject({
      gaps: [{ reason: 'not-loaded', detail: 'offline' }],
    });
  });

  test('an asynchronous failure also reports the gap for unreadable CMS', async () => {
    const port = {
      anchors: async () => {
        throw new Error('offline');
      },
    };
    expect(await validateChain(new Uint8Array([0]), port)).toMatchObject({
      status: 'unknown',
      problem: 'source-unavailable',
      gaps: [{ reason: 'not-loaded', detail: 'offline' }],
    });
  });

  test('a malformed certificate in a bare list leaves other anchors usable', async () => {
    const malformed = new Uint8Array([0]);
    const gap = [{ reason: 'not-understood' }];
    expect(await validateChain(cms, { anchors: async () => [malformed] })).toMatchObject({
      status: 'unknown',
      problem: 'source-unavailable',
      gaps: gap,
    });
    expect(
      await validateChain(cms, { anchors: async () => [malformed, root.certificate] }),
    ).toMatchObject({
      status: 'trusted',
      gaps: gap,
    });
  });

  test('zero trust sources means none configured, even when nested', async () => {
    const empty = { anchors: async () => [] };
    for (const port of [
      combineTrust(),
      combineTrust(empty, combineTrust()),
      combineTrust(combineTrust()),
    ]) {
      expect.soft(await validateChain(cms, port)).toMatchObject({
        status: 'unknown',
        problem: 'none-configured',
        gaps: [],
      });
    }
    expect(
      await validateChain(cms, combineTrust(combineTrust(), trustedCertificates([]))),
    ).toMatchObject({
      status: 'untrusted',
      problem: 'no-path',
    });
  });

  test('only empty bare lists give no configuration, even when combined again', async () => {
    const empty = { anchors: async () => [] };
    const combined = combineTrust(empty, combineTrust(empty, empty));
    expect(await validateChain(cms, combined)).toMatchObject({
      status: 'unknown',
      problem: 'none-configured',
      gaps: [],
    });
    expect(await validateChain(cms, combineTrust(combined, trustedCertificates([])))).toMatchObject(
      {
        status: 'untrusted',
        problem: 'no-path',
        gaps: [],
      },
    );
  });

  test('a port that rejects is a source that could not answer', async () => {
    const down = async (): Promise<never> => {
      throw new Error('the directory is down');
    };
    const verdict = await validateChain(cms, { anchors: down });
    expect(verdict).toMatchObject({ status: 'unknown', problem: 'source-unavailable' });
    expect(verdict.gaps).toEqual([
      {
        source: { kind: 'app', name: 'anchors()' },
        reason: 'not-loaded',
        detail: 'the directory is down',
      },
    ]);
    const newer = await validateChain(cms, { anchors: async () => [], trustAnchors: down });
    expect(newer.gaps).toMatchObject([{ source: { name: 'trustAnchors()' } }]);

    const authority = await createTimestampAuthorityIdentity('a clock', root);
    const timestamps = await authorityTrust(authority, {
      anchors: async () => [root.certificate],
      timestampAnchors: down,
    });
    expect(timestamps).toMatchObject({ status: 'unknown', problem: 'source-unavailable' });
    expect(timestamps.gaps).toMatchObject([{ source: { name: 'timestampAnchors()' } }]);
  });

  test('a source that vouches, next to one that did not load: trusted, with the gap listed', async () => {
    const verdict = await validateChain(
      cms,
      combineTrust(
        trustedCertificates([{ certificate: root.certificate }]),
        listPort('a list', [], [gapOf('a list', 'not-loaded')]),
      ),
    );
    expect(verdict).toMatchObject({ status: 'trusted', gaps: [gapOf('a list', 'not-loaded')] });
  });

  test('nothing that answered vouches, and a source is missing: unknown', async () => {
    const own = trustedCertificates([{ certificate: unrelated.certificate }]);
    const judged = (...missing: TrustSourceGap[]) =>
      validateChain(cms, combineTrust(own, listPort('a list', [], missing)));

    const unavailable = await judged(gapOf('a list', 'not-loaded'));
    expect(unavailable).toMatchObject({ status: 'unknown', problem: 'source-unavailable' });
    expect(unavailable.reason).toBe(
      'nothing that answered vouches for it, and "a list" could not answer (not-loaded)',
    );
    expect(await judged(gapOf('a list', 'out-of-date'))).toMatchObject({
      status: 'unknown',
      problem: 'source-out-of-date',
    });
    expect(
      await judged(gapOf('a list', 'out-of-date'), gapOf('another list', 'not-authentic')),
    ).toMatchObject({ status: 'unknown', problem: 'source-unavailable' });

    // An anchor that leads there and refuses it doesn't make it untrusted either.
    const limited = trustedCertificates([
      { certificate: root.certificate, signers: [unrelated.certificate] },
    ]);
    const outside = await validateChain(
      cms,
      combineTrust(limited, listPort('a list', [], [gapOf('a list', 'not-loaded')])),
    );
    expect(outside).toMatchObject({ status: 'unknown', problem: 'source-unavailable' });
  });

  test('a list that says nothing of it could matter has answered: untrusted', async () => {
    const verdict = await validateChain(cms, listPort('a list', []));
    expect(verdict).toMatchObject({ status: 'untrusted', problem: 'no-path', gaps: [] });
    expect((await validateChain(cms, trustedCertificates([]))).status).toBe('untrusted');
  });

  test('no port, or one of the older kind with no certificates, is none-configured', async () => {
    for (const port of [null, { anchors: async () => [] }]) {
      expect(await validateChain(cms, port)).toMatchObject({
        status: 'unknown',
        reason: 'no trust anchors configured',
        problem: 'none-configured',
      });
    }
  });
});

describe('in a signed document', () => {
  const here = dirname(fileURLToPath(import.meta.url));
  const fixtures = resolve(here, '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
  const field = { kind: 'fqn', name: 'sig' } as const;
  /** When every signature is timestamped: six hours ago, on a whole second. */
  const SIGNED = new Date(Math.floor((Date.now() - 6 * HOUR) / 1000) * 1000);
  const after = (ms: number) => new Date(SIGNED.getTime() + ms);

  let engine: Engine;
  let bytes: Uint8Array;
  let opened = 0;
  /** A timestamp authority that signed itself, trusted as it is. */
  let clock: TestIdentity;
  let root: Issuer;
  let issuing: Issuer;
  let seal: Issuer;
  let sealKey: RawSigner;

  const der = (issuer: Issuer) => new Uint8Array(issuer.certificate.toSchema(true).toBER(false));
  const stamping: CmsSigner = {
    kind: 'cms',
    sign: ({ digest: stampedDigest, algorithm }) =>
      buildTestToken({
        digest: stampedDigest,
        hash: algorithm,
        authority: clock.signer,
        genTime: SIGNED,
      }),
  };

  async function issued(
    kind: 'authority' | 'signer',
    commonName: string,
    issuer?: Issuer,
  ): Promise<Issuer> {
    const keys = await generateSigningKeyPair('RSA-PKCS1-v1_5', 'sha256', true);
    return {
      certificate: await issueCertificate({
        kind,
        commonName,
        publicKey: keys.publicKey,
        ...(issuer ? { issuer } : { privateKey: keys.privateKey }),
        notBefore: daysAgo(30),
      }),
      privateKey: keys.privateKey,
    };
  }

  const issuerOf = (identity: TestIdentity): Issuer => ({
    certificate: certificateFromDer(identity.certificate),
    privateKey: identity.keys.privateKey,
  });

  /** `issuer`'s list of withdrawn certificates, an hour after the signing. */
  const listOf = (issuer: Issuer, withdrawn: { of: Issuer; at: Date }[] = []) =>
    buildCrl({
      issuer,
      thisUpdate: after(HOUR),
      nextUpdate: after(7 * DAY),
      revoked: withdrawn.map((entry) => ({
        serialNumber: entry.of.certificate.serialNumber,
        at: entry.at,
      })),
    });

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    bytes = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
    clock = await createTimestampAuthorityIdentity('the clock', undefined, {
      notBefore: daysAgo(60),
    });
    // A root a list holds, an issuing authority under it, and the seal it issued.
    root = await issued('authority', 'a list root');
    issuing = await issued('authority', 'our issuing authority', root);
    seal = await issued('signer', 'our seal', issuing);
    sealKey = webCryptoSigner({
      privateKey: seal.privateKey,
      certificateChain: [der(seal), der(issuing)],
    });
  });
  afterAll(async () => {
    await engine.destroy();
  });

  async function sealed<T>(body: (doc: DocumentHandle) => Promise<T>): Promise<T> {
    const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes });
    try {
      await sign(doc, { field, key: sealKey, timestampAuthority: stamping });
      return await body(doc);
    } finally {
      await doc.close();
    }
  }

  const own = () =>
    trustedCertificates([
      { certificate: der(issuing), signers: [der(seal)], name: 'our seal' },
      { certificate: clock.certificate, uses: ['timestamps'], name: 'our clock' },
    ]);
  const list = () =>
    listPort('a list', [
      { certificate: der(root), uses: ['signatures', 'timestamps'] },
      { certificate: clock.certificate, uses: ['timestamps'] },
    ]);
  /** The same two sources as ports of the older kind: one bare list of certificates. */
  const older = (first: Uint8Array, second: Uint8Array): TrustPort => ({
    anchors: async () => [first, second],
    timestampAnchors: async () => [clock.certificate],
  });

  /** What must not depend on the order of the sources. */
  const answerOf = (verdict: Awaited<ReturnType<typeof validateSignatures>>[number]) => ({
    trust: verdict.trust,
    revocation: verdict.revocation,
    summary: verdict.summary,
    longTerm: verdict.longTerm.enabled,
  });

  test('the verdict says through which source, along which path, and with which gaps', async () => {
    await sealed(async (doc) => {
      const [verdict] = await validateSignatures(doc, {
        trust: combineTrust(
          own(),
          listPort('a down list', [], [gapOf('a down list', 'not-loaded')]),
        ),
      });
      expect(verdict).toMatchObject({
        trust: 'trusted',
        trustProblem: null,
        trustedThrough: { kind: 'app', name: 'our seal' },
        trustGaps: [gapOf('a down list', 'not-loaded')],
        summary: 'valid',
      });
      expect(hexes(verdict!.path)).toEqual(hexes([der(seal), der(issuing)]));
      expect(verdict!.timestamp).toMatchObject({
        trust: 'trusted',
        trustProblem: null,
        trustedThrough: { kind: 'app', name: 'our clock' },
        trustGaps: [gapOf('a down list', 'not-loaded')],
      });
      expect(hexes(verdict!.timestamp!.path)).toEqual(hexes([clock.certificate]));

      const [refused] = await validateSignatures(doc, {
        trust: trustedCertificates([{ certificate: clock.certificate, uses: ['timestamps'] }]),
      });
      expect(refused).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'no-path',
        trustedThrough: null,
        trustGaps: [],
        path: null,
        summary: 'valid-untrusted',
      });
    });
  });

  describe('a certification', () => {
    async function certified<T>(body: (doc: DocumentHandle) => Promise<T>): Promise<T> {
      const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes });
      try {
        await sign(doc, {
          field,
          key: sealKey,
          certify: { permission: 2 },
          timestampAuthority: stamping,
        });
        return await body(doc);
      } finally {
        await doc.close();
      }
    }

    test('is judged for certification, and nothing else vouches for it', async () => {
      await certified(async (doc) => {
        const signersOnly = list();
        const [refused] = await validateSignatures(doc, { trust: signersOnly });
        expect(refused).toMatchObject({
          trust: 'untrusted',
          trustProblem: 'outside-limits',
          trustReason: '"a list" is not trusted for certification',
          summary: 'valid-untrusted',
        });
        expect(refused!.timestamp).toMatchObject({ trust: 'trusted' });
        expect(signersOnly.requests.map((request) => request.use)).toContain('certification');
        expect(signersOnly.requests.map((request) => request.use)).not.toContain('signatures');

        const certifiers = listPort('a list', [
          { certificate: der(root), uses: ['certification'] },
          { certificate: clock.certificate, uses: ['timestamps'] },
        ]);
        const uses = new Set<string>();
        const [trusted] = await validateSignatures(doc, {
          trust: {
            ...certifiers,
            qualification: async ({ use }) => {
              uses.add(use);
              throw new Error('no qualification data');
            },
          },
        });
        expect(trusted).toMatchObject({ trust: 'trusted', summary: 'valid' });
        expect(uses).toEqual(new Set(['signatures', 'timestamps']));
      });
      // The same signer's approval signature is not a certification.
      await sealed(async (doc) => {
        const [approval] = await validateSignatures(doc, { trust: list() });
        expect(approval).toMatchObject({ trust: 'trusted', summary: 'valid' });
      });
    });

    test('is the one the revision it seals names, whatever a later revision says', async () => {
      const judged = async (file: Uint8Array, trust: TrustPort) => {
        const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes: file });
        try {
          return (await validateSignatures(doc, { trust }))[0]!;
        } finally {
          await doc.close();
        }
      };
      const certifiers = () =>
        listPort('a list', [
          { certificate: der(root), uses: ['certification'] },
          { certificate: clock.certificate, uses: ['timestamps'] },
        ]);

      // A later revision drops the catalog's word, or the signature's own DocMDP reference.
      const signed = await certified((doc) => doc.download());
      const text = latin1(signed);
      const catalogNumber = [...text.matchAll(/\/Root (\d+) 0 R/g)].pop()![1]!;
      const catalog = latestObject(text, catalogNumber);
      const signatureNumber = /\/DocMDP (\d+) 0 R/.exec(catalog)![1]!;
      const dictionary = latestObject(text, signatureNumber);
      for (const [number, before, after] of [
        [catalogNumber, catalog, catalog.replace(/\/Perms\s*<<[^>]*>>/, '')],
        [signatureNumber, dictionary, dictionary.replace(/\/Reference\s*\[[\s\S]*?\]/, '')],
      ] as const) {
        expect(after).not.toBe(before);
        const later = { [number]: after };
        expect(await judged(withLaterRevision(signed, later), list())).toMatchObject({
          trust: 'untrusted',
          trustProblem: 'outside-limits',
          trustReason: '"a list" is not trusted for certification',
        });
        expect(await judged(withLaterRevision(signed, later), certifiers())).toMatchObject({
          trust: 'trusted',
        });
      }

      // A later revision names an approval signature as the certification.
      const approval = await sealed((doc) => doc.download());
      const approvalText = latin1(approval);
      const approvalCatalog = latestObject(approvalText, catalogNumber);
      const approvalSignature = [
        ...approvalText.matchAll(/(\d+) 0 obj\s*<<(?:(?!endobj)[\s\S])*?\/ByteRange/g),
      ].pop()![1]!;
      const namingCatalog = approvalCatalog.replace(
        /\/Type\s*\/Catalog/,
        `/Type/Catalog/Perms<</DocMDP ${approvalSignature} 0 R>>`,
      );
      expect(namingCatalog).not.toBe(approvalCatalog);
      const named = withLaterRevision(approval, { [catalogNumber]: namingCatalog });
      expect(await judged(named, certifiers())).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'outside-limits',
        trustReason: '"a list" is not trusted for signatures',
      });
      expect(await judged(named, list())).toMatchObject({ trust: 'trusted' });
    });

    test('is never a later signature, whose revision only inherits it', async () => {
      const doc = await engine.open(
        { kind: 'bytes', id: `anchors-${opened++}`, bytes },
        { scope: ['*'] },
      );
      let file: Uint8Array;
      try {
        const page = (await doc.pages.list()).pages[0]!;
        await doc.forms.create({
          kind: 'signature',
          name: 'second',
          widget: { page: page.ref, rect: { x: 300, y: 600, width: 100, height: 30 } },
        } as never);
        await sign(doc, {
          field,
          key: sealKey,
          certify: { permission: 2 },
          timestampAuthority: stamping,
        });
        await sign(doc, {
          field: { kind: 'fqn', name: 'second' },
          key: sealKey,
          timestampAuthority: stamping,
        });
        file = await doc.download();
      } finally {
        await doc.close();
      }
      // One more revision after the approval, so that it seals one before the last.
      const text = latin1(file);
      const catalogNumber = [...text.matchAll(/\/Root (\d+) 0 R/g)].pop()![1]!;
      const later = withLaterRevision(file, {
        [catalogNumber]: latestObject(text, catalogNumber),
      });
      const reopened = await engine.open({
        kind: 'bytes',
        id: `anchors-${opened++}`,
        bytes: later,
      });
      try {
        const verdicts = await validateSignatures(reopened, {
          trust: listPort('a list', [
            { certificate: der(root), uses: ['certification'] },
            { certificate: clock.certificate, uses: ['timestamps'] },
          ]),
        });
        expect(verdicts.map((verdict) => verdict.signature.revisionIndex)).toEqual([1, 2]);
        expect(verdicts.map((verdict) => [verdict.trust, verdict.trustReason])).toEqual([
          ['trusted', undefined],
          ['untrusted', '"a list" is not trusted for signatures'],
        ]);
      } finally {
        await reopened.close();
      }
    });

    test('needs a DocMDP reference, also when the catalog of the revision it seals names it', async () => {
      await sealed(async (doc) => {
        const named = withSignatures(doc, {
          list: async () => {
            const snapshot = await doc.signatures.list();
            const [only] = snapshot.signatures;
            expect(only).toMatchObject({ docMdp: null, revisionIndex: 1 });
            return { ...snapshot, signatures: [{ ...only!, catalogCertification: true }] };
          },
        });
        const [verdict] = await validateSignatures(named, {
          trust: listPort('a list', [
            { certificate: der(root), uses: ['certification'] },
            { certificate: clock.certificate, uses: ['timestamps'] },
          ]),
        });
        expect(verdict).toMatchObject({
          trust: 'untrusted',
          trustReason: '"a list" is not trusted for signatures',
        });
      });
    });

    test("when the revision it seals can't be read, is the one its own dictionary says", async () => {
      const signed = await certified((doc) => doc.download());
      const text = latin1(signed);
      const signatureNumber = /\/DocMDP (\d+) 0 R/.exec(text)![1]!;
      const dictionary = latestObject(text, signatureNumber);
      const without = dictionary.replace(/\/Reference\s*\[[\s\S]*?\]/, '');
      expect(without).not.toBe(dictionary);
      // The catalog still names the signature; its dictionary no longer carries the reference.
      const file = withLaterRevision(signed, { [signatureNumber]: without });
      const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes: file });
      try {
        const unread = withSignatures(doc, {
          analyze: async () => {
            throw new Error('the revision cannot be read');
          },
        });
        expect((await doc.signatures.list()).signatures[0]).toMatchObject({
          catalogCertification: true,
          docMdp: null,
        });
        const [verdict] = await validateSignatures(unread, { trust: list() });
        expect(verdict).toMatchObject({ trust: 'trusted' });
      } finally {
        await doc.close();
      }
    });

    test('an entry without uses, and a port of the older kind, vouch for it', async () => {
      await certified(async (doc) => {
        for (const trust of [
          trustedCertificates([
            { certificate: der(root) },
            { certificate: clock.certificate, uses: ['timestamps'] },
          ]),
          older(der(root), der(issuing)),
          { anchors: async () => [der(root), clock.certificate] },
        ]) {
          const [verdict] = await validateSignatures(doc, { trust });
          expect(verdict).toMatchObject({ trust: 'trusted', summary: 'valid' });
        }
      });
    });

    test('a certifier trusted as it is must have signed itself', async () => {
      await certified(async (doc) => {
        const [verdict] = await validateSignatures(doc, {
          trust: trustedCertificates([
            { certificate: der(seal), uses: ['certification'] },
            { certificate: clock.certificate, uses: ['timestamps'] },
          ]),
        });
        expect(verdict).toMatchObject({ trust: 'untrusted', trustProblem: 'no-path' });
        expect(verdict!.trustReason).toContain('trust its issuer');
      });
    });
  });

  test("a seal that signed itself, and isn't a certificate authority: valid, and nobody to ask", async () => {
    const own = await createIdentity({ commonName: 'a seal of its own', ca: null });
    const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes });
    try {
      await sign(doc, { field, key: own.signer, timestampAuthority: stamping });
      const [verdict] = await validateSignatures(doc, {
        trust: trustedCertificates([
          { certificate: own.certificate, uses: ['signatures'] },
          { certificate: clock.certificate, uses: ['timestamps'] },
        ]),
      });
      expect(verdict).toMatchObject({
        trust: 'trusted',
        trustProblem: null,
        trustedThrough: { kind: 'app', name: 'a seal of its own' },
        revocation: 'good',
        summary: 'valid',
      });
      expect(hexes(verdict!.path)).toEqual(hexes([own.certificate, own.certificate]));
    } finally {
      await doc.close();
    }
  });

  test("a signer not made for signing isn't trusted, and its timestamp is", async () => {
    const authority = await createAuthorityRoot('a list root');
    const server = await createIdentity({
      commonName: 'a web server',
      issuer: authority,
      usage: ['digitalSignature', 'keyEncipherment'],
      purposes: ['1.3.6.1.5.5.7.3.1'],
      purposesCritical: false,
    });
    const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes });
    try {
      await sign(doc, { field, key: server.signer, timestampAuthority: stamping });
      const [verdict] = await validateSignatures(doc, {
        trust: trustedCertificates([
          { certificate: authority.certificate },
          { certificate: clock.certificate, uses: ['timestamps'] },
        ]),
      });
      expect(verdict).toMatchObject({
        trust: 'untrusted',
        trustProblem: 'not-for-signing',
        trustReason: expect.stringContaining('extended key usage'),
        trustedThrough: null,
        path: null,
        summary: 'valid-untrusted',
      });
      expect(verdict!.timestamp).toMatchObject({ trust: 'trusted', trustProblem: null });
    } finally {
      await doc.close();
    }
  });

  test('a signer not made for signing is still asked about along its path: withdrawn is invalid', async () => {
    const root = await createIdentity({
      commonName: 'a list root',
      ca: true,
      usage: ['digitalSignature', 'keyCertSign', 'cRLSign'],
      notBefore: daysAgo(30),
    });
    const server = await createIdentity({
      commonName: 'a web server',
      issuer: root,
      usage: ['digitalSignature', 'keyEncipherment'],
      purposes: ['1.3.6.1.5.5.7.3.1'],
      purposesCritical: false,
    });
    const trust = trustedCertificates([
      { certificate: root.certificate },
      { certificate: clock.certificate, uses: ['timestamps'] },
    ]);
    for (const withdrawn of [false, true]) {
      const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes });
      try {
        await sign(doc, { field, key: server.signer, timestampAuthority: stamping });
        await doc.signatures.addValidationInfo({
          crls: [
            await listOf(
              issuerOf(root),
              withdrawn ? [{ of: issuerOf(server), at: after(-HOUR) }] : [],
            ),
          ],
        });
        const [verdict] = await validateSignatures(doc, { trust });
        expect(verdict, `withdrawn: ${withdrawn}`).toMatchObject({
          trust: 'untrusted',
          trustProblem: 'not-for-signing',
          path: null,
          revocation: withdrawn ? 'revoked' : 'good',
          revocationAnswered: true,
          summary: withdrawn ? 'invalid' : 'valid-untrusted',
          longTerm: { enabled: false },
        });
      } finally {
        await doc.close();
      }
    }
  });

  describe('checking a withdrawal through a revocation source', () => {
    const addresses = {
      issuer: 'https://issuer.example/authority.cer',
      crl: 'https://issuer.example/withdrawn.crl',
    };
    const server = { purposes: ['1.3.6.1.5.5.7.3.1'], purposesCritical: false };
    let anchor: TestIdentity;
    let issuer: TestIdentity;

    beforeAll(async () => {
      anchor = await createAuthorityRoot('root', undefined, { notBefore: daysAgo(30) });
      issuer = await createIdentity({
        commonName: 'issuer',
        issuer: anchor,
        ca: true,
        usage: ['digitalSignature', 'keyCertSign', 'cRLSign'],
        notBefore: daysAgo(20),
      });
    });

    test.each([
      { name: 'a signing certificate', profile: {}, trusted: true },
      { name: 'a server certificate', profile: server },
      { name: 'an encryption certificate', profile: { usage: ['keyEncipherment'] as const } },
      { name: 'a server with a missing issuer', profile: server, missingIssuer: true },
      {
        name: 'a server with a stored list and a missing issuer',
        profile: server,
        missingIssuer: true,
        stored: true,
      },
    ])(
      'a withdrawal makes $name invalid',
      async ({ name, profile, trusted, missingIssuer, stored }) => {
        const signer = await createIdentity({ commonName: name, issuer, addresses, ...profile });
        const key = { ...signer.signer, certificateChain: [signer.certificate] };
        const trust = trustedCertificates([
          { certificate: missingIssuer ? anchor.certificate : issuer.certificate },
          { certificate: clock.certificate, uses: ['timestamps'] },
        ]);
        const chain = await validateChain(await signatureBy(signer), trust);
        expect(chain.withoutIssuer).toEqual(missingIssuer ? signer.certificate : undefined);
        const list = await listOf(issuerOf(issuer), [{ of: issuerOf(signer), at: after(-HOUR) }]);
        const doc = await engine.open({ kind: 'bytes', id: `anchors-${opened++}`, bytes });
        try {
          await sign(doc, { field, key, timestampAuthority: stamping });
          if (stored) await doc.signatures.addValidationInfo({ crls: [list] });
          const asked: RevocationRequest[] = [];
          const [verdict] = await validateSignatures(doc, {
            trust,
            revocation: {
              async fetch(request) {
                asked.push(request);
                if (request.kind === 'issuer') return issuer.certificate;
                if (request.kind === 'crl') return list;
                throw new Error('unexpected OCSP request');
              },
            },
          });
          expect(asked).toEqual([
            ...(missingIssuer ? [{ kind: 'issuer', url: addresses.issuer }] : []),
            ...(stored ? [] : [{ kind: 'crl', url: addresses.crl }]),
          ]);
          expect(verdict).toMatchObject({
            trust: trusted ? 'trusted' : 'untrusted',
            trustProblem: trusted ? null : 'not-for-signing',
            revocation: 'revoked',
            revocationAnswered: true,
            summary: 'invalid',
            persistedSummary: 'invalid',
            longTerm: { enabled: false },
          });
          if (!trusted) {
            expect(verdict!.path).toBeNull();
            expect(verdict!.trustedThrough).toBeNull();
          }
        } finally {
          await doc.close();
        }
      },
    );

    test('a certificate refused for timestamping needs no issuer lookup', async () => {
      const clock = await createIdentity({ commonName: 'clock', issuer, addresses, ...server });
      const judgement = await authorityTrust(
        { ...clock, signer: { ...clock.signer, certificateChain: [clock.certificate] } },
        trustedCertificates([{ certificate: anchor.certificate }]),
      );
      expect(judgement.problem).toBe('not-for-timestamping');
      expect(judgement.withoutIssuer).toBeUndefined();
    });
  });

  test('a port is told how the time it is asked at was set', async () => {
    await sealed(async (doc) => {
      const kindsOf = (port: ReturnType<typeof listPort>) =>
        port.requests.map(({ use, at, atKind }) => ({ use, at, atKind }));
      // The clock is trusted: the signer is judged at its timestamp, and the clock now.
      const trusting = list();
      await validateSignatures(doc, { trust: trusting });
      expect(kindsOf(trusting)).toEqual([
        { use: 'timestamps', at: expect.any(String), atKind: 'now' },
        { use: 'signatures', at: SIGNED.toISOString(), atKind: 'timestamp' },
      ]);
      // Nobody trusts the clock: its time proves nothing, and the signer is judged now.
      const doubting = listPort('a list', [{ certificate: der(root), uses: ['signatures'] }]);
      await validateSignatures(doc, { trust: doubting });
      expect(kindsOf(doubting).map(({ use, atKind }) => ({ use, atKind }))).toEqual([
        { use: 'timestamps', atKind: 'now' },
        { use: 'signatures', atKind: 'now' },
      ]);
      // A time the app passes as a checked timestamp's is one.
      const passed = list();
      const time = after(-HOUR);
      await validateSignatures(doc, { trust: passed, validationTime: at(time) });
      expect(kindsOf(passed).slice(2)).toEqual([
        { use: 'timestamps', at: expect.any(String), atKind: 'now' },
        { use: 'signatures', at: time.toISOString(), atKind: 'timestamp' },
      ]);
      const now = list();
      await validateSignatures(doc, { trust: now, validationTime: { kind: 'now' } });
      expect(
        kindsOf(now)
          .slice(2)
          .map(({ atKind }) => atKind),
      ).toEqual(['now', 'now']);
    });
  });

  test('every request of one check carries the same object, and the next check another', async () => {
    await sealed(async (doc) => {
      const port = list();
      const options = {
        trust: port,
        validationTime: { kind: 'now' } as const,
        revocation: {
          fetch: async (): Promise<Uint8Array> => {
            throw new Error('offline');
          },
        },
      };
      await validateSignatures(doc, options);
      const first = port.requests.length;
      // Asking for answers, judging at the timestamps and judging now: one check.
      expect(first).toBeGreaterThan(4);
      expect(new Set(port.requests.map((request) => request.check)).size).toBe(1);
      await validateSignatures(doc, options);
      const checks = new Set(port.requests.map((request) => request.check));
      expect(checks.size).toBe(2);
      expect(port.requests[first]!.check).not.toBe(port.requests[0]!.check);
    });
  });

  test('a port that rejects: the check resolves, and every other fact stands', async () => {
    await sealed(async (doc) => {
      const [verdict] = await validateSignatures(doc, {
        trust: {
          anchors: async () => {
            throw new Error('the directory is down');
          },
        },
      });
      expect(verdict).toMatchObject({
        integrity: 'valid',
        cryptography: 'valid',
        trust: 'unknown',
        trustProblem: 'source-unavailable',
        trustGaps: [{ source: { name: 'anchors()' }, detail: 'the directory is down' }],
        summary: 'valid-untrusted',
      });
      expect(verdict!.modifications.verdict).toBe('unchanged');
    });
  });

  test('the same sources in any order give the same answer; only the name differs', async () => {
    await sealed(async (doc) => {
      // An answer about the seal from its issuer, and none about the issuer from the root.
      await doc.signatures.addValidationInfo({ crls: [await listOf(issuing)] });
      const orders: [TrustPort, string][] = [
        [combineTrust(own(), list()), 'our seal'],
        [combineTrust(list(), own()), 'a list'],
      ];
      for (const [port, name] of orders) {
        const [verdict] = await validateSignatures(doc, { trust: port });
        expect(answerOf(verdict!), name).toEqual({
          trust: 'trusted',
          revocation: 'good',
          summary: 'valid',
          longTerm: true,
        });
        expect(verdict!.trustedThrough?.name).toBe(name);
      }
      // A port of the older kind, its certificates in either order.
      for (const port of [older(der(issuing), der(root)), older(der(root), der(issuing))]) {
        const [verdict] = await validateSignatures(doc, { trust: port });
        expect(answerOf(verdict!)).toEqual({
          trust: 'trusted',
          revocation: 'good',
          summary: 'valid',
          longTerm: true,
        });
      }
    });
  });

  async function withoutEmbeddedIssuer(check: (doc: DocumentHandle) => Promise<void>) {
    const doc = await engine.open({ kind: 'bytes', id: 'issuer-' + opened++, bytes });
    try {
      await sign(doc, {
        field,
        key: webCryptoSigner({ privateKey: seal.privateKey, certificateChain: [der(seal)] }),
        timestampAuthority: stamping,
      });
      await doc.signatures.addValidationInfo({
        crls: [await listOf(issuing), await listOf(root, [{ of: issuing, at: after(-HOUR) }])],
      });
      await check(doc);
    } finally {
      await doc.close();
    }
  }

  test('an issuer supplied by the app still leads to the root that withdrew it', async () => {
    await withoutEmbeddedIssuer(async (doc) => {
      for (const trust of [
        combineTrust(own(), list()),
        combineTrust(list(), own()),
        older(der(issuing), der(root)),
        older(der(root), der(issuing)),
      ]) {
        const [verdict] = await validateSignatures(doc, { trust });
        expect(verdict!.revocationAnswered).toBe(true);
        expect.soft(answerOf(verdict!)).toEqual({
          trust: 'trusted',
          revocation: 'revoked',
          summary: 'invalid',
          longTerm: false,
        });
      }
    });
  });

  test('collecting refuses a withdrawn issuer before writing any certificates', async () => {
    await withoutEmbeddedIssuer(async (doc) => {
      const before = await doc.signatures.getValidationInfo();
      const error = await addValidationInfo(doc, { trust: combineTrust(own(), list()) }).catch(
        (cause: unknown) => cause,
      );
      expect
        .soft((await doc.signatures.getValidationInfo()).certificates.length)
        .toBe(before.certificates.length);
      expect(error).toMatchObject({
        code: EngineErrorCode.SignatureRefused,
        details: { reason: 'revoked' },
      });
    });
  });

  test('a list that recognizes only the proposed store can still stop the write', async () => {
    await withoutEmbeddedIssuer(async (doc) => {
      const rootList = list();
      const directory: TrustPort = {
        anchors: async () => [],
        trustAnchors: async (request) =>
          request.candidates.some((candidate) => Buffer.from(candidate).equals(der(issuing)))
            ? rootList.trustAnchors!(request)
            : { anchors: [], missing: [] },
      };
      const before = await doc.signatures.getValidationInfo();
      await expect(
        addValidationInfo(doc, { trust: combineTrust(own(), directory) }),
      ).rejects.toMatchObject({
        code: EngineErrorCode.SignatureRefused,
        details: { reason: 'revoked' },
      });
      expect(rootList.requests.some((request) => request.use === 'signatures')).toBe(true);
      expect(await doc.signatures.getValidationInfo()).toEqual(before);
    });
  });

  test('a withdrawal one path shows is never hidden by another', async () => {
    await sealed(async (doc) => {
      await doc.signatures.addValidationInfo({
        crls: [await listOf(issuing), await listOf(root, [{ of: issuing, at: after(-HOUR) }])],
      });
      for (const port of [
        combineTrust(own(), list()),
        combineTrust(list(), own()),
        older(der(issuing), der(root)),
        older(der(root), der(issuing)),
      ]) {
        const [verdict] = await validateSignatures(doc, { trust: port });
        expect(answerOf(verdict!)).toEqual({
          trust: 'trusted',
          revocation: 'revoked',
          summary: 'invalid',
          longTerm: false,
        });
        expect(verdict!.revocationReason).toMatch(/^"our issuing authority" was withdrawn/);
      }
    });
  });

  test('a timestamped approval can prove an earlier signature only with good revocation evidence', async () => {
    const approval = await issued('signer', 'approver', issuing);
    const key = webCryptoSigner({
      privateKey: approval.privateKey,
      certificateChain: [der(approval), der(issuing)],
    });
    const trust = older(der(issuing), der(root));
    for (const withdrawn of [null, approval, seal]) {
      const doc = await engine.open({ kind: 'bytes', id: `proof-${opened++}`, bytes });
      try {
        await sign(doc, { field, key: sealKey });
        const page = (await doc.pages.list()).pages[0]!;
        await doc.forms.create({
          kind: 'signature',
          name: 'approval',
          widget: { page: page.ref, rect: { x: 300, y: 600, width: 100, height: 30 } },
        } as never);
        await sign(doc, {
          field: { kind: 'fqn', name: 'approval' },
          key,
          timestampAuthority: stamping,
        });
        const [unproven] = await validateSignatures(doc, { trust });
        expect(unproven!.validationTime.kind).toBe('now');

        await doc.signatures.addValidationInfo({
          crls: [await listOf(issuing, withdrawn ? [{ of: withdrawn, at: after(-HOUR) }] : [])],
        });
        const [original, later] = await validateSignatures(doc, { trust });
        if (withdrawn === approval) {
          expect(later!.revocation).toBe('revoked');
          expect(original!.validationTime.kind).toBe('now');
        } else {
          expect(original!.validationTime).toMatchObject({
            kind: 'timestamp',
            stampedAt: SIGNED.toISOString(),
          });
          expect(original!.revocation).toBe(withdrawn ? 'revoked' : 'good');
          expect(original!.summary).toBe(withdrawn ? 'invalid' : 'valid');
        }
      } finally {
        await doc.close();
      }
    }
  });

  test('only our seal: withdrawn before the trusted timestamp, and after it', async () => {
    await sealed(async (doc) => {
      await doc.signatures.addValidationInfo({
        crls: [await listOf(issuing, [{ of: seal, at: after(30 * MINUTE) }])],
      });
      const [verdict] = await validateSignatures(doc, { trust: own() });
      // Withdrawn after it signed: it was still good when it signed.
      expect(answerOf(verdict!)).toEqual({
        trust: 'trusted',
        revocation: 'good',
        summary: 'valid',
        longTerm: true,
      });
      const [now] = await validateSignatures(doc, {
        trust: own(),
        validationTime: { kind: 'now' },
      });
      expect(now).toMatchObject({ revocation: 'revoked', summary: 'invalid' });
    });
    await sealed(async (doc) => {
      await doc.signatures.addValidationInfo({
        crls: [await listOf(issuing, [{ of: seal, at: after(-HOUR) }])],
      });
      const [verdict] = await validateSignatures(doc, { trust: own() });
      expect(answerOf(verdict!)).toEqual({
        trust: 'trusted',
        revocation: 'revoked',
        summary: 'invalid',
        longTerm: false,
      });
    });
  });
});

describe('certificates that turn up later', () => {
  test('the list is asked again with them', async () => {
    const root = await createAuthorityRoot('a root');
    const intermediate = await createAuthorityRoot('an intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const list = listPort('a list', [{ certificate: root.certificate, uses: ['signatures'] }]);
    const cms = await signatureBy(signer);
    expect((await validateChain(cms, list)).status).toBe('untrusted');
    // The certificates a file holds, or that were fetched since, are offered with the request.
    const found = await validateChainAmong(parseCmsInternal(cms), list, { kind: 'now' }, [
      certificateFromDer(intermediate.certificate),
    ]);
    expect(found).toMatchObject({ status: 'trusted', trustedThrough: { name: 'a list' } });
    expect(list.requests.map((request) => request.candidates.length)).toEqual([0, 1]);
  });
});

describe('certificates a source names without trusting them', () => {
  /** A source that answers with `anchors` and with `candidates`. */
  const naming = (anchors: Uint8Array[], candidates: Uint8Array[]): TrustPort => ({
    anchors: async () => [],
    trustAnchors: async () => ({
      anchors: anchors.map((certificate) => ({
        certificate,
        uses: ['signatures'],
        source: { kind: 'other', name: 'a list' },
      })),
      missing: [],
      candidates,
    }),
  });

  test('one can be on the way to an anchor the signature does not reach alone', async () => {
    const root = await createAuthorityRoot('a root');
    const intermediate = await createAuthorityRoot('an intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const cms = await signatureBy(signer);
    expect(await validateChain(cms, naming([root.certificate], []))).toMatchObject({
      status: 'untrusted',
      problem: 'no-path',
    });
    const verdict = await validateChain(
      cms,
      naming([root.certificate], [intermediate.certificate]),
    );
    expect(verdict).toMatchObject({ status: 'trusted', trustedThrough: { name: 'a list' } });
    expect(hexes(verdict.path)).toEqual(
      hexes([signer.certificate, intermediate.certificate, root.certificate]),
    );
  });

  test('one ends no path, also when it signed itself', async () => {
    const root = await createAuthorityRoot('a root');
    const intermediate = await createAuthorityRoot('an intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const cms = await signatureBy(signer, [intermediate.certificate]);
    expect(
      await validateChain(cms, naming([], [intermediate.certificate, root.certificate])),
    ).toMatchObject({ status: 'untrusted', problem: 'no-path' });
  });

  test('another source can name it, and one that cannot be read is left out', async () => {
    const root = await createAuthorityRoot('a root');
    const intermediate = await createAuthorityRoot('an intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const cms = await signatureBy(signer);
    const trust = combineTrust(
      naming([], [new Uint8Array([1, 2, 3]), intermediate.certificate]),
      naming([root.certificate], []),
    );
    expect(await validateChain(cms, trust)).toMatchObject({ status: 'trusted' });
    expect(
      (
        await trust.trustAnchors!({
          use: 'signatures',
          at: new Date().toISOString(),
          atKind: 'now',
          check: {},
          certificate: signer.certificate,
          candidates: [],
        })
      ).candidates,
    ).toHaveLength(2);
  });

  test('a restriction holds every path through its key, and ends none', async () => {
    const root = await createAuthorityRoot('a root');
    const intermediate = await createAuthorityRoot('an intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const cms = await signatureBy(signer);
    const restricting = (uses: TrustUse[], anchors = [root.certificate]): TrustPort => ({
      anchors: async () => [],
      trustAnchors: async () => ({
        anchors: anchors.map((certificate) => ({
          certificate,
          uses: ['signatures'],
          source: { kind: 'other', name: 'a list' },
        })),
        missing: [],
        candidates: [intermediate.certificate],
        restrictions: [
          {
            certificate: intermediate.certificate,
            uses,
            source: { kind: 'other', name: 'the intermediate on a list' },
          },
        ],
      }),
    });
    expect(await validateChain(cms, restricting(['timestamps']))).toMatchObject({
      status: 'untrusted',
      problem: 'outside-limits',
      reason: '"the intermediate on a list" is not trusted for signatures',
    });
    expect(await validateChain(cms, restricting(['signatures']))).toMatchObject({
      status: 'trusted',
      trustedThrough: { name: 'a list' },
    });
    expect(await validateChain(cms, restricting(['signatures'], []))).toMatchObject({
      status: 'untrusted',
      problem: 'no-path',
    });
    const anchorOnly = naming([root.certificate], [intermediate.certificate]);
    for (const trust of [
      combineTrust(anchorOnly, restricting(['timestamps'], [])),
      combineTrust(restricting(['timestamps'], []), anchorOnly),
    ]) {
      expect(await validateChain(cms, trust)).toMatchObject({
        status: 'untrusted',
        problem: 'outside-limits',
      });
    }
  });

  test('a restriction that cannot be read is a gap', async () => {
    const root = await createAuthorityRoot('a root');
    const signer = await createIdentity({ commonName: 'the signer', issuer: root });
    const trust: TrustPort = {
      anchors: async () => [],
      trustAnchors: async () => ({
        anchors: [
          {
            certificate: root.certificate,
            uses: ['signatures'],
            source: { kind: 'app', name: 'ours' },
          },
        ],
        missing: [],
        restrictions: [
          {
            certificate: new Uint8Array([1, 2, 3]),
            uses: [],
            source: { kind: 'other', name: 'a list' },
          },
        ],
      }),
    };
    const verdict = await validateChain(await signatureBy(signer), trust);
    expect(verdict).toMatchObject({ status: 'trusted' });
    expect(verdict.gaps).toEqual([
      expect.objectContaining({
        source: { kind: 'other', name: 'a list' },
        reason: 'not-understood',
      }),
    ]);
  });

  test('the issuer of one that is not at hand can be fetched', async () => {
    const root = await createAuthorityRoot('a root');
    const middle = await createAuthorityRoot('a middle authority', root);
    const intermediate = await createAuthorityRoot('an intermediate', middle);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const verdict = await validateChain(
      await signatureBy(signer),
      naming([root.certificate], [intermediate.certificate]),
    );
    expect(verdict).toMatchObject({ status: 'untrusted', problem: 'no-path' });
    expect(hexes(verdict.withoutIssuer ? [verdict.withoutIssuer] : null)).toEqual(
      hexes([intermediate.certificate]),
    );
  });
});
