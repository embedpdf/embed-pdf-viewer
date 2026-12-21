import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import { ensureEngine, randomPositiveInteger, toArrayBuffer } from '../cms/engine';
import { OID, WEBCRYPTO_HASH } from '../cms/oids';
import { x509Time } from '../cms/time';

/**
 * A self-signed certificate over a WebCrypto key pair: the shape a personal
 * signer, a test signer, and a demo all need. It is its own trust anchor and
 * nothing else's — Acrobat shows a signature made with it as "validity
 * unknown" until the reader trusts the certificate explicitly.
 */
export async function selfSignedCertificate(input: {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  commonName: string;
  hash: 'sha256' | 'sha384' | 'sha512';
  /** Validity in days; default one year. */
  validityDays?: number;
}): Promise<Uint8Array> {
  return buildSelfSignedCertificate(input, 'signing');
}

/**
 * A self-signed certificate for a timestamp authority. Timestamping is its only purpose, in a
 * critical extended key usage (RFC 3161 §2.3), and its key usage is `digitalSignature` alone:
 * what a validator such as OpenSSL requires before it accepts a token signed with it.
 */
export async function timestampAuthorityCertificate(input: {
  publicKey: CryptoKey;
  privateKey: CryptoKey;
  commonName: string;
  /** The country in the certificate's name (two letters), when it names one. */
  country?: string;
  hash: 'sha256' | 'sha384' | 'sha512';
  /** Validity in days; default one year. */
  validityDays?: number;
}): Promise<Uint8Array> {
  return buildSelfSignedCertificate(input, 'timestamping');
}

async function buildSelfSignedCertificate(
  input: {
    publicKey: CryptoKey;
    privateKey: CryptoKey;
    commonName: string;
    country?: string;
    hash: 'sha256' | 'sha384' | 'sha512';
    validityDays?: number;
  },
  purpose: 'signing' | 'timestamping',
): Promise<Uint8Array> {
  ensureEngine();
  const cert = new pkijs.Certificate();
  cert.version = 2;
  cert.serialNumber = new asn1js.Integer({ valueHex: toArrayBuffer(randomPositiveInteger()) });
  const name = [
    ...(input.country
      ? [
          new pkijs.AttributeTypeAndValue({
            type: OID.countryName,
            value: new asn1js.PrintableString({ value: input.country }),
          }),
        ]
      : []),
    new pkijs.AttributeTypeAndValue({
      type: OID.commonName,
      value: new asn1js.Utf8String({ value: input.commonName }),
    }),
  ];
  cert.issuer.typesAndValues.push(...name);
  cert.subject.typesAndValues.push(...name);
  const now = Date.now();
  cert.notBefore = x509Time(new Date(now - 24 * 3600 * 1000));
  cert.notAfter = x509Time(new Date(now + (input.validityDays ?? 365) * 24 * 3600 * 1000));
  const timestamping = purpose === 'timestamping';
  const basicConstraints = new pkijs.BasicConstraints({ cA: !timestamping });
  // A signer: digitalSignature (bit 0) | keyCertSign (bit 5). An authority: digitalSignature alone.
  const keyUsage = timestamping
    ? new asn1js.BitString({ valueHex: new Uint8Array([0x80]).buffer, unusedBits: 7 })
    : new asn1js.BitString({ valueHex: new Uint8Array([0x84]).buffer, unusedBits: 2 });
  cert.extensions = [
    new pkijs.Extension({
      extnID: OID.basicConstraints,
      critical: true,
      extnValue: basicConstraints.toSchema().toBER(false),
      parsedValue: basicConstraints,
    }),
    new pkijs.Extension({ extnID: OID.keyUsage, critical: true, extnValue: keyUsage.toBER(false) }),
  ];
  if (timestamping) {
    const extendedKeyUsage = new pkijs.ExtKeyUsage({ keyPurposes: [OID.timeStamping] });
    cert.extensions.push(
      new pkijs.Extension({
        extnID: OID.extendedKeyUsage,
        critical: true,
        extnValue: extendedKeyUsage.toSchema().toBER(false),
        parsedValue: extendedKeyUsage,
      }),
    );
  }
  await cert.subjectPublicKeyInfo.importKey(input.publicKey);
  await cert.sign(input.privateKey, WEBCRYPTO_HASH[input.hash]);
  return new Uint8Array(cert.toSchema(true).toBER(false));
}

/**
 * The parts of a certificate's subject: the name of its holder (RFC 5280 §4.1.2.6). A part is
 * `null` when the subject has none, and the first one when the subject gives it more than once.
 */
export interface CertificateSubject {
  readonly commonName: string | null;
  readonly organization: string | null;
  readonly organizationalUnit: string | null;
  /** The two-letter country code. */
  readonly country: string | null;
  readonly locality: string | null;
  /**
   * The subject's own `emailAddress` attribute. An address the certificate carries only as an
   * alternative name is not read.
   */
  readonly email: string | null;
  /**
   * The subject's `serialNumber` attribute, which tells apart two holders of one name: a
   * company's registration number, for example. It is not the certificate's serial number.
   */
  readonly serialNumber: string | null;
}

/** The parts of a DER certificate's subject, by name. Throws when `der` is not a certificate. */
export function certificateSubject(der: Uint8Array): CertificateSubject {
  ensureEngine();
  const { typesAndValues } = pkijs.Certificate.fromBER(toArrayBuffer(der)).subject;
  const part = (type: string): string | null => {
    const attribute = typesAndValues.find((entry) => entry.type === type);
    const value = attribute?.value as { valueBlock?: { value?: unknown } } | undefined;
    const text = value?.valueBlock?.value;
    return typeof text === 'string' && text.length > 0 ? text : null;
  };
  return {
    commonName: part(OID.commonName),
    organization: part(OID.organizationName),
    organizationalUnit: part(OID.organizationalUnitName),
    country: part(OID.countryName),
    locality: part(OID.localityName),
    email: part(OID.emailAddress),
    serialNumber: part(OID.nameSerialNumber),
  };
}

/** The subject common name of a DER certificate, or null when it has none. */
export function certificateCommonName(der: Uint8Array): string | null {
  return certificateSubject(der).commonName;
}

/**
 * The one name a DER certificate's holder goes by: the subject's common name, or its
 * organization when it has no common name. Null when it has neither.
 */
export function holderNameOf(der: Uint8Array): string | null {
  const subject = certificateSubject(der);
  return subject.commonName ?? subject.organization;
}
