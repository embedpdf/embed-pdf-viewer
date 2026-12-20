import { describe, expect, test } from 'vitest';

import { OID } from '../src/cms/oids';
import { certificateFromDer } from '../src/cms/parse';
import { checkTimestampToken } from '../src/cms/verify-timestamp';
import {
  buildDetachedCms,
  combineTrust,
  createTestTimestampAuthority,
  trustedCertificates,
  validateChain,
  type RawSigner,
  type TrustPort,
} from '../src/index';
import { validateTimestampAuthority } from '../src/trust';
import {
  createAuthorityRoot,
  createIdentity,
  createTimestampAuthorityIdentity,
  reissued,
  type TestIdentity,
} from './helpers/pki';
import { buildTestToken } from './helpers/tokens';

const digest = new Uint8Array(32).map((_, i) => (i * 5 + 9) & 0xff);
const stamped = { kind: 'digest', digest, algorithm: 'sha256' } as const;
const DAY = 24 * 3600 * 1000;
const daysAgo = (days: number) => new Date(Date.now() - days * DAY);
const same = (left: Uint8Array, right: Uint8Array) =>
  expect(Array.from(left)).toEqual(Array.from(right));
const samePath = (path: Uint8Array[] | undefined, expected: Uint8Array[]) =>
  expect(path?.map((der) => Array.from(der))).toEqual(expected.map((der) => Array.from(der)));

/** A CAdES signature by `signer`, carrying `carried` after the signer's own certificate. */
function signatureBy(signer: TestIdentity, carried: Uint8Array[] = []): Promise<Uint8Array> {
  const key: RawSigner = { ...signer.signer, certificateChain: [signer.certificate, ...carried] };
  return buildDetachedCms({ digest, hash: 'sha256', profile: 'cades-b', signer: key });
}

/** A verified token of `authority`, with the trust verdict for it. */
async function authorityTrust(
  authority: TestIdentity,
  trust: TrustPort | null,
  options: { genTime?: Date; certificates?: Uint8Array[]; at?: Date } = {},
) {
  const genTime = options.genTime ?? new Date();
  const token = await buildTestToken({ digest, authority: authority.signer, genTime });
  const check = await checkTimestampToken({ token, stamped });
  expect(check.verdict).toBe('valid');
  return validateTimestampAuthority({
    token: check.token!,
    certificates: options.certificates?.map(certificateFromDer),
    trust,
    genTime,
    ...(options.at
      ? { at: { kind: 'timestamp', genTime: options.at.toISOString(), tokenVerified: true } }
      : {}),
  });
}

