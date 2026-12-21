/**
 * What a list's port needs to know about a certificate to pick the few anchors that could end a
 * path: its name and its issuer's, as keys, its key identifiers, and its key.
 */
import { certificateSubject } from '@embedpdf/core-signature';
import * as pkijs from 'pkijs';

import { toArrayBuffer, toHex } from './bytes';

const SUBJECT_KEY_IDENTIFIER = '2.5.29.14';
const AUTHORITY_KEY_IDENTIFIER = '2.5.29.35';
const COUNTRY = '2.5.4.6';

export interface CertificateFacts {
  /** The subject's name, as a key two encodings of the same name share. */
  subject: string;
  issuer: string;
  /** The countries in the subject's and in the issuer's name (two letters, upper case). */
  subjectCountry: string | null;
  issuerCountry: string | null;
  /** The subject key identifier (hex): the extension's, or the SHA-1 of the key when it has none. */
  keyIdentifier: string;
  /** The authority key identifier (hex), or null when it has none. */
  authorityKeyIdentifier: string | null;
  /** The subject public key info (hex), the key a certificate holds. */
  publicKey: string;
}

/** The facts of a DER certificate. Rejects for one that can't be read. */
export async function certificateFactsOf(der: Uint8Array): Promise<CertificateFacts> {
  const certificate = pkijs.Certificate.fromBER(toArrayBuffer(der));
  const extension = (oid: string) =>
    certificate.extensions?.find((candidate) => candidate.extnID === oid) ?? null;
  const subjectKey = extension(SUBJECT_KEY_IDENTIFIER)?.parsedValue as
    | { valueBlock?: { valueHexView?: Uint8Array } }
    | undefined;
  const authorityKey = extension(AUTHORITY_KEY_IDENTIFIER)?.parsedValue as
    | pkijs.AuthorityKeyIdentifier
    | undefined;
  const keyBits = certificate.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView;
  const keyIdentifier = subjectKey?.valueBlock?.valueHexView
    ? toHex(subjectKey.valueBlock.valueHexView)
    : toHex(new Uint8Array(await crypto.subtle.digest('SHA-1', toArrayBuffer(keyBits))));
  return {
    subject: nameKey(certificate.subject),
    issuer: nameKey(certificate.issuer),
    subjectCountry: countryOf(certificate.subject),
    issuerCountry: countryOf(certificate.issuer),
    keyIdentifier,
    authorityKeyIdentifier: authorityKey?.keyIdentifier
      ? toHex(authorityKey.keyIdentifier.valueBlock.valueHexView)
      : null,
    publicKey: toHex(new Uint8Array(certificate.subjectPublicKeyInfo.toSchema().toBER(false))),
  };
}

/** When a DER certificate is valid (ISO 8601). Throws for one that can't be read. */
export function certificateValidity(der: Uint8Array): { notBefore: string; notAfter: string } {
  const certificate = pkijs.Certificate.fromBER(toArrayBuffer(der));
  return {
    notBefore: certificate.notBefore.value.toISOString(),
    notAfter: certificate.notAfter.value.toISOString(),
  };
}

/** Why a certificate valid from `notBefore` to `notAfter` isn't valid now, in words, or null. */
export function validityProblem(validity: { notBefore: string; notAfter: string }): string | null {
  const now = Date.now();
  if (now < Date.parse(validity.notBefore)) return `is valid only from ${validity.notBefore}`;
  if (now > Date.parse(validity.notAfter)) return `expired at ${validity.notAfter}`;
  return null;
}

/** The one name a certificate's holder goes by: its common name, or its organization. */
export function certificateName(der: Uint8Array): string {
  try {
    const subject = certificateSubject(der);
    return subject.commonName ?? subject.organization ?? 'a certificate without a name';
  } catch {
    return 'a certificate that cannot be read';
  }
}

/**
 * A name as a key: each attribute's type and value, with the value's case and runs of white
 * space folded, as RFC 5280 compares names. Two encodings of one name give one key.
 */
function nameKey(name: pkijs.RelativeDistinguishedNames): string {
  return name.typesAndValues
    .map((entry) => {
      const raw = (entry.value as { valueBlock?: { value?: unknown } }).valueBlock?.value;
      const text = typeof raw === 'string' ? raw : toHex(new Uint8Array(entry.value.toBER(false)));
      return `${entry.type}=${text.trim().replace(/\s+/g, ' ').toLowerCase()}`;
    })
    .join(',');
}

function countryOf(name: pkijs.RelativeDistinguishedNames): string | null {
  const entry = name.typesAndValues.find((candidate) => candidate.type === COUNTRY);
  const raw = (entry?.value as { valueBlock?: { value?: unknown } } | undefined)?.valueBlock?.value;
  return typeof raw === 'string' && /^[A-Za-z]{2}$/.test(raw.trim())
    ? raw.trim().toUpperCase()
    : null;
}
