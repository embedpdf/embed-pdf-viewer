import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import { ensureEngine, randomPositiveInteger, toArrayBuffer } from '../../src/cms/engine';
import { OID } from '../../src/cms/oids';
import { x509Time } from '../../src/cms/time';
import {
  revocationExtensionsOf,
  type TestCertificateAddresses,
} from '../../src/signers/test-authority';
import { generateSigningKeyPair, webCryptoSigner, type RawSigner } from '../../src/index';

/** A key pair and its certificate, for building the small hierarchies a trust test needs. */
export interface TestIdentity {
  /** DER of the identity's certificate. */
  certificate: Uint8Array;
  keys: CryptoKeyPair;
  /** Signs with the identity's key; its chain is its certificate, then its issuers'. */
  signer: RawSigner;
}

const DAY = 24 * 3600 * 1000;

/** A key a test identity signs with. */
export type TestKey =
  | { name: 'RSA'; bits: 2048 | 4096 }
  | { name: 'ECDSA'; curve: 'P-256' | 'P-384' };

/** A private extension under the enterprise number RFC 5612 sets aside for examples. */
const FILLER_EXTENSION = '1.3.6.1.4.1.32473.1';

async function keysFor(key: TestKey = { name: 'RSA', bits: 2048 }): Promise<CryptoKeyPair> {
  if (key.name === 'RSA' && key.bits === 2048) {
    return generateSigningKeyPair('RSA-PKCS1-v1_5', 'sha256', true);
  }
  return (await globalThis.crypto.subtle.generateKey(
    key.name === 'ECDSA'
      ? { name: 'ECDSA', namedCurve: key.curve }
      : {
          name: 'RSASSA-PKCS1-v1_5',
          modulusLength: key.bits,
          publicExponent: new Uint8Array([1, 0, 1]),
          hash: 'SHA-256',
        },
    true,
    ['sign', 'verify'],
  )) as CryptoKeyPair;
}

/** One attribute of a certificate's subject: its OID, its text, and how the text is encoded. */
export interface SubjectPart {
  type: string;
  value: string;
  /** Default UTF-8, as a common name is written. */
  encoding?: 'utf8' | 'printable' | 'ia5';
}

function subjectValue(
  part: SubjectPart,
): asn1js.PrintableString | asn1js.IA5String | asn1js.Utf8String {
  if (part.encoding === 'printable') return new asn1js.PrintableString({ value: part.value });
  if (part.encoding === 'ia5') return new asn1js.IA5String({ value: part.value });
  return new asn1js.Utf8String({ value: part.value });
}

/** A key usage bit, by its name in RFC 5280 §4.2.1.3. */
export type KeyUsageName =
  | 'digitalSignature'
  | 'nonRepudiation'
  | 'keyEncipherment'
  | 'dataEncipherment'
  | 'keyAgreement'
  | 'keyCertSign'
  | 'cRLSign';

const KEY_USAGE_BIT: Record<KeyUsageName, number> = {
  digitalSignature: 0x80,
  nonRepudiation: 0x40,
  keyEncipherment: 0x20,
  dataEncipherment: 0x10,
  keyAgreement: 0x08,
  keyCertSign: 0x04,
  cRLSign: 0x02,
};

/** A key usage with the bits named, without the unused bits after the last of them (DER). */
function keyUsageOf(names: readonly KeyUsageName[]): asn1js.BitString {
  const byte = names.reduce((bits, name) => bits | KEY_USAGE_BIT[name], 0);
  let unusedBits = 0;
  while (unusedBits < 7 && (byte & (1 << unusedBits)) === 0) unusedBits++;
  return new asn1js.BitString({ valueHex: new Uint8Array([byte]).buffer, unusedBits });
}

/**
 * Make a certificate: self-signed, or issued by `issuer`. `ca` makes it a certificate authority
 * (key usage `digitalSignature | keyCertSign`); otherwise its key usage is `digitalSignature`
 * alone, and `ca: null` leaves its basic constraints out. `usage` names other key usage bits, or
 * none at all. `purposes` adds an extended key usage, critical unless `purposesCritical` is
 * false. `version: 1` makes a certificate with no extensions at all, as X.509 version 1 has none.
 */
