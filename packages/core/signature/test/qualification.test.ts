/**
 * Qualified status as the verdict gives it: a source's answer about the certificate or the
 * timestamp authority, and the signature's own conclusion from it and from both summaries. The
 * EU's procedure that answers is tested where it lives, with the lists.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLocalEngine } from '@embedpdf/engine';
import type { DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { combineTrust, qualificationFor } from '../src/anchors';
import {
  createTestCertificateAuthority,
  createTestSigner,
  createTestTimestampAuthority,
  generateSigningKeyPair,
  sign,
  validateCertificatePath,
  validateSignatures,
  type AuthorityQualificationAnswer,
  type CmsSigner,
  type QualificationAnswer,
  type QualificationRequest,
  type QualifiedStatus,
  type SignerQualificationAnswer,
  type TestSigner,
  type TrustPort,
  type TrustRequest,
  type TrustSource,
} from '../src/index';
import {
  agreedQualification,
  signatureQualificationOf,
  timestampQualificationOf,
} from '../src/qualification';
import { issueCertificate } from '../src/signers/test-authority';
import { createAuthorityRoot, createTimestampAuthorityIdentity } from './helpers/pki';
import { buildTestToken } from './helpers/tokens';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
const FIELD = { kind: 'fqn', name: 'sig' } as const;
const AT = '2025-03-01T10:00:00.000Z';
const ISSUED = '2024-01-01T00:00:00.000Z';

const service = (name: string): TrustSource => ({
  kind: 'eu-trusted-list',
  name,
  country: 'EE',
  provider: 'Test provider',
  service: name,
  serviceType: 'http://uri.etsi.org/TrstSvc/Svctype/CA/QC',
  publisherChecked: true,
  issuedAt: '2025-01-01T00:00:00.000Z',
  refreshedAt: '2025-01-01T00:00:00.000Z',
});

/** A signer's answer: qualified for `kinds`, not for the others, its key in a qualified device. */
function signerAnswer(
  overrides: {
    forSignatures?: QualifiedStatus;
    forSeals?: QualifiedStatus;
    forWebsites?: QualifiedStatus;
    device?: QualifiedStatus | null;
    problem?: SignerQualificationAnswer['problem'];
    services?: TrustSource[];
    warnings?: SignerQualificationAnswer['warnings'];
  } = {},
): SignerQualificationAnswer {
  const forSignatures = overrides.forSignatures ?? 'qualified';
  const forSeals = overrides.forSeals ?? 'not-qualified';
  const forWebsites = overrides.forWebsites ?? 'not-qualified';
  const kinds = { forSignatures, forSeals, forWebsites };
  return {
    use: 'signatures',
    certificate: {
      ...kinds,
      whenJudged: { at: AT, ...kinds },
      whenIssued: { at: ISSUED, ...kinds },
      services: overrides.services ?? [service('Qualified certificates')],
    },
    device: overrides.device === undefined ? 'qualified' : overrides.device,
    problem: overrides.problem ?? null,
    warnings: overrides.warnings ?? [],
    gaps: [],
  };
}

function authorityAnswer(
  authority: QualifiedStatus,
  problem: AuthorityQualificationAnswer['problem'] = null,
): AuthorityQualificationAnswer {
  return {
    use: 'timestamps',
    authority,
    whenJudged: { at: AT, authority },
    whenStamped: { at: AT, authority },
    services: [service('Qualified timestamps')],
    problem,
    warnings: [],
    gaps: [],
  };
}

const signerRequest: QualificationRequest = {
  use: 'signatures',
  at: AT,
  atKind: 'now',
  check: {},
  certificate: new Uint8Array([1]),
  candidates: [],
  stampedAt: null,
};

