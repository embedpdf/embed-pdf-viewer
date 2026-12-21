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

/** An authority: under `issuer`, or a root that signed itself. */
export async function testAuthority(
  commonName: string,
  options: { issuer?: TestAuthority; policies?: readonly string[] } = {},
): Promise<TestAuthority> {
  const keys = await generateSigningKeyPair('ECDSA', 'sha256', true);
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
 * by default its own alone, so a path has to be found without the file's help.
 */
export async function testSignerUnder(
  issuer: TestAuthority,
  options: { commonName?: string; policies?: readonly string[]; carries?: 'own' | 'chain' } = {},
): Promise<TestSigner> {
  const keys = await generateSigningKeyPair('ECDSA', 'sha256', true);
  const certificate = await issued({
    commonName: options.commonName ?? 'A signer',
    authority: false,
    publicKey: keys.publicKey,
    signingKey: issuer.privateKey,
    issuer: issuer.certificate,
    policies: options.policies ?? [],
  });
  const chain = options.carries === 'chain' ? [certificate, ...issuer.chain] : [certificate];
  return {
    ...webCryptoSigner({ privateKey: keys.privateKey, certificateChain: chain }),
    certificate,
    privateKey: keys.privateKey,
  };
}

async function issued(input: {
  commonName: string;
  authority: boolean;
  publicKey: CryptoKey;
  signingKey: CryptoKey;
  issuer: Uint8Array | null;
  policies: readonly string[];
}): Promise<Uint8Array> {
  const certificate = new pkijs.Certificate();
  certificate.version = 2;
  certificate.serialNumber = new asn1js.Integer({ value: serial++ });
  certificate.subject.typesAndValues.push(
    new pkijs.AttributeTypeAndValue({
      type: '2.5.4.3',
      value: new asn1js.Utf8String({ value: input.commonName }),
    }),
  );
  certificate.issuer = input.issuer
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
