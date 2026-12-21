/**
 * What a file can make a path search cost. A file decides how many certificates it offers and
 * how they name each other; every search has a bound, and reaching one gives an unknown trust
 * with a reason, never a stall.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { createLocalEngine, type Engine } from '@embedpdf/engine';

import { ensureEngine } from '../src/cms/engine';
import { certificateFromDer } from '../src/cms/parse';
import {
  buildDetachedCms,
  generateSigningKeyPair,
  sign,
  trustedCertificates,
  validateChain,
  validateSignatures,
  webCryptoSigner,
  type TrustPort,
} from '../src/index';
import {
  IssuerGraph,
  MAX_ISSUER_CANDIDATES,
  MAX_OFFERED_CERTIFICATES,
  MAX_SIGNATURE_CHECKS,
} from '../src/issuers';
import { validateChainAmong } from '../src/trust';

const DAY = 24 * 3600 * 1000;
const digest = new Uint8Array(32).map((_, i) => (i * 7 + 3) & 0xff);
let serial = 1;

const keys = () => generateSigningKeyPair('ECDSA', 'sha256', true) as Promise<CryptoKeyPair>;

function nameOf(commonName: string): pkijs.RelativeDistinguishedNames {
  const name = new pkijs.RelativeDistinguishedNames();
  name.typesAndValues.push(
    new pkijs.AttributeTypeAndValue({
      type: '2.5.4.3',
      value: new asn1js.Utf8String({ value: commonName }),
    }),
  );
  return name;
}

/**
 * A certificate for `publicKey` named `subject`, saying `issuer` issued it, signed by
 * `signingKey`. `ownKeyId` states its key identifier; `issuerKeyId` names its issuer's, and
 * `issuerAndSerial` names its issuer by that issuer's own issuer and serial number instead.
 */
async function issue(input: {
  subject: string;
  issuer: string;
  publicKey: CryptoKey;
  signingKey: CryptoKey;
  authority?: boolean;
  ownKeyId?: number;
  issuerKeyId?: number;
  issuerAndSerial?: Uint8Array;
}): Promise<Uint8Array> {
  ensureEngine();
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: serial++ });
  certificate.subject = nameOf(input.subject);
  certificate.issuer = nameOf(input.issuer);
  certificate.notBefore.value = new Date(Date.now() - DAY);
  certificate.notAfter.value = new Date(Date.now() + 365 * DAY);
  const extensions: pkijs.Extension[] = [];
  if (input.authority !== undefined) {
    const constraints = new pkijs.BasicConstraints({ cA: input.authority });
    extensions.push(
      new pkijs.Extension({
        extnID: '2.5.29.19',
        critical: true,
        extnValue: constraints.toSchema().toBER(false),
        parsedValue: constraints,
      }),
    );
  }
  if (input.ownKeyId !== undefined) {
    const identifier = keyId(input.ownKeyId);
    extensions.push(
      new pkijs.Extension({
        extnID: '2.5.29.14',
        extnValue: identifier.toBER(false),
        parsedValue: identifier,
      }),
    );
  }
  if (input.issuerKeyId !== undefined || input.issuerAndSerial) {
    const issuer = input.issuerAndSerial && certificateFromDer(input.issuerAndSerial);
    const authority = new pkijs.AuthorityKeyIdentifier(
      issuer
        ? {
            authorityCertIssuer: [new pkijs.GeneralName({ type: 4, value: issuer.issuer })],
            authorityCertSerialNumber: issuer.serialNumber,
          }
        : { keyIdentifier: keyId(input.issuerKeyId!) },
    );
    extensions.push(
      new pkijs.Extension({
        extnID: '2.5.29.35',
        extnValue: authority.toSchema().toBER(false),
        parsedValue: authority,
      }),
    );
  }
  if (extensions.length > 0) certificate.extensions = extensions;
  await certificate.subjectPublicKeyInfo.importKey(input.publicKey);
  await certificate.sign(input.signingKey, 'SHA-256');
  return new Uint8Array(certificate.toSchema(true).toBER(false));
}