describe("the signature's conclusion", () => {
  test('qualified: both summaries valid, the certificate qualified for one kind, the device qualified', () => {
    expect(signatureQualificationOf(signerAnswer(), ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'qualified',
      kind: 'signature',
      device: 'qualified',
      problem: null,
    });
    const seal = signerAnswer({ forSignatures: 'not-qualified', forSeals: 'qualified' });
    expect(signatureQualificationOf(seal, ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'qualified',
      kind: 'seal',
    });
  });

  test("invalid in either summary: not qualified, whatever the certificate's answer", () => {
    for (const summaries of [
      ['invalid', 'valid'],
      ['valid', 'invalid'],
      ['invalid', 'invalid'],
    ] as const) {
      expect(signatureQualificationOf(signerAnswer(), summaries, 'good')).toMatchObject({
        signature: 'not-qualified',
        problem: 'signature-invalid',
        kind: 'signature',
      });
    }
    const unknown = signerAnswer({ forSignatures: 'unknown', problem: 'list-inconsistent' });
    expect(signatureQualificationOf(unknown, ['valid', 'invalid'], 'good')).toMatchObject({
      signature: 'not-qualified',
      problem: 'signature-invalid',
    });
  });

  test('neither summary invalid, not both valid: undecided, for want of the signature', () => {
    for (const summaries of [
      ['valid-untrusted', 'valid'],
      ['valid', 'indeterminate'],
      ['valid-untrusted', 'valid-untrusted'],
    ] as const) {
      expect(signatureQualificationOf(signerAnswer(), summaries, 'good')).toMatchObject({
        signature: 'unknown',
        problem: 'signature-not-checked',
      });
    }
  });

  test("qualified for neither signatures nor seals: not qualified, for the certificate's reason", () => {
    const none = signerAnswer({
      forSignatures: 'not-qualified',
      device: null,
      problem: 'not-a-qualified-certificate',
    });
    expect(signatureQualificationOf(none, ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'not-qualified',
      kind: null,
      device: null,
      problem: 'not-a-qualified-certificate',
    });
    // Qualified only for websites makes no qualified signature.
    const website = signerAnswer({
      forSignatures: 'not-qualified',
      forWebsites: 'qualified',
      device: null,
      problem: 'not-a-qualified-certificate',
    });
    expect(signatureQualificationOf(website, ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'not-qualified',
      kind: null,
    });
  });

  test("undecided for signatures or seals, qualified for neither: undecided, for the certificate's reason", () => {
    const undecided = signerAnswer({
      forSignatures: 'unknown',
      device: null,
      problem: 'list-not-understood',
    });
    expect(signatureQualificationOf(undecided, ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'unknown',
      kind: null,
      problem: 'list-not-understood',
    });
    const seals = signerAnswer({
      forSignatures: 'not-qualified',
      forSeals: 'unknown',
      device: null,
      problem: 'times-disagree',
    });
    expect(signatureQualificationOf(seals, ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'unknown',
      problem: 'times-disagree',
    });
  });

  test('a qualified certificate whose key was not in a qualified device: not qualified', () => {
    const answer = signerAnswer({ device: 'not-qualified' });
    expect(signatureQualificationOf(answer, ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'not-qualified',
      kind: 'signature',
      problem: 'device-not-qualified',
    });
    const undecided = signerAnswer({ device: 'unknown', problem: 'list-inconsistent' });
    expect(signatureQualificationOf(undecided, ['valid', 'valid'], 'good')).toMatchObject({
      signature: 'unknown',
      problem: 'list-inconsistent',
    });
  });

  test("valid, but nobody said its path wasn't withdrawn: undecided", () => {
    expect(signatureQualificationOf(signerAnswer(), ['valid', 'valid'], 'unknown')).toMatchObject({
      signature: 'unknown',
      kind: 'signature',
      problem: 'revocation-not-checked',
    });
    // An answer that already says no stays no.
    const none = signerAnswer({ forSignatures: 'not-qualified', problem: 'not-granted' });
    expect(signatureQualificationOf(none, ['valid', 'valid'], 'unknown')).toMatchObject({
      signature: 'not-qualified',
      problem: 'not-granted',
    });
  });
});

describe("a timestamp's conclusion", () => {
  test('qualified: a valid token from a qualified authority', () => {
    expect(timestampQualificationOf(authorityAnswer('qualified'), 'valid', 'good')).toMatchObject({
      timestamp: 'qualified',
      authority: 'qualified',
      problem: null,
    });
  });

  test('an invalid token is not qualified; one not checked is undecided', () => {
    expect(timestampQualificationOf(authorityAnswer('qualified'), 'invalid', 'good')).toMatchObject(
      {
        timestamp: 'not-qualified',
        problem: 'signature-invalid',
      },
    );
    expect(
      timestampQualificationOf(authorityAnswer('qualified'), 'indeterminate', 'good'),
    ).toMatchObject({
      timestamp: 'unknown',
      problem: 'signature-not-checked',
    });
  });

  test("a valid token, but nobody said the authority's path wasn't withdrawn: undecided", () => {
    expect(
      timestampQualificationOf(authorityAnswer('qualified'), 'valid', 'unknown'),
    ).toMatchObject({ timestamp: 'unknown', problem: 'revocation-not-checked' });
    expect(
      timestampQualificationOf(authorityAnswer('not-qualified', 'not-listed'), 'valid', 'unknown'),
    ).toMatchObject({ timestamp: 'not-qualified', problem: 'not-listed' });
  });

  test("the authority's answer when it isn't qualified", () => {
    expect(
      timestampQualificationOf(authorityAnswer('not-qualified', 'not-listed'), 'valid', 'good'),
    ).toMatchObject({ timestamp: 'not-qualified', problem: 'not-listed' });
    expect(
      timestampQualificationOf(authorityAnswer('unknown', 'times-disagree'), 'valid', 'good'),
    ).toMatchObject({ timestamp: 'unknown', problem: 'times-disagree' });
  });
});