describe("a signer's trust is about the certificate that signed", () => {
  test('another certificate in the CMS that reaches an anchor proves nothing', async () => {
    const root = await createAuthorityRoot('a trusted root');
    const unrelated = await createIdentity({ commonName: 'someone else', issuer: root });
    const signer = await createIdentity({ commonName: 'the signer', ca: true });
    const cms = await signatureBy(signer, [unrelated.certificate, root.certificate]);

    const verdict = await validateChain(cms, { anchors: async () => [root.certificate] });
    expect(verdict.status).toBe('untrusted');
    expect(verdict.path).toBeUndefined();
  });

  test('a real chain is found whatever order the CMS carries it in', async () => {
    const root = await createAuthorityRoot('root');
    const intermediate = await createAuthorityRoot('intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const trust = { anchors: async () => [root.certificate] };

    for (const carried of [
      [intermediate.certificate],
      [intermediate.certificate, root.certificate],
      [root.certificate, intermediate.certificate],
    ]) {
      const verdict = await validateChain(await signatureBy(signer, carried), trust);
      expect(verdict.status).toBe('trusted');
      same(verdict.path![0]!, signer.certificate);
      same(verdict.path![verdict.path!.length - 1]!, root.certificate);
    }
  });

  test('an expired signer is untrusted, however good the certificates above it are', async () => {
    const longValid = { notBefore: daysAgo(60) };
    const root = await createAuthorityRoot('root', undefined, longValid);
    const intermediate = await createAuthorityRoot('intermediate', root, longValid);
    const signer = await createIdentity({
      commonName: 'the signer',
      issuer: intermediate,
      notBefore: daysAgo(30),
      notAfter: daysAgo(10),
    });
    const cms = await signatureBy(signer, [intermediate.certificate]);
    const trust = { anchors: async () => [root.certificate] };

    expect((await validateChain(cms, trust)).status).toBe('untrusted');
    // Judged while it was valid, the same chain is trusted, under either name of that time.
    const then = daysAgo(20).toISOString();
    for (const at of [
      { kind: 'timestamp', stampedAt: then, tokenVerified: true },
      { kind: 'timestamp', genTime: then, tokenVerified: true },
    ] as const) {
      expect((await validateChain(cms, trust, at)).status).toBe('trusted');
    }
  });

  test('a signer that is its own anchor is judged itself, with other anchors around', async () => {
    const signer = await createIdentity({
      commonName: 'expired self-signed signer',
      ca: true,
      notBefore: daysAgo(30),
      notAfter: daysAgo(10),
    });
    const otherRoot = await createAuthorityRoot('a root that is still valid');
    const cms = await signatureBy(signer);

    const verdict = await validateChain(cms, {
      anchors: async () => [signer.certificate, otherRoot.certificate],
    });
    expect(verdict.status).toBe('untrusted');
  });

  test('a missing issuer is named', async () => {
    const root = await createAuthorityRoot('root');
    const intermediate = await createAuthorityRoot('the intermediate', root);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const trust = { anchors: async () => [root.certificate] };

    const verdict = await validateChain(await signatureBy(signer), trust);
    expect(verdict.status).toBe('untrusted');
    expect(verdict.reason).toBe('no certificate was found that issued "the signer"');
  });

  test('timestamp anchors never vouch for a signer', async () => {
    const root = await createAuthorityRoot('a public authority root');
    const signer = await createIdentity({ commonName: 'the signer', issuer: root });
    const cms = await signatureBy(signer);

    const split: TrustPort = {
      anchors: async () => [],
      timestampAnchors: async () => [root.certificate],
    };
    expect((await validateChain(cms, split)).status).toBe('unknown');
    const other = await createAuthorityRoot('the company root');
    const both: TrustPort = {
      anchors: async () => [other.certificate],
      timestampAnchors: async () => [root.certificate],
    };
    expect((await validateChain(cms, both)).status).toBe('untrusted');
  });
});

describe("a timestamp authority's trust", () => {
  test('a certificate that is itself a timestamp anchor is trusted directly', async () => {
    const authority = await createTestTimestampAuthority();
    const token = await authority.sign({ digest, algorithm: 'sha256', subFilter: 'ETSI.RFC3161' });
    const check = await checkTimestampToken({ token, stamped });
    const judge = (trust: TrustPort) =>
      validateTimestampAuthority({ token: check.token!, trust, genTime: check.info!.genTime });

    const trusted = await judge({
      anchors: async () => [],
      timestampAnchors: async () => [authority.certificate],
    });
    expect(trusted.status).toBe('trusted');
    expect(trusted.path).toHaveLength(1);
    same(trusted.path![0]!, authority.certificate);

    const other = await createTestTimestampAuthority();
    const untrusted = await judge({
      anchors: async () => [],
      timestampAnchors: async () => [other.certificate],
    });
    expect(untrusted.status).toBe('untrusted');
  });

  test('a path leads from the authority to a root among the timestamp anchors', async () => {
    const root = await createAuthorityRoot('authority root');
    const authority = await createTimestampAuthorityIdentity('authority', root);
    const verdict = await authorityTrust(authority, {
      anchors: async () => [],
      timestampAnchors: async () => [root.certificate],
    });
    expect(verdict.status).toBe('trusted');
    same(verdict.path![0]!, authority.certificate);
    same(verdict.path![verdict.path!.length - 1]!, root.certificate);
  });

  test('an issuer the token does not carry is found in the signature it sits in', async () => {
    const root = await createAuthorityRoot('authority root');
    const intermediate = await createAuthorityRoot('authority intermediate', root);
    const authority = await createTimestampAuthorityIdentity('authority', intermediate);
    const trust: TrustPort = {
      anchors: async () => [],
      timestampAnchors: async () => [root.certificate],
    };

    const alone = await authorityTrust(authority, trust);
    expect(alone.status).toBe('untrusted');
    expect(alone.reason).toBe('no certificate was found that issued "authority"');

    const helped = await authorityTrust(authority, trust, {
      certificates: [intermediate.certificate],
    });
    expect(helped.status).toBe('trusted');
  });

  test('a port without timestamp anchors answers with its anchors', async () => {
    const root = await createAuthorityRoot('one root for both');
    const authority = await createTimestampAuthorityIdentity('authority', root);

    const one = await authorityTrust(authority, { anchors: async () => [root.certificate] });
    expect(one.status).toBe('trusted');

    // A port that has the member trusts exactly what it returns: its anchors are not asked.
    const empty = await authorityTrust(authority, {
      anchors: async () => [root.certificate],
      timestampAnchors: async () => [],
    });
    expect(empty).toMatchObject({ status: 'unknown', reason: 'no timestamp anchors configured' });

    expect(await authorityTrust(authority, null)).toMatchObject({ status: 'unknown' });
    expect(await authorityTrust(authority, { anchors: async () => [] })).toMatchObject({
      status: 'unknown',
      reason: 'no trust anchors configured',
    });
  });

  test('the certificate must be made for timestamping and nothing else, critically', async () => {
    const root = await createAuthorityRoot('authority root');
    const trust: TrustPort = {
      anchors: async () => [],
      timestampAnchors: async () => [root.certificate],
    };
    const codeSigning = '1.3.6.1.5.5.7.3.3';
    const cases: [Parameters<typeof createIdentity>[0], string][] = [
      [{ commonName: 'no purpose' }, 'has no extended key usage'],
      [{ commonName: 'another purpose', purposes: [codeSigning] }, 'does not allow timestamping'],
      [
        { commonName: 'two purposes', purposes: [OID.timeStamping, codeSigning] },
        'allows other uses besides timestamping',
      ],
      [
        { commonName: 'not critical', purposes: [OID.timeStamping], purposesCritical: false },
        'does not mark its timestamping purpose as critical',
      ],
    ];
    for (const [input, reason] of cases) {
      const authority = await createIdentity({ ...input, issuer: root });
      // The token itself is sound: purpose is a matter of trust, not of cryptography.
      const verdict = await authorityTrust(authority, trust);
      expect(verdict.status, input.commonName).toBe('untrusted');
      expect(verdict.reason).toContain(reason);
    }
  });

  test('a token dated outside its certificate is untrusted', async () => {
    const authority = await createTimestampAuthorityIdentity('authority', undefined, {
      notBefore: daysAgo(10),
    });
    const trust: TrustPort = {
      anchors: async () => [],
      timestampAnchors: async () => [authority.certificate],
    };
    const before = await authorityTrust(authority, trust, { genTime: daysAgo(20) });
    expect(before).toMatchObject({
      status: 'untrusted',
      reason: "the token is dated outside its authority certificate's validity",
    });
    expect((await authorityTrust(authority, trust, { genTime: daysAgo(5) })).status).toBe(
      'trusted',
    );
  });

  test('an expired authority is untrusted now, and trusted at a time it was valid', async () => {
    const root = await createAuthorityRoot('authority root', undefined, { notBefore: daysAgo(60) });
    const validity = { notBefore: daysAgo(30), notAfter: daysAgo(10) };
    const issued = await createTimestampAuthorityIdentity('issued authority', root, validity);
    const selfSigned = await createTimestampAuthorityIdentity('own anchor', undefined, validity);
    const trust: TrustPort = {
      anchors: async () => [],
      timestampAnchors: async () => [root.certificate, selfSigned.certificate],
    };
    for (const authority of [issued, selfSigned]) {
      const genTime = daysAgo(20);
      expect((await authorityTrust(authority, trust, { genTime })).status).toBe('untrusted');
      const then = await authorityTrust(authority, trust, { genTime, at: daysAgo(15) });
      expect(then.status).toBe('trusted');
    }
  });
});

describe("a signer's certificate must be made for signing", () => {
  const serverAuth = '1.3.6.1.5.5.7.3.1';
  const clientAuth = '1.3.6.1.5.5.7.3.2';
  const codeSigning = '1.3.6.1.5.5.7.3.3';
  const KEY_USAGE = "a key usage that doesn't allow signing";
  const EXTENDED = "an extended key usage that doesn't include signing documents";
  const refused = (reason: string) => ({
    status: 'untrusted',
    problem: 'not-for-signing',
    reason: expect.stringContaining(reason),
  });
  /**
   * A web server's certificate: it may sign, but it is made for server authentication. Signed by
   * itself, it is also its own authority, as a self-signed certificate usually is.
   */
  const webServer = (issuer?: TestIdentity) =>
    createIdentity({
      commonName: 'a web server',
      issuer,
      ca: !issuer,
      usage: issuer
        ? ['digitalSignature', 'keyEncipherment']
        : ['digitalSignature', 'keyEncipherment', 'keyCertSign'],
      purposes: [serverAuth],
      purposesCritical: false,
    });

  test('key usage and extended key usage, each when present, and both', async () => {
    const root = await createAuthorityRoot('a root');
    const trust: TrustPort = { anchors: async () => [root.certificate] };
    const cases: [Parameters<typeof createIdentity>[0], string | null][] = [
      [{ commonName: 'no key usage', usage: null }, null],
      [{ commonName: 'digitalSignature', usage: ['digitalSignature'] }, null],
      [{ commonName: 'nonRepudiation', usage: ['nonRepudiation'] }, null],
      [{ commonName: 'keyEncipherment', usage: ['keyEncipherment'] }, KEY_USAGE],
      [{ commonName: 'a certificate authority', usage: ['keyCertSign', 'cRLSign'] }, KEY_USAGE],
      [{ commonName: 'document signing', purposes: [OID.documentSigning] }, null],
      [{ commonName: 'Adobe', purposes: [OID.adobeAuthenticDocuments] }, null],
      [{ commonName: 'Microsoft', purposes: [OID.microsoftDocumentSigning] }, null],
      [{ commonName: 'email protection', purposes: [OID.emailProtection] }, null],
      [{ commonName: 'any purpose', purposes: [OID.anyExtendedKeyUsage] }, null],
      [
        { commonName: 'not critical', purposes: [OID.documentSigning], purposesCritical: false },
        null,
      ],
      [{ commonName: 'server authentication', purposes: [serverAuth] }, EXTENDED],
      [{ commonName: 'client authentication', purposes: [clientAuth] }, EXTENDED],
      [{ commonName: 'code signing', purposes: [codeSigning] }, EXTENDED],
      [{ commonName: 'timestamping', purposes: [OID.timeStamping] }, EXTENDED],
      [{ commonName: 'server and email', purposes: [serverAuth, OID.emailProtection] }, null],
      [
        {
          commonName: 'key usage fits, extended does not',
          usage: ['digitalSignature', 'nonRepudiation'],
          purposes: [serverAuth],
        },
        EXTENDED,
      ],
      [
        {
          commonName: 'extended fits, key usage does not',
          usage: ['keyEncipherment'],
          purposes: [OID.documentSigning],
        },
        KEY_USAGE,
      ],
    ];
    for (const [input, reason] of cases) {
      const signer = await createIdentity({ ...input, issuer: root });
      const verdict = await validateChain(await signatureBy(signer), trust);
      if (reason === null) {
        expect(verdict.status, input.commonName).toBe('trusted');
      } else {
        expect(verdict, input.commonName).toMatchObject(refused(reason));
        // The path is sound: purpose is a matter of trust, not of the path.
        expect(verdict.path, input.commonName).toBeUndefined();
      }
    }
  });

  test('from every source, a certificate listed as it is included', async () => {
    const root = await createAuthorityRoot('a root');
    const issued = await webServer(root);
    const own = await webServer();
    const cases: [string, TestIdentity, TrustPort][] = [
      ['a bare list', issued, { anchors: async () => [root.certificate] }],
      [
        'a source that answers per request',
        issued,
        {
          anchors: async () => [],
          trustAnchors: async () => ({
            anchors: [
              {
                certificate: root.certificate,
                uses: ['signatures'],
                source: { kind: 'other', name: 'a list' },
              },
            ],
            missing: [],
          }),
        },
      ],
      ['trustedCertificates()', issued, trustedCertificates([{ certificate: root.certificate }])],
      [
        'trustedCertificates() for that signer only',
        issued,
        trustedCertificates([{ certificate: root.certificate, signers: [issued.certificate] }]),
      ],
      [
        'the signer listed itself',
        issued,
        trustedCertificates([{ certificate: issued.certificate }]),
      ],
      [
        'combineTrust()',
        issued,
        combineTrust(
          { anchors: async () => [] },
          trustedCertificates([{ certificate: root.certificate }]),
        ),
      ],
      ['a self-signed signer in a bare list', own, { anchors: async () => [own.certificate] }],
      [
        'a self-signed signer listed as it is',
        own,
        trustedCertificates([{ certificate: own.certificate, name: 'our server' }]),
      ],
    ];
    for (const [name, signer, trust] of cases) {
      expect(await validateChain(await signatureBy(signer), trust), name).toMatchObject(
        refused(EXTENDED),
      );
    }

    const seal = await createIdentity({ commonName: 'our seal', ca: true });
    const listed = trustedCertificates([{ certificate: seal.certificate }]);
    expect((await validateChain(await signatureBy(seal), listed)).status).toBe('trusted');
  });

  test('a source that could not answer or be read leaves it untrusted, with its gap', async () => {
    const root = await createAuthorityRoot('a root');
    const signature = await signatureBy(await webServer(root));
    const offline: TrustPort = {
      anchors: async () => {
        throw new Error('offline');
      },
    };
    const gap = [{ reason: 'not-loaded', detail: 'offline' }];
    for (const trust of [
      offline,
      combineTrust(offline, trustedCertificates([{ certificate: root.certificate }])),
    ]) {
      expect(await validateChain(signature, trust)).toMatchObject({
        ...refused(EXTENDED),
        gaps: gap,
      });
    }
    // An entry that isn't a certificate, beside the root that would have vouched.
    const unreadable = { anchors: async () => [new Uint8Array([0]), root.certificate] };
    expect(await validateChain(signature, unreadable)).toMatchObject({
      ...refused(EXTENDED),
      gaps: [{ reason: 'not-understood' }],
    });
  });

  test('without trust, or with no anchors, it is not checked', async () => {
    const root = await createAuthorityRoot('a root');
    const signature = await signatureBy(await webServer(root));
    expect(await validateChain(signature, null)).toMatchObject({
      status: 'unknown',
      problem: 'none-configured',
    });
    expect(await validateChain(signature, { anchors: async () => [] })).toMatchObject({
      status: 'unknown',
      problem: 'none-configured',
    });
  });

  test("a timestamp authority's certificate keeps its own rule", async () => {
    const authority = await createTimestampAuthorityIdentity('the clock');
    const trust: TrustPort = {
      anchors: async () => [authority.certificate],
      timestampAnchors: async () => [authority.certificate],
    };
    expect(await validateChain(await signatureBy(authority), trust)).toMatchObject(
      refused(EXTENDED),
    );
    expect((await authorityTrust(authority, trust)).status).toBe('trusted');
  });
});

describe('cross-signed and reissued certificates', () => {
  /** An anchor, a cross-signed copy of it under another root, and a CA the anchor issued. */
  async function crossSignedAnchor() {
    const anchor = await createAuthorityRoot('the anchor');
    const crossSigned = await reissued(anchor, await createAuthorityRoot('an older root'));
    const ca = await createAuthorityRoot('the issuing ca', anchor);
    return { anchor, crossSigned, ca, trust: { anchors: async () => [anchor.certificate] } };
  }

  test('a signer is trusted through its anchor when the CMS carries a cross-signed copy of it', async () => {
    const { anchor, crossSigned, ca, trust } = await crossSignedAnchor();
    const signer = await createIdentity({ commonName: 'the signer', issuer: ca });

    for (const carried of [
      [ca.certificate, crossSigned],
      [crossSigned, ca.certificate],
    ]) {
      const verdict = await validateChain(await signatureBy(signer, carried), trust);
      expect(verdict.status).toBe('trusted');
      samePath(verdict.path, [signer.certificate, ca.certificate, anchor.certificate]);
    }
  });

  test('a timestamp authority is trusted through its anchor when a cross-signed copy is offered', async () => {
    const { anchor, crossSigned, ca } = await crossSignedAnchor();
    const authority = await createTimestampAuthorityIdentity('authority', ca);

    const verdict = await authorityTrust(
      authority,
      { anchors: async () => [], timestampAnchors: async () => [anchor.certificate] },
      { certificates: [ca.certificate, crossSigned] },
    );
    expect(verdict.status).toBe('trusted');
    samePath(verdict.path, [authority.certificate, ca.certificate, anchor.certificate]);
  });

  test('a cross-signed intermediate whose other issuer is not offered validates through the one that is', async () => {
    const root = await createAuthorityRoot('the root');
    const intermediate = await createAuthorityRoot('the intermediate', root);
    const crossSigned = await reissued(intermediate, await createAuthorityRoot('another root'));
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const trust = { anchors: async () => [root.certificate] };

    for (const carried of [
      [intermediate.certificate, crossSigned],
      [crossSigned, intermediate.certificate],
    ]) {
      const verdict = await validateChain(await signatureBy(signer, carried), trust);
      expect(verdict.status).toBe('trusted');
      samePath(verdict.path, [signer.certificate, intermediate.certificate, root.certificate]);
    }
  });

  test('a root rolled over to a new key leads to the old root', async () => {
    // The new root's certificate signed by the old root's key, under the same name: the step a
    // path needs, though its subject is the anchor's and its bytes are not.
    const oldRoot = await createAuthorityRoot('the root');
    const newRoot = await createAuthorityRoot('the root');
    const rollover = await reissued(newRoot, oldRoot);
    const ca = await createAuthorityRoot('the issuing ca', newRoot);
    const signer = await createIdentity({ commonName: 'the signer', issuer: ca });

    const verdict = await validateChain(await signatureBy(signer, [ca.certificate, rollover]), {
      anchors: async () => [oldRoot.certificate],
    });
    expect(verdict.status).toBe('trusted');
    samePath(verdict.path, [signer.certificate, ca.certificate, rollover, oldRoot.certificate]);
  });

  test('a dead end at the cross-signed copy is named when no anchor is reached', async () => {
    const { crossSigned, ca } = await crossSignedAnchor();
    const signer = await createIdentity({ commonName: 'the signer', issuer: ca });
    const unrelated = await createAuthorityRoot('an unrelated root');

    const verdict = await validateChain(await signatureBy(signer, [ca.certificate, crossSigned]), {
      anchors: async () => [unrelated.certificate],
    });
    expect(verdict.status).toBe('untrusted');
    expect(verdict.reason).toBe('no certificate was found that issued "the anchor"');
    same(verdict.withoutIssuer!, crossSigned);
  });

  test('a path that reaches the anchor and fails there is not blamed on the copy', async () => {
    const { crossSigned, ca, trust } = await crossSignedAnchor();
    const signer = await createIdentity({
      commonName: 'expired signer',
      issuer: ca,
      notBefore: daysAgo(30),
      notAfter: daysAgo(10),
    });

    const verdict = await validateChain(
      await signatureBy(signer, [ca.certificate, crossSigned]),
      trust,
    );
    expect(verdict).toMatchObject({
      status: 'untrusted',
      reason: 'The certificate is either not yet valid or expired',
    });
    expect(verdict.withoutIssuer).toBeUndefined();
  });

  test('certificates that issued each other end the search', async () => {
    const root = await createAuthorityRoot('the root');
    const intermediate = await createAuthorityRoot('the intermediate', root);
    const bridge = await createAuthorityRoot('the bridge');
    const intermediateByBridge = await reissued(intermediate, bridge);
    const bridgeByIntermediate = await reissued(bridge, intermediate);
    const signer = await createIdentity({ commonName: 'the signer', issuer: intermediate });
    const trust = { anchors: async () => [root.certificate] };
    const loop = [intermediateByBridge, bridgeByIntermediate];

    const withWayOut = await validateChain(
      await signatureBy(signer, [...loop, intermediate.certificate]),
      trust,
    );
    expect(withWayOut.status).toBe('trusted');
    samePath(withWayOut.path, [signer.certificate, intermediate.certificate, root.certificate]);

    const without = await validateChain(await signatureBy(signer, loop), trust);
    expect(without.status).toBe('untrusted');
  });
});