const keyId = (fill: number) =>
  new asn1js.OctetString({ valueHex: new Uint8Array(20).fill(fill).buffer });

/** A certificate whose signature and key are filler: no check of it holds. */
function junk(subject: string, issuer: string): Uint8Array {
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: serial++ });
  certificate.subject = nameOf(subject);
  certificate.issuer = nameOf(issuer);
  certificate.notBefore.value = new Date(Date.now() - DAY);
  certificate.notAfter.value = new Date(Date.now() + 365 * DAY);
  certificate.signature.algorithmId = '1.2.840.10045.4.3.2';
  certificate.signatureAlgorithm.algorithmId = '1.2.840.10045.4.3.2';
  const key = new Uint8Array(65);
  key[0] = 4;
  new DataView(key.buffer).setUint32(1, serial);
  certificate.subjectPublicKeyInfo.algorithm.algorithmId = '1.2.840.10045.2.1';
  certificate.subjectPublicKeyInfo.algorithm.algorithmParams = new asn1js.ObjectIdentifier({
    value: '1.2.840.10045.3.1.7',
  });
  certificate.subjectPublicKeyInfo.subjectPublicKey = new asn1js.BitString({
    valueHex: key.buffer,
  });
  certificate.signatureValue = new asn1js.BitString({
    valueHex: new Uint8Array(70).fill(1).buffer,
  });
  return new Uint8Array(certificate.toSchema(true).toBER(false));
}

interface Anchor {
  certificate: Uint8Array;
  keys: CryptoKeyPair;
}

async function anchorNamed(name: string, ownKeyId?: number): Promise<Anchor> {
  const pair = await keys();
  const certificate = await issue({
    subject: name,
    issuer: name,
    publicKey: pair.publicKey,
    signingKey: pair.privateKey,
    authority: true,
    ownKeyId,
  });
  return { certificate, keys: pair };
}

/** A CAdES signature by `privateKey` for `certificate`, carrying `carried` after it. */
function signatureBy(input: {
  certificate: Uint8Array;
  privateKey: CryptoKey;
  carried?: Uint8Array[];
}): Promise<Uint8Array> {
  const signer = webCryptoSigner({
    privateKey: input.privateKey,
    certificateChain: [input.certificate, ...(input.carried ?? [])],
    hash: 'sha256',
  });
  return buildDetachedCms({ digest, hash: 'sha256', profile: 'cades-b', signer });
}

const trusting = (...anchors: Anchor[]): TrustPort =>
  trustedCertificates(anchors.map(({ certificate }) => ({ certificate })));

/** Counts every check of a certificate's signature made while `body` runs. */
async function countingChecks<T>(body: () => Promise<T>): Promise<{ result: T; checks: number }> {
  const verify = vi.spyOn(pkijs.Certificate.prototype, 'verify');
  try {
    const result = await body();
    return { result, checks: verify.mock.calls.length };
  } finally {
    verify.mockRestore();
  }
}

afterEach(() => {
  vi.restoreAllMocks();
});