describe('several sources', () => {
  test('answers that agree count once, with every service and warning', () => {
    const a = signerAnswer({ services: [service('one')], warnings: ['service-listed-twice'] });
    const b = signerAnswer({
      services: [service('two'), service('one')],
      warnings: ['several-types'],
    });
    const agreed = agreedQualification(signerRequest, [a, b]);
    expect(agreed).toMatchObject({ device: 'qualified', problem: null });
    expect(agreed.use === 'signatures' && agreed.certificate.services.map((s) => s.name)).toEqual([
      'one',
      'two',
    ]);
    expect(agreed.warnings).toEqual(['service-listed-twice', 'several-types']);
  });

  test('equivalent decisions agree across property order and time offsets', () => {
    const signer = signerAnswer();
    const { certificate } = signer;
    const { at, forWebsites, forSeals, forSignatures } = certificate.whenJudged;
    const other = {
      ...signer,
      certificate: {
        ...certificate,
        whenJudged: { forWebsites, forSeals, forSignatures, at },
        whenIssued: { ...certificate.whenIssued, at: '2024-01-01T01:00:00+01:00' },
      },
    };
    const stamp = authorityAnswer('qualified');
    const second = { ...stamp, whenStamped: { authority: stamp.authority, at: AT } };
    const request: QualificationRequest = { ...signerRequest, use: 'timestamps', stampedAt: AT };
    expect(agreedQualification(signerRequest, [signer, other])).toEqual(signer);
    expect(agreedQualification(request, [stamp, second])).toEqual(stamp);
    expect(
      agreedQualification(request, [
        stamp,
        {
          ...second,
          whenStamped: { ...second.whenStamped, at: ISSUED },
        },
      ]),
    ).toMatchObject({ problem: 'sources-disagree' });
  });

  test('two that differ decide nothing, in either order', () => {
    const qualified = signerAnswer();
    const not = signerAnswer({ forSignatures: 'not-qualified', device: null });
    for (const answers of [
      [qualified, not],
      [not, qualified],
    ]) {
      expect(agreedQualification(signerRequest, answers)).toMatchObject({
        problem: 'sources-disagree',
        device: null,
        certificate: { forSignatures: 'unknown', forSeals: 'unknown', forWebsites: 'unknown' },
      });
    }
    // The device decides too.
    const noDevice = signerAnswer({ device: 'not-qualified' });
    expect(agreedQualification(signerRequest, [qualified, noDevice])).toMatchObject({
      problem: 'sources-disagree',
    });
  });

  test('a source without its list leaves the deciding to the others, and its gap stays', () => {
    const gap = {
      source: { kind: 'app', name: 'lists' } as TrustSource,
      reason: 'not-loaded' as const,
      detail: 'offline',
    };
    const unavailable: QualificationAnswer = {
      ...signerAnswer({
        forSignatures: 'unknown',
        forSeals: 'unknown',
        forWebsites: 'unknown',
        device: null,
        problem: 'source-unavailable',
      }),
      gaps: [gap],
    };
    const agreed = agreedQualification(signerRequest, [unavailable, signerAnswer()]);
    expect(agreed).toMatchObject({ device: 'qualified', problem: null, gaps: [gap] });

    expect(agreedQualification(signerRequest, [unavailable, unavailable])).toMatchObject({
      problem: 'source-unavailable',
      gaps: [gap, gap],
    });
    const outOfDate = {
      ...unavailable,
      problem: 'source-out-of-date' as const,
      gaps: [{ ...gap, reason: 'out-of-date' as const }],
    };
    expect(agreedQualification(signerRequest, [outOfDate, outOfDate])).toMatchObject({
      problem: 'source-out-of-date',
    });
  });

  test('a source that fails, or answers the other question, is a gap', async () => {
    const throws: TrustPort = {
      anchors: async () => [],
      qualification: async () => {
        throw new Error('the lists are down');
      },
    };
    expect(await qualificationFor(throws, signerRequest)).toMatchObject({
      use: 'signatures',
      problem: 'source-unavailable',
      gaps: [{ source: { kind: 'app', name: 'qualification()' }, detail: 'the lists are down' }],
    });
    const wrong: TrustPort = {
      anchors: async () => [],
      qualification: async () => authorityAnswer('qualified'),
    };
    expect(await qualificationFor(wrong, signerRequest)).toMatchObject({
      use: 'signatures',
      problem: 'source-unavailable',
    });
    expect(await qualificationFor({ anchors: async () => [] }, signerRequest)).toBeNull();
  });

  test('a source that answers with the wrong shape is a gap, never a rejection', async () => {
    const good = signerAnswer();
    const malformed: unknown[] = [
      { ...good, certificate: undefined },
      { ...good, certificate: { ...good.certificate, forSignatures: 'yes' } },
      { ...good, certificate: { ...good.certificate, whenJudged: undefined } },
      { ...good, certificate: { ...good.certificate, whenIssued: { at: 'soon' } } },
      {
        ...good,
        certificate: {
          ...good.certificate,
          whenIssued: { ...good.certificate.whenIssued, at: '2025-02-30T00:00:00Z' },
        },
      },
      { ...good, certificate: { ...good.certificate, services: 'all' } },
      { ...good, device: 'maybe' },
      { ...good, problem: 7 },
      { ...good, warnings: [1] },
      { ...good, gaps: [{ reason: 'other' }] },
    ];
    for (const answer of malformed) {
      const port: TrustPort = {
        anchors: async () => [],
        qualification: async () => answer as QualificationAnswer,
      };
      expect(await qualificationFor(port, signerRequest)).toMatchObject({
        certificate: { forSignatures: 'unknown' },
        device: null,
        problem: 'source-unavailable',
        gaps: [{ source: { kind: 'app', name: 'qualification()' } }],
      });
    }
    const stamp = authorityAnswer('qualified');
    const timestampRequest: QualificationRequest = { ...signerRequest, use: 'timestamps' };
    for (const answer of [
      { ...stamp, authority: 'yes' },
      { ...stamp, whenStamped: null },
      { ...stamp, services: undefined },
    ]) {
      const port: TrustPort = {
        anchors: async () => [],
        qualification: async () => answer as QualificationAnswer,
      };
      expect(await qualificationFor(port, timestampRequest)).toMatchObject({
        authority: 'unknown',
        problem: 'source-unavailable',
      });
    }
    // A problem or a warning this version doesn't know still fits.
    const newer = { ...good, problem: 'newer-problem', warnings: ['newer-warning'] };
    const port: TrustPort = {
      anchors: async () => [],
      qualification: async () => newer as unknown as QualificationAnswer,
    };
    expect(await qualificationFor(port, signerRequest)).toBe(newer);
  });

  test('a source cannot qualify conflicting kinds or override either time', async () => {
    const signer = signerAnswer();
    const { certificate } = signer;
    const stamp = authorityAnswer('qualified');
    const conflicting: QualificationAnswer[] = [
      signerAnswer({ forSeals: 'qualified' }),
      signerAnswer({ forWebsites: 'qualified' }),
      {
        ...signer,
        certificate: {
          ...certificate,
          whenIssued: { ...certificate.whenIssued, forSignatures: 'not-qualified' },
        },
      },
      {
        ...signer,
        certificate: {
          ...certificate,
          whenJudged: { ...certificate.whenJudged, forSeals: 'qualified' },
        },
      },
      { ...stamp, whenStamped: { at: AT, authority: 'unknown' } },
      { ...stamp, whenJudged: { at: AT, authority: 'not-qualified' } },
    ];
    for (const answer of conflicting) {
      const port: TrustPort = { anchors: async () => [], qualification: async () => answer };
      const result = await qualificationFor(port, { ...signerRequest, use: answer.use });
      expect(result).toMatchObject({
        problem: 'source-unavailable',
        gaps: [{ reason: 'not-loaded' }],
      });
      if (result?.use === 'signatures') {
        expect(result.certificate.forSignatures).toBe('unknown');
      } else {
        expect(result?.authority).toBe('unknown');
      }
    }
  });

  test('combineTrust() answers only when one of its sources can', async () => {
    const plain: TrustPort = { anchors: async () => [] };
    expect(combineTrust(plain, plain).qualification).toBeUndefined();
    const answering: TrustPort = {
      anchors: async () => [],
      qualification: async () => signerAnswer(),
    };
    const combined = combineTrust(plain, answering);
    expect(await combined.qualification!(signerRequest)).toMatchObject({ device: 'qualified' });
  });
});

