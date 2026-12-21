/**
 * Authorities that issue one another: a root, the authorities under it, and signers under any of
 * them, each certificate naming the policies a case needs.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';
import { generateSigningKeyPair, webCryptoSigner, type TestSigner } from '@embedpdf/core-signature';

export interface TestAuthority {
  certificate: Uint8Array;
  privateKey: CryptoKey;
  /** The certificates from this one up to its root, this one first. */
  chain: Uint8Array[];
}

const DAY = 24 * 3600 * 1000;
let serial = 1;

/**
 * An authority: under `issuer`, or a root that signed itself. `keys` gives it a key another
 * certificate holds too.
 */
export async function testAuthority(
  commonName: string,
  options: {
    issuer?: TestAuthority;
    policies?: readonly string[];
    keys?: CryptoKeyPair;
  } = {},
): Promise<TestAuthority> {
  const keys = options.keys ?? (await generateSigningKeyPair('ECDSA', 'sha256', true));
  const certificate = await issued({
    commonName,
    authority: true,
    publicKey: keys.publicKey,
    signingKey: options.issuer?.privateKey ?? keys.privateKey,
    issuer: options.issuer?.certificate ?? null,
    policies: options.policies ?? [],
  });
  return {
    certificate,
    privateKey: keys.privateKey,
    chain: [certificate, ...(options.issuer?.chain ?? [])],
  };
}

/**
 * A signer under `issuer`. Its signature carries the certificates `carries` says, its own first:
 * by default its own alone, so a path has to be found without the file's help; `'chain'` for its
 * issuer's chain; or the certificates given. `issuerName` writes the issuer's name in the
 * signer's certificate otherwise than the issuer's own certificate does.
 */
export async function testSignerUnder(
  issuer: TestAuthority,
  options: {
    commonName?: string;
    policies?: readonly string[];
    carries?: 'own' | 'chain' | readonly Uint8Array[];
    issuerName?: string;
  } = {},
): Promise<TestSigner> {
  const keys = await generateSigningKeyPair('ECDSA', 'sha256', true);
  const certificate = await issued({
    commonName: options.commonName ?? 'A signer',
    authority: false,
    publicKey: keys.publicKey,
    signingKey: issuer.privateKey,
    issuer: issuer.certificate,
    issuerName: options.issuerName,
    policies: options.policies ?? [],
  });
  const carried =
    options.carries === 'chain'
      ? issuer.chain
      : options.carries === 'own' || options.carries === undefined
        ? []
        : options.carries;
  const chain = [certificate, ...carried];
  return {
    ...webCryptoSigner({ privateKey: keys.privateKey, certificateChain: chain }),
    certificate,
    privateKey: keys.privateKey,
  };
}

/**
 * A certificate a port reads by its names and key, whose signature no key checks: a path never
 * passes it. `keySeed` makes its key.
 */
export function uncheckedCertificate(input: {
  commonName: string;
  issuerName: string;
  keySeed: number;
}): Uint8Array {
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: serial++ });
  certificate.subject = nameOf(input.commonName);
  certificate.issuer = nameOf(input.issuerName);
  certificate.notBefore.value = new Date(Date.now() - DAY);
  certificate.notAfter.value = new Date(Date.now() + 365 * DAY);
  const ecdsaWithSha256 = '1.2.840.10045.4.3.2';
  certificate.signature.algorithmId = ecdsaWithSha256;
  certificate.signatureAlgorithm.algorithmId = ecdsaWithSha256;
  const point = new Uint8Array(65);
  point[0] = 4;
  new DataView(point.buffer).setUint32(1, input.keySeed);
  certificate.subjectPublicKeyInfo.algorithm.algorithmId = '1.2.840.10045.2.1';
  certificate.subjectPublicKeyInfo.algorithm.algorithmParams = new asn1js.ObjectIdentifier({
    value: '1.2.840.10045.3.1.7',
  });
  certificate.subjectPublicKeyInfo.subjectPublicKey = new asn1js.BitString({
    valueHex: point.buffer,
  });
  certificate.signatureValue = new asn1js.BitString({
    valueHex: new Uint8Array(70).fill(1).buffer,
  });
  return new Uint8Array(certificate.toSchema(true).toBER(false));
}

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

async function issued(input: {
  commonName: string;
  authority: boolean;
  publicKey: CryptoKey;
  signingKey: CryptoKey;
  issuer: Uint8Array | null;
  /** The issuer's name as this certificate writes it, when not as the issuer's own does. */
  issuerName?: string;
  policies: readonly string[];
}): Promise<Uint8Array> {
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: serial++ });
  certificate.subject = nameOf(input.commonName);
  certificate.issuer =
    input.issuerName !== undefined
      ? nameOf(input.issuerName)
      : input.issuer
        ? pkijs.Certificate.fromBER(input.issuer.slice().buffer).subject
        : certificate.subject;
  certificate.notBefore.value = new Date(Date.now() - DAY);
  certificate.notAfter.value = new Date(Date.now() + 365 * DAY);
  const constraints = new pkijs.BasicConstraints({ cA: input.authority });
  certificate.extensions = [
    new pkijs.Extension({
      extnID: '2.5.29.19',
      critical: true,
      extnValue: constraints.toSchema().toBER(false),
      parsedValue: constraints,
    }),
    keyUsage(input.authority ? [0, 5, 6] : [0, 1]),
  ];
  if (input.policies.length > 0) {
    const policies = new pkijs.CertificatePolicies({
      certificatePolicies: input.policies.map(
        (policyIdentifier) => new pkijs.PolicyInformation({ policyIdentifier }),
      ),
    });
    certificate.extensions.push(
      new pkijs.Extension({
        extnID: '2.5.29.32',
        critical: false,
        extnValue: policies.toSchema().toBER(false),
        parsedValue: policies,
      }),
    );
  }
  await certificate.subjectPublicKeyInfo.importKey(input.publicKey);
  await certificate.sign(input.signingKey, 'SHA-256');
  return new Uint8Array(certificate.toSchema(true).toBER(false));
}

/** A key usage extension with the named bits, counted from the first. */
function keyUsage(bits: number[]): pkijs.Extension {
  let byte = 0;
  for (const bit of bits) byte |= 0x80 >> bit;
  return new pkijs.Extension({
    extnID: '2.5.29.15',
    critical: true,
    extnValue: new asn1js.BitString({
      valueHex: new Uint8Array([byte]).buffer,
      unusedBits: 7 - Math.max(...bits),
    }).toBER(false),
  });
}