describe('many paths to one anchor', () => {
  /**
   * `depth` layers of `width` certificate authorities each, one key per layer, below an
   * authority the anchor issued: every certificate of a layer verifies under every one of the
   * layer above, so `width ** depth` paths lead to the anchor.
   */
  async function layered(depth: number, width: number) {
    const anchor = await anchorNamed('Layered anchor');
    const topKeys = await keys();
    const top = await issue({
      subject: 'Layer 0',
      issuer: 'Layered anchor',
      publicKey: topKeys.publicKey,
      signingKey: anchor.keys.privateKey,
      authority: true,
    });
    const layers: Uint8Array[][] = [];
    let above = { name: 'Layer 0', keys: topKeys };
    for (let layer = 1; layer <= depth; layer++) {
      const pair = await keys();
      const certificates: Uint8Array[] = [];
      for (let i = 0; i < width; i++) {
        certificates.push(
          await issue({
            subject: `Layer ${layer}`,
            issuer: above.name,
            publicKey: pair.publicKey,
            signingKey: above.keys.privateKey,
            authority: true,
          }),
        );
      }
      layers.push(certificates);
      above = { name: `Layer ${layer}`, keys: pair };
    }
    const signerKeys = await keys();
    const signer = await issue({
      subject: 'Layered signer',
      issuer: above.name,
      publicKey: signerKeys.publicKey,
      signingKey: above.keys.privateKey,
    });
    const cms = await signatureBy({
      certificate: signer,
      privateKey: signerKeys.privateKey,
      carried: [top, ...layers.flat()],
    });
    return { anchor, top, layers, signer, cms };
  }

  test('PKI.js is handed one path: the first issuer of each layer, in the order offered', async () => {
    const depth = 6;
    const { anchor, top, layers, signer, cms } = await layered(depth, 4);
    const handed: number[] = [];
    const verify = pkijs.CertificateChainValidationEngine.prototype.verify;
    vi.spyOn(pkijs.CertificateChainValidationEngine.prototype, 'verify').mockImplementation(
      function (this: pkijs.CertificateChainValidationEngine, ...args) {
        handed.push(this.certs.length);
        return verify.apply(this, args);
      },
    );

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('trusted');
    // The signer, each layer, the authority the anchor issued, and the anchor.
    expect(verdict.path?.map((der) => Array.from(der))).toEqual(
      [signer, ...layers.map((layer) => layer[0]!).reverse(), top, anchor.certificate].map((der) =>
        Array.from(der),
      ),
    );
    // The path's certificates below the anchor, the signer last: nothing else.
    expect(handed).toEqual([depth + 2]);
  });

  test('sixteen million paths: the one that holds is found without listing them', async () => {
    const { anchor, cms } = await layered(12, 4);

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('trusted');
    expect(verdict.path).toHaveLength(15);
  }, 30000);
});

describe('signature checks', () => {
  /**
   * Two groups of `size` certificates that issue each other, one key per group, below no
   * anchor; `fillers` certificates with filler keys named as each group; and one more that names
   * the anchor as its issuer, so the anchor is reached by name and a path is searched.
   */
  async function mutual(size: number, fillers = 0) {
    const anchor = await anchorNamed('Mutual anchor');
    const x = await keys();
    const y = await keys();
    const signerKeys = await keys();
    const carried: Uint8Array[] = [];
    for (let i = 0; i < size; i++) {
      carried.push(
        await issue({
          subject: 'X',
          issuer: 'Y',
          publicKey: x.publicKey,
          signingKey: y.privateKey,
        }),
      );
    }
    for (let i = 0; i < size; i++) {
      carried.push(
        await issue({
          subject: 'Y',
          issuer: 'X',
          publicKey: y.publicKey,
          signingKey: x.privateKey,
        }),
      );
    }
    for (let i = 0; i < fillers; i++) carried.push(junk('X', 'Y'));
    for (let i = 1; i < fillers; i++) carried.push(junk('Y', 'X'));
    carried.push(junk('Y', 'Mutual anchor'));
    const signer = await issue({
      subject: 'Mutual signer',
      issuer: 'X',
      publicKey: signerKeys.publicKey,
      signingKey: x.privateKey,
    });
    const cms = await signatureBy({
      certificate: signer,
      privateKey: signerKeys.privateKey,
      carried,
    });
    return { anchor, cms };
  }

  test('certificates that share a key share their checks', async () => {
    const size = 40;
    const { anchor, cms } = await mutual(size);

    const { result: verdict, checks } = await countingChecks(() =>
      validateChain(cms, trusting(anchor)),
    );

    expect(verdict.status).toBe('untrusted');
    expect(verdict.problem).toBe('no-path');
    // Each certificate under each key that could have issued it: two keys and the filler one,
    // not each pair of certificates.
    expect(checks).toBeLessThanOrEqual(3 * (2 * size + 1));
  });

  test(`more than ${MAX_ISSUER_CANDIDATES} certificates named as one issuer: unknown, and why`, async () => {
    const { anchor, cms } = await mutual(MAX_ISSUER_CANDIDATES);

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('unknown');
    expect(verdict.reason).toBe(
      `more than ${MAX_ISSUER_CANDIDATES} certificates could have issued "X": too many to check`,
    );
  });

  test(`more than ${MAX_SIGNATURE_CHECKS} checks: unknown, and why`, async () => {
    // Every certificate of the two groups holds, and each has as many candidates as may be
    // offered, half of them fillers with a key of their own: each is one more check.
    const size = MAX_ISSUER_CANDIDATES / 2;
    const { anchor, cms } = await mutual(size, size);

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('unknown');
    expect(verdict.reason).toBe(
      `more than ${MAX_SIGNATURE_CHECKS} certificate signatures would have to be checked: too many to check`,
    );
  });

  test('who issued whom is found once, whatever anchors a path may end at', async () => {
    const root = await anchorNamed('Graph root');
    const intermediateKeys = await keys();
    const intermediate = await issue({
      subject: 'Graph intermediate',
      issuer: 'Graph root',
      publicKey: intermediateKeys.publicKey,
      signingKey: root.keys.privateKey,
      authority: true,
    });
    const other = await anchorNamed('Graph other');
    const signerKeys = await keys();
    const signer = await issue({
      subject: 'Graph signer',
      issuer: 'Graph intermediate',
      publicKey: signerKeys.publicKey,
      signingKey: intermediateKeys.privateKey,
    });
    const cms = await signatureBy({
      certificate: signer,
      privateKey: signerKeys.privateKey,
      // The filler names the other anchor, so it is reached too.
      carried: [intermediate, junk('Graph intermediate', 'Graph other')],
    });
    const built = vi.spyOn(IssuerGraph, 'of');

    const verdict = await validateChain(
      cms,
      trustedCertificates([
        { certificate: root.certificate },
        { certificate: intermediate },
        { certificate: other.certificate },
      ]),
    );

    expect(verdict.status).toBe('trusted');
    expect(built).toHaveBeenCalledTimes(1);
  });
});