describe('validateCertificatePath()', () => {
  test('a direct match still requires a readable certificate', async () => {
    const bytes = Uint8Array.of(1, 2, 3);
    expect(
      await validateCertificatePath({ certificate: bytes, anchor: bytes.slice(), at: AT }),
    ).toBeNull();
    const { certificate } = await createTestCertificateAuthority();
    expect(
      await validateCertificatePath({ certificate, anchor: certificate.slice(), at: AT }),
    ).toEqual([certificate]);
  });

  test('invalid validation times cannot produce a path', async () => {
    const ca = await createTestCertificateAuthority();
    const { certificate } = await ca.issueSigner();
    for (const at of ['not-a-date', '2025-02-30T00:00:00Z', '']) {
      expect(await validateCertificatePath({ certificate, anchor: ca.certificate, at })).toBeNull();
      expect(await validateCertificatePath({ certificate, anchor: certificate, at })).toBeNull();
    }
  });

  test('a path from the listed certificate to the one judged, at a time', async () => {
    const authority = await createTestCertificateAuthority({ commonName: 'listed' });
    const signer = await authority.issueSigner({ commonName: 'Ada' });
    const now = new Date().toISOString();
    const path = await validateCertificatePath({
      certificate: signer.certificate,
      anchor: authority.certificate,
      at: now,
    });
    expect(path).toHaveLength(2);
    expect(path![0]).toEqual(signer.certificate);
    expect(path![1]).toEqual(authority.certificate);

    const other = await createTestCertificateAuthority({ commonName: 'other' });
    expect(
      await validateCertificatePath({
        certificate: signer.certificate,
        anchor: other.certificate,
        at: now,
      }),
    ).toBeNull();
    // Before the certificates were issued, no path holds.
    expect(
      await validateCertificatePath({
        certificate: signer.certificate,
        anchor: authority.certificate,
        at: '2001-01-01T00:00:00Z',
      }),
    ).toBeNull();
    expect(
      await validateCertificatePath({
        certificate: new Uint8Array([1, 2, 3]),
        anchor: authority.certificate,
        at: now,
      }),
    ).toBeNull();
  });

  test("the anchor counts by its name and key: its own dates and whether it says it is an authority don't", async () => {
    const DAY = 24 * 3600 * 1000;
    const ago = (days: number) => new Date(Date.now() - days * DAY);
    const keys = await generateSigningKeyPair('RSA-PKCS1-v1_5', 'sha256', true);
    const der = (certificate: { toSchema(full: boolean): { toBER(): ArrayBuffer } }) =>
      new Uint8Array(certificate.toSchema(true).toBER());
    /** A certificate of the one name and key, as `kind`, valid as given. */
    const listed = (kind: 'authority' | 'signer', notBefore: Date, notAfter: Date) =>
      issueCertificate({
        kind,
        commonName: 'Listed authority',
        country: 'EE',
        publicKey: keys.publicKey,
        privateKey: keys.privateKey,
        notBefore,
        notAfter,
      });
    const original = await listed('authority', ago(2000), ago(-2000));
    const signerKeys = await generateSigningKeyPair('ECDSA', 'sha256', true);
    const signer = der(
      await issueCertificate({
        kind: 'signer',
        commonName: 'Ada',
        publicKey: signerKeys.publicKey,
        issuer: { certificate: original, privateKey: keys.privateKey },
        notBefore: ago(100),
        notAfter: ago(-300),
      }),
    );
    const issuedAt = new Date(ago(100).getTime() + 1000).toISOString();
    const now = new Date().toISOString();
    const anchors = {
      'a renewal valid only since after the signer was issued': await listed(
        'authority',
        ago(10),
        ago(-2000),
      ),
      'one that ran out before': await listed('authority', ago(2000), ago(200)),
      'one that says it is no authority': await listed('signer', ago(2000), ago(-2000)),
    };
    for (const [label, anchor] of Object.entries(anchors)) {
      for (const at of [issuedAt, now]) {
        const path = await validateCertificatePath({
          certificate: signer,
          anchor: der(anchor),
          at,
        });
        expect(path, `${label}, at ${at}`).toEqual([signer, der(anchor)]);
      }
    }
    // The certificate judged is still held to its own dates.
    expect(
      await validateCertificatePath({
        certificate: signer,
        anchor: der(original),
        at: ago(200).toISOString(),
      }),
    ).toBeNull();
  });
});