export async function createIdentity(input: {
  /** The subject's common name. Leave it out for a subject without one. */
  commonName?: string;
  /** The subject's other parts, after the common name, in this order. */
  subject?: readonly SubjectPart[];
  issuer?: TestIdentity;
  /** Whether it is a certificate authority; null for a certificate without basic constraints. */
  ca?: boolean | null;
  /** The key usage bits; null for a certificate without a key usage. By default as `ca` says. */
  usage?: readonly KeyUsageName[] | null;
  purposes?: string[];
  purposesCritical?: boolean;
  /** Where to ask for the issuer and its revocation answers. */
  addresses?: TestCertificateAddresses;
  notBefore?: Date;
  notAfter?: Date;
  /** The identity's key. Default RSA 2048. */
  key?: TestKey;
  /** A key pair to use instead of a new one: another certificate for the same key. */
  keys?: CryptoKeyPair;
  /**
   * Bytes of filler in a private extension, which readers ignore: the room a real certificate's
   * policies and statements take.
   */
  padding?: number;
  /** The policies (OIDs) the certificate is issued under. None by default. */
  policies?: string[];
  /** The X.509 version. Default 3. */
  version?: 1 | 3;
}): Promise<TestIdentity> {
  ensureEngine();
  const keys = input.keys ?? (await keysFor(input.key));
  const cert = new pkijs.Certificate();
  cert.version = (input.version ?? 3) - 1;
  cert.serialNumber = new asn1js.Integer({ valueHex: toArrayBuffer(randomPositiveInteger()) });
  const parts: SubjectPart[] = [
    ...(input.commonName === undefined ? [] : [{ type: OID.commonName, value: input.commonName }]),
    ...(input.subject ?? []),
  ];
  for (const part of parts) {
    cert.subject.typesAndValues.push(
      new pkijs.AttributeTypeAndValue({ type: part.type, value: subjectValue(part) }),
    );
  }
  cert.issuer = input.issuer
    ? pkijs.Certificate.fromBER(toArrayBuffer(input.issuer.certificate)).subject
    : cert.subject;
  cert.notBefore = x509Time(input.notBefore ?? new Date(Date.now() - DAY));
  cert.notAfter = x509Time(input.notAfter ?? new Date(Date.now() + 365 * DAY));

  const basicConstraints = new pkijs.BasicConstraints({ cA: input.ca === true });
  const usage =
    input.usage === undefined
      ? input.ca
        ? (['digitalSignature', 'keyCertSign'] as const)
        : (['digitalSignature'] as const)
      : input.usage;
  cert.extensions = [
    ...(input.ca === null
      ? []
      : [
          new pkijs.Extension({
            extnID: OID.basicConstraints,
            critical: true,
            extnValue: basicConstraints.toSchema().toBER(false),
            parsedValue: basicConstraints,
          }),
        ]),
  ];
  if (usage !== null) {
    cert.extensions.push(
      new pkijs.Extension({
        extnID: OID.keyUsage,
        critical: true,
        extnValue: keyUsageOf(usage).toBER(false),
      }),
    );
  }
  if (input.padding) {
    cert.extensions.push(
      new pkijs.Extension({
        extnID: FILLER_EXTENSION,
        critical: false,
        extnValue: new asn1js.OctetString({
          valueHex: new Uint8Array(input.padding).buffer,
        }).toBER(false),
      }),
    );
  }
  if (input.policies) {
    const policies = new pkijs.CertificatePolicies({
      certificatePolicies: input.policies.map(
        (policyIdentifier) => new pkijs.PolicyInformation({ policyIdentifier }),
      ),
    });
    cert.extensions.push(
      new pkijs.Extension({
        extnID: OID.certificatePolicies,
        critical: false,
        extnValue: policies.toSchema().toBER(false),
        parsedValue: policies,
      }),
    );
  }
  if (input.purposes) {
    const extendedKeyUsage = new pkijs.ExtKeyUsage({ keyPurposes: input.purposes });
    cert.extensions.push(
      new pkijs.Extension({
        extnID: OID.extendedKeyUsage,
        critical: input.purposesCritical !== false,
        extnValue: extendedKeyUsage.toSchema().toBER(false),
        parsedValue: extendedKeyUsage,
      }),
    );
  }
  cert.extensions.push(...revocationExtensionsOf(input.addresses));
  if (input.version === 1) delete cert.extensions;
  await cert.subjectPublicKeyInfo.importKey(keys.publicKey);
  await cert.sign(input.issuer?.keys.privateKey ?? keys.privateKey, 'SHA-256');
  const certificate = new Uint8Array(cert.toSchema(true).toBER(false));
  return {
    certificate,
    keys,
    signer: webCryptoSigner({
      privateKey: keys.privateKey,
      certificateChain: [certificate, ...(input.issuer?.signer.certificateChain ?? [])],
      hash: 'sha256',
    }),
  };
}

/**
 * `identity`'s certificate issued again by `issuer`: the same subject, key, validity and
 * extensions, under another issuer and serial number. With a root as `identity` this is a
 * cross-signed root; with a root of the same name as `issuer`, it rolls that root over to a new key.
 */
export async function reissued(identity: TestIdentity, issuer: TestIdentity): Promise<Uint8Array> {
  ensureEngine();
  const original = pkijs.Certificate.fromBER(toArrayBuffer(identity.certificate));
  const cert = new pkijs.Certificate();
  cert.version = 2;
  cert.serialNumber = new asn1js.Integer({ valueHex: toArrayBuffer(randomPositiveInteger()) });
  cert.subject = original.subject;
  cert.issuer = pkijs.Certificate.fromBER(toArrayBuffer(issuer.certificate)).subject;
  cert.notBefore = original.notBefore;
  cert.notAfter = original.notAfter;
  cert.extensions = original.extensions;
  cert.subjectPublicKeyInfo = original.subjectPublicKeyInfo;
  await cert.sign(issuer.keys.privateKey, 'SHA-256');
  return new Uint8Array(cert.toSchema(true).toBER(false));
}

/** A certificate authority: self-signed, or issued by another one. */
export function createAuthorityRoot(
  commonName: string,
  issuer?: TestIdentity,
  validity: { notBefore?: Date; notAfter?: Date } = {},
) {
  return createIdentity({ commonName, issuer, ca: true, ...validity });
}

/** A timestamp authority's certificate: timestamping is its only purpose, marked critical. */
export function createTimestampAuthorityIdentity(
  commonName: string,
  issuer?: TestIdentity,
  validity: { notBefore?: Date; notAfter?: Date } = {},
) {
  return createIdentity({ commonName, issuer, purposes: [OID.timeStamping], ...validity });
}