describe('who may have issued a certificate', () => {
  /** A signature whose certificate `signer` describes, issued under `signingKey`. */
  async function signedUnder(
    signer: Omit<Parameters<typeof issue>[0], 'publicKey'>,
    carried: Uint8Array[] = [],
  ) {
    const pair = await keys();
    const certificate = await issue({ ...signer, publicKey: pair.publicKey });
    return signatureBy({ certificate, privateKey: pair.privateKey, carried });
  }

  test("a key identifier that isn't the issuer's own rules that issuer out, whatever its name", async () => {
    const anchor = await anchorNamed('Key anchor', 1);
    const cms = await signedUnder({
      subject: 'Signer',
      issuer: 'Key anchor',
      signingKey: anchor.keys.privateKey,
      issuerKeyId: 2,
    });

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('untrusted');
    expect(verdict.problem).toBe('no-path');
  });

  test('of two issuers with one name and one key, the one whose key identifier is named', async () => {
    const anchor = await anchorNamed('Two of a name root');
    const pair = await keys();
    const intermediate = (ownKeyId: number) =>
      issue({
        subject: 'Two of a name',
        issuer: 'Two of a name root',
        publicKey: pair.publicKey,
        signingKey: anchor.keys.privateKey,
        authority: true,
        ownKeyId,
      });
    const [first, second] = [await intermediate(5), await intermediate(6)];
    const cms = await signedUnder(
      { subject: 'Signer', issuer: 'Two of a name', signingKey: pair.privateKey, issuerKeyId: 6 },
      [first, second],
    );

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('trusted');
    expect(verdict.path![1]).toEqual(second);
  });

  test('a certificate that names its issuer by issuer and serial number alone has none', async () => {
    const anchor = await anchorNamed('Serial anchor');
    const cms = await signedUnder({
      subject: 'Signer',
      issuer: 'Serial anchor',
      signingKey: anchor.keys.privateKey,
      issuerAndSerial: anchor.certificate,
    });

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('untrusted');
    expect(verdict.problem).toBe('no-path');
  });

  test('a certificate that signed itself is where its search ends', async () => {
    // The signer's issuer signed itself; others of its name are offered, and one is trusted.
    const count = 20;
    const anchor = await anchorNamed('Self');
    const pair = await keys();
    const own = await issue({
      subject: 'Self',
      issuer: 'Self',
      publicKey: pair.publicKey,
      signingKey: pair.privateKey,
      authority: true,
    });
    const others = Array.from({ length: count }, () => junk('Self', 'Self'));
    const cms = await signedUnder(
      { subject: 'Signer', issuer: 'Self', signingKey: pair.privateKey },
      [own, ...others],
    );

    const { result: verdict, checks } = await countingChecks(() =>
      validateChain(cms, trusting(anchor)),
    );

    expect(verdict.status).toBe('untrusted');
    // The signer against each of its name, and the one that signed itself against itself:
    // nothing above it.
    expect(checks).toBeLessThan(2 * count);
  });
});