describe('in the verdict', () => {
  let engine: Engine;
  let base: Uint8Array;
  let signer: TestSigner;
  let opened = 0;

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    base = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
    signer = await createTestSigner({ commonName: 'Ada Lovelace' });
  });
  afterAll(async () => {
    await engine.destroy();
  });

  async function withDocument<T>(
    bytes: Uint8Array,
    body: (doc: DocumentHandle) => Promise<T>,
  ): Promise<T> {
    const doc = await engine.open(
      { kind: 'bytes', id: `qualification-${opened++}`, bytes },
      { scope: ['*'] },
    );
    try {
      return await body(doc);
    } finally {
      await doc.close();
    }
  }

  const signedFile = () =>
    withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, key: signer });
      return new Uint8Array(await doc.download());
    });

  /** Trust in the signer's own certificate, and a source that says it is qualified. */
  function trustSaying(answer: QualificationAnswer = signerAnswer()) {
    const requests: QualificationRequest[] = [];
    const trustRequests: TrustRequest[] = [];
    const trust: TrustPort = {
      anchors: async () => [],
      trustAnchors: async (request) => (
        trustRequests.push(request),
        {
          anchors: [
            {
              certificate: signer.certificate,
              uses: ['signatures'],
              source: { kind: 'app', name: 'Own signer' },
            },
          ],
          missing: [],
        }
      ),
      qualification: async (request) => (requests.push(request), answer),
    };
    return { trust, requests, trustRequests };
  }

  async function addField(doc: DocumentHandle): Promise<void> {
    const page = (await doc.pages.list()).pages[0]!;
    await doc.forms.create({
      kind: 'text',
      name: 'purchase_order',
      widgets: [{ page: page.ref, rect: { x: 40, y: 80, width: 120, height: 20 } }],
    } as never);
  }

  test('a qualified signature, asked about its signer, in the same check as trust', async () => {
    const { trust, requests, trustRequests } = trustSaying();
    await withDocument(await signedFile(), async (doc) => {
      const [verdict] = await validateSignatures(doc, { trust });
      expect(verdict).toMatchObject({
        summary: 'valid',
        qualification: { signature: 'qualified', kind: 'signature', device: 'qualified' },
      });
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ use: 'signatures', atKind: 'now', stampedAt: null });
    // The same check as trust's, so a source answers both from one version of what it reads.
    expect(trustRequests.length).toBeGreaterThan(0);
    for (const each of trustRequests) expect(requests[0]!.check).toBe(each.check);
    expect(requests[0]!.certificate).toEqual(signer.certificate);
    expect(requests[0]!.candidates.some((each) => bytesMatch(each, signer.certificate))).toBe(
      false,
    );
  });

  test('a signature with a timestamp: its signer is asked at the time the timestamp proves', async () => {
    const authority = await createTestTimestampAuthority();
    const requests: QualificationRequest[] = [];
    const trustRequests: TrustRequest[] = [];
    const trust: TrustPort = {
      anchors: async () => [],
      trustAnchors: async (request) => (
        trustRequests.push(request),
        {
          anchors: [
            {
              certificate:
                request.use === 'signatures' ? signer.certificate : authority.certificate,
              uses: [request.use],
              source: { kind: 'app', name: 'Own' },
            },
          ],
          missing: [],
        }
      ),
      qualification: async (request) => (
        requests.push(request),
        request.use === 'signatures' ? signerAnswer() : authorityAnswer('qualified')
      ),
    };
    const stamped = await withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, key: signer, timestampAuthority: authority });
      return new Uint8Array(await doc.download());
    });
    let stampedAt = '';
    await withDocument(stamped, async (doc) => {
      const [verdict] = await validateSignatures(doc, { trust });
      expect(verdict!.validationTime.kind).toBe('timestamp');
      if (verdict!.validationTime.kind === 'timestamp')
        stampedAt = verdict!.validationTime.stampedAt;
      expect(verdict!.qualification).toMatchObject({ signature: 'qualified' });
      expect(verdict!.timestamp?.qualification).toMatchObject({ timestamp: 'qualified' });
    });
    const asked = requests.find((request) => request.use === 'signatures')!;
    expect(asked).toMatchObject({ atKind: 'timestamp', stampedAt: null });
    expect(Date.parse(asked.at)).toBe(Date.parse(stampedAt));
    for (const request of requests) expect(request.check).toBe(trustRequests[0]!.check);
  });

  test('a signer issued by a listed authority: qualified only with an answer that it was not withdrawn', async () => {
    const ca = await createTestCertificateAuthority({
      country: 'EE',
      organization: 'Test provider',
    });
    const issued = await ca.issueSigner({
      algorithm: 'ECDSA',
      qcStatements: { compliance: true, types: ['signatures'], qscd: true },
    });
    const trust: TrustPort = {
      anchors: async () => [],
      trustAnchors: async () => ({
        anchors: [
          {
            certificate: ca.certificate,
            uses: ['signatures'],
            source: { kind: 'app', name: 'CA' },
          },
        ],
        missing: [],
      }),
      qualification: async () => signerAnswer(),
    };
    const signed = await withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, key: issued });
      return new Uint8Array(await doc.download());
    });
    await withDocument(signed, async (doc) => {
      const [unasked] = await validateSignatures(doc, { trust });
      expect(unasked).toMatchObject({
        summary: 'valid',
        revocation: 'unknown',
        qualification: { signature: 'unknown', problem: 'revocation-not-checked' },
      });
      const [asked] = await validateSignatures(doc, { trust, revocation: ca.revocation });
      expect(asked).toMatchObject({
        summary: 'valid',
        revocation: 'good',
        qualification: { signature: 'qualified', problem: null },
      });
      ca.revoke(issued, { at: new Date(Date.now() - 3600_000), reason: 'key-compromise' });
      const [revoked] = await validateSignatures(doc, { trust, revocation: ca.revocation });
      expect(revoked).toMatchObject({
        summary: 'invalid',
        qualification: { signature: 'not-qualified', problem: 'signature-invalid' },
      });
      // Without anyone to ask, the withdrawal isn't seen, and the signature isn't qualified.
      const [unseen] = await validateSignatures(doc, { trust });
      expect(unseen).toMatchObject({
        summary: 'valid',
        qualification: { signature: 'unknown', problem: 'revocation-not-checked' },
      });
    });
  });

  test.each(['signature', 'document', 'chain'])(
    'qualification needs revocation evidence for the %s timestamp that proves the time',
    async (mode) => {
      const root = await createAuthorityRoot('Timestamp root');
      const issued = await createTimestampAuthorityIdentity('Issued authority', root);
      const direct = await createTestTimestampAuthority();
      const authority: CmsSigner = {
        kind: 'cms',
        sign: ({ digest, algorithm }) =>
          buildTestToken({ digest, hash: algorithm, authority: issued.signer }),
      };
      const trust: TrustPort = {
        anchors: async () => [signer.certificate],
        timestampAnchors: async () => [root.certificate, direct.certificate],
        qualification: async ({ use }) =>
          use === 'signatures' ? signerAnswer() : authorityAnswer('qualified'),
      };
      const file = await withDocument(base, async (doc) => {
        await sign(doc, {
          field: FIELD,
          key: signer,
          timestampAuthority:
            mode === 'signature' ? authority : mode === 'chain' ? direct : undefined,
        });
        if (mode !== 'signature') await sign(doc, { kind: 'timestamp', key: authority });
        return new Uint8Array(await doc.download());
      });
      await withDocument(file, async (doc) => {
        const [signature] = await validateSignatures(doc, { trust });
        expect(signature).toMatchObject({
          summary: 'valid',
          revocation: 'good',
          validationTime: { kind: 'timestamp' },
          qualification: { signature: 'unknown', problem: 'revocation-not-checked' },
        });
        if (mode === 'chain') {
          expect(signature!.timestamp).toMatchObject({
            summary: 'valid',
            revocation: 'good',
            qualification: { timestamp: 'unknown', problem: 'revocation-not-checked' },
          });
        }
        // When judging the signer now, no timestamp establishes the validation time.
        const [now] = await validateSignatures(doc, { trust, validationTime: { kind: 'now' } });
        expect(now!.qualification?.signature).toBe('qualified');
      });
    },
  );

  test('a document timestamp from an authority an issuer certified: qualified only with an answer about it', async () => {
    const root = await createAuthorityRoot('the timestamp root');
    const issuedAuthority = await createTimestampAuthorityIdentity('the issued authority', root);
    const trust: TrustPort = {
      anchors: async () => [],
      trustAnchors: async (request) => ({
        anchors:
          request.use === 'timestamps'
            ? [
                {
                  certificate: root.certificate,
                  uses: ['timestamps'],
                  source: { kind: 'app', name: 'Root' },
                },
              ]
            : [],
        missing: [],
      }),
      qualification: async () => authorityAnswer('qualified'),
    };
    const stamped = await withDocument(base, async (doc) => {
      await sign(doc, {
        field: FIELD,
        kind: 'timestamp',
        key: {
          kind: 'cms',
          sign: ({ digest, algorithm }) =>
            buildTestToken({ digest, hash: algorithm, authority: issuedAuthority.signer }),
        },
      });
      return new Uint8Array(await doc.download());
    });
    await withDocument(stamped, async (doc) => {
      const [verdict] = await validateSignatures(doc, { trust });
      expect(verdict!.timestamp).toMatchObject({
        summary: 'valid',
        revocation: 'unknown',
        qualification: { timestamp: 'unknown', problem: 'revocation-not-checked' },
      });
    });
  });

  test('no source that answers: null', async () => {
    await withDocument(await signedFile(), async (doc) => {
      const [verdict] = await validateSignatures(doc, {
        trust: { anchors: async () => [signer.certificate] },
      });
      expect(verdict!.qualification).toBeNull();
    });
  });

  test('a signer nobody vouches for: the certificate is still judged, the signature undecided', async () => {
    const { trust } = trustSaying();
    await withDocument(await signedFile(), async (doc) => {
      const [verdict] = await validateSignatures(doc, {
        trust: { anchors: async () => [], qualification: trust.qualification! },
      });
      expect(verdict).toMatchObject({
        summary: 'valid-untrusted',
        qualification: {
          signature: 'unknown',
          problem: 'signature-not-checked',
          certificate: { forSignatures: 'qualified' },
        },
      });
    });
  });

  test('a save that would break a qualified signature: not qualified', async () => {
    const { trust } = trustSaying();
    await withDocument(await signedFile(), async (doc) => {
      await addField(doc);
      const [verdict] = await validateSignatures(doc, { trust, until: 'working-copy' });
      expect(verdict).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'valid',
        qualification: { signature: 'not-qualified', problem: 'signature-invalid' },
      });
    });
  });

  test("an opened file whose signature doesn't hold: not qualified, though a save would mend it", async () => {
    const { trust } = trustSaying();
    const broken = await withDocument(await signedFile(), async (doc) => {
      await addField(doc);
      return new Uint8Array(await doc.download());
    });
    await withDocument(broken, async (doc) => {
      const { fields } = await doc.forms.list();
      await doc.forms.delete(fields.find((each) => each.name === 'purchase_order')!.ref);
      const [verdict] = await validateSignatures(doc, { trust, until: 'working-copy' });
      expect(verdict).toMatchObject({
        summary: 'valid',
        persistedSummary: 'invalid',
        qualification: { signature: 'not-qualified', problem: 'signature-invalid' },
      });
    });
  });

  test('a source that answers with the wrong shape leaves the verdict whole', async () => {
    await withDocument(await signedFile(), async (doc) => {
      const [verdict] = await validateSignatures(doc, {
        trust: {
          anchors: async () => [signer.certificate],
          qualification: async () => ({ use: 'signatures' }) as unknown as QualificationAnswer,
        },
      });
      expect(verdict).toMatchObject({
        summary: 'valid',
        qualification: { signature: 'unknown', problem: 'source-unavailable' },
      });
    });
  });

  test('a source that fails leaves the verdict whole', async () => {
    await withDocument(await signedFile(), async (doc) => {
      const [verdict] = await validateSignatures(doc, {
        trust: {
          anchors: async () => [signer.certificate],
          qualification: async () => {
            throw new Error('the lists are down');
          },
        },
      });
      expect(verdict).toMatchObject({
        summary: 'valid',
        qualification: { signature: 'unknown', problem: 'source-unavailable' },
      });
    });
  });

  test("a document timestamp: no signature's answer, the token's from its authority", async () => {
    const authority = await createTestTimestampAuthority();
    const requests: QualificationRequest[] = [];
    const trustRequests: TrustRequest[] = [];
    const trust: TrustPort = {
      anchors: async () => [],
      trustAnchors: async (request) => (
        trustRequests.push(request),
        {
          anchors: [
            {
              certificate: authority.certificate,
              uses: ['timestamps'],
              source: { kind: 'app', name: 'Own authority' },
            },
          ],
          missing: [],
        }
      ),
      qualification: async (request) => (requests.push(request), authorityAnswer('qualified')),
    };
    const stamped = await withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, kind: 'timestamp', key: authority });
      return new Uint8Array(await doc.download());
    });
    await withDocument(stamped, async (doc) => {
      const [verdict] = await validateSignatures(doc, { trust });
      expect(verdict!.qualification).toBeNull();
      expect(verdict!.timestamp?.qualification).toMatchObject({
        timestamp: 'qualified',
        authority: 'qualified',
      });
    });
    expect(requests).toHaveLength(1);
    expect(requests[0]).toMatchObject({ use: 'timestamps', atKind: 'now' });
    expect(trustRequests.length).toBeGreaterThan(0);
    for (const each of trustRequests) expect(requests[0]!.check).toBe(each.check);
    expect(requests[0]!.certificate).toEqual(authority.certificate);
    expect(requests[0]!.stampedAt).toEqual(expect.stringMatching(/^\d{4}-\d\d-\d\dT/));
  });
});

function bytesMatch(a: Uint8Array, b: Uint8Array): boolean {
  return a.length === b.length && a.every((byte, index) => byte === b[index]);
}