describe('what the file offers', () => {
  test(`more than ${MAX_OFFERED_CERTIFICATES} certificates: unknown, and the trust port isn't asked`, async () => {
    const anchor = await anchorNamed('Offered anchor');
    const signerKeys = await keys();
    const signer = await issue({
      subject: 'Offered signer',
      issuer: 'Offered anchor',
      publicKey: signerKeys.publicKey,
      signingKey: anchor.keys.privateKey,
    });
    const cms = await signatureBy({ certificate: signer, privateKey: signerKeys.privateKey });
    const offered = Array.from({ length: MAX_OFFERED_CERTIFICATES }, (_, i) =>
      certificateFromDer(junk(`Offered filler ${i}`, 'Nobody')),
    );
    const port = trusting(anchor);
    const asked = vi.spyOn(port as Required<TrustPort>, 'trustAnchors');

    const atTheLimit = await validateChainAmong(cms, port, { kind: 'now' }, offered);
    expect(atTheLimit.status).toBe('trusted');

    asked.mockClear();
    const past = await validateChainAmong(cms, port, { kind: 'now' }, [
      ...offered,
      certificateFromDer(junk('One more', 'Nobody')),
    ]);
    expect(past.status).toBe('unknown');
    expect(past.reason).toBe(
      `more than ${MAX_OFFERED_CERTIFICATES} certificates are offered for its path: too many to check`,
    );
    expect(asked).not.toHaveBeenCalled();

    // A trust source can supply a missing intermediate, subject to the same limit.
    const extra = junk('Another issuer', 'Nobody');
    const withCandidate: TrustPort = {
      ...port,
      trustAnchors: async (request) => ({
        ...(await port.trustAnchors!(request)),
        candidates: [extra],
      }),
    };
    const combined = await validateChainAmong(cms, withCandidate, { kind: 'now' }, offered);
    expect(combined.status).toBe('unknown');
    expect(combined.reason).toBe(past.reason);
  });

  test('a chain of names as long as the limit is followed by an index, not by comparing every pair', async () => {
    const count = MAX_OFFERED_CERTIFICATES;
    const anchor = await anchorNamed('Named anchor');
    // Listed from the top down, so a scan finds one more certificate per pass over all of them.
    const offered = Array.from({ length: count }, (_, i) =>
      certificateFromDer(
        junk(`Named ${count - i}`, count - i === count ? 'Named anchor' : `Named ${count - i + 1}`),
      ),
    );
    const signerKeys = await keys();
    const signer = await issue({
      subject: 'Named signer',
      issuer: 'Named 1',
      publicKey: signerKeys.publicKey,
      signingKey: signerKeys.privateKey,
    });
    const cms = await signatureBy({ certificate: signer, privateKey: signerKeys.privateKey });
    const compared = vi.spyOn(pkijs.RelativeDistinguishedNames.prototype, 'isEqual');

    const verdict = await validateChainAmong(cms, trusting(anchor), { kind: 'now' }, offered);

    expect(verdict.status).toBe('untrusted');
    expect(verdict.problem).toBe('no-path');
    expect(compared.mock.calls.length).toBeLessThan(count);
  });

  test.each(['NFC', 'NFD'] as const)(
    'an issuer name in %s matches its other Unicode form',
    async (form) => {
      const name = 'Café';
      const anchor = await anchorNamed(name.normalize(form));
      const signerKeys = await keys();
      const signer = await issue({
        subject: 'A signer',
        issuer: name.normalize(form === 'NFC' ? 'NFD' : 'NFC'),
        publicKey: signerKeys.publicKey,
        signingKey: anchor.keys.privateKey,
      });
      const cms = await signatureBy({ certificate: signer, privateKey: signerKeys.privateKey });
      const verdict = await validateChain(cms, trusting(anchor));
      expect(verdict.status).toBe('trusted');
      expect(verdict.path).toEqual([signer, anchor.certificate]);
      expect(verdict.withoutIssuer).toBeUndefined();
    },
  );

  test('names are the same after string preparation: case and runs of spaces', async () => {
    const anchor = await anchorNamed('Prepared  Anchor');
    const signerKeys = await keys();
    const signer = await issue({
      subject: 'Prepared signer',
      issuer: ' prepared anchor ',
      publicKey: signerKeys.publicKey,
      signingKey: anchor.keys.privateKey,
    });
    const cms = await signatureBy({ certificate: signer, privateKey: signerKeys.privateKey });

    const verdict = await validateChain(cms, trusting(anchor));

    expect(verdict.status).toBe('trusted');
  });
});

describe('one validation of a document', () => {
  let engine: Engine;
  beforeAll(() => {
    engine = createLocalEngine();
  });
  afterAll(async () => {
    await engine.destroy();
  });

  function withFields(count: number): Uint8Array {
    const fields = Array.from({ length: count }, (_, i) => `${4 + i} 0 R`).join(' ');
    const objects = [
      `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [${fields}] /SigFlags 3 >> >>`,
      '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [${fields}] >>`,
      ...Array.from(
        { length: count },
        (_, i) =>
          `<< /Type /Annot /Subtype /Widget /FT /Sig /T (Signature${i + 1}) /Rect [0 0 0 0] /F 132 /P 3 0 R >>`,
      ),
    ];
    let text = '%PDF-1.7\n';
    const offsets: number[] = [];
    objects.forEach((body, i) => {
      offsets.push(text.length);
      text += `${i + 1} 0 obj\n${body}\nendobj\n`;
    });
    const xref = text.length;
    text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
    for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
    text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
    return new TextEncoder().encode(text);
  }

  test('each check is made once for every signature of the document', async () => {
    const anchor = await anchorNamed('Document anchor');
    const intermediateKeys = await keys();
    const intermediate = await issue({
      subject: 'Document intermediate',
      issuer: 'Document anchor',
      publicKey: intermediateKeys.publicKey,
      signingKey: anchor.keys.privateKey,
      authority: true,
    });
    const signerKeys = await keys();
    const signer = await issue({
      subject: 'Document signer',
      issuer: 'Document intermediate',
      publicKey: signerKeys.publicKey,
      signingKey: intermediateKeys.privateKey,
    });
    async function signedTimes(count: number): Promise<Uint8Array> {
      let bytes = withFields(count);
      for (let i = 0; i < count; i++) {
        const doc = await engine.open({ kind: 'bytes', bytes });
        await sign(doc, {
          field: { kind: 'fqn', name: `Signature${i + 1}` },
          key: webCryptoSigner({
            privateKey: signerKeys.privateKey,
            certificateChain: [signer, intermediate],
            hash: 'sha256',
          }),
          contentsSizeBytes: 16384,
        });
        bytes = await doc.download();
        await doc.close();
      }
      return bytes;
    }
    async function checksOf(bytes: Uint8Array) {
      const doc = await engine.open({ kind: 'bytes', bytes });
      try {
        return await countingChecks(() => validateSignatures(doc, { trust: trusting(anchor) }));
      } finally {
        await doc.close();
      }
    }

    const once = await checksOf(await signedTimes(1));
    const thrice = await checksOf(await signedTimes(3));

    expect(once.result.map((verdict) => verdict.trust)).toEqual(['trusted']);
    expect(thrice.result.map((verdict) => verdict.trust)).toEqual([
      'trusted',
      'trusted',
      'trusted',
    ]);
    expect(thrice.checks).toBe(once.checks);
  });
});
