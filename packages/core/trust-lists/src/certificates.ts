/**
 * What a list's port needs to know about a certificate to pick the few anchors that could end a
 * path: its name and its issuer's, as keys, its key identifiers, and its key.
 */
import { certificateSubject } from '@embedpdf/core-signature';
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import { toArrayBuffer, toHex } from './bytes';
import {
  derBytes,
  derChildrenOf,
  derContents,
  derElementAt,
  derFilled,
  type DerElement,
} from './der';

const COUNTRY = '2.5.4.6';
const COMMON_NAME = '2.5.4.3';
const ORGANIZATION = '2.5.4.10';

/** The DER of the object identifiers of the key identifier extensions. */
const SUBJECT_KEY_IDENTIFIER = [0x06, 0x03, 0x55, 0x1d, 0x0e];
const AUTHORITY_KEY_IDENTIFIER = [0x06, 0x03, 0x55, 0x1d, 0x23];

const SEQUENCE = 0x30;
const SET = 0x31;
const INTEGER = 0x02;
const BIT_STRING = 0x03;
const OCTET_STRING = 0x04;
const OBJECT_IDENTIFIER = 0x06;
const VERSION = 0xa0;
const EXTENSIONS = 0xa3;
const KEY_IDENTIFIER = 0x80;

export interface CertificateFacts {
  /** The subject's name, as a key two encodings of the same name share. */
  subject: string;
  issuer: string;
  /**
   * The subject's name as a key as loose as any comparison a path makes: two names a path could
   * link share it, and so do a few it couldn't.
   */
  looseSubject: string;
  looseIssuer: string;
  /** The countries in the subject's and in the issuer's name (two letters, upper case). */
  subjectCountry: string | null;
  issuerCountry: string | null;
  /** The subject key identifier (hex): the extension's, or the SHA-1 of the key when it has none. */
  keyIdentifier: string;
  /** The authority key identifier (hex), or null when it has none. */
  authorityKeyIdentifier: string | null;
  /** The subject public key info (hex), the key a certificate holds. */
  publicKey: string;
  /**
   * The key's own bits (hex), without the algorithm around them: two encodings of one key share
   * them.
   */
  keyBits: string;
}

/**
 * The facts of a DER certificate. Rejects for one that can't be read: one that isn't a DER
 * sequence of the shape of a certificate, every element filling its parent. Only the names are
 * parsed in full; a list holds thousands of certificates, and this reads them in a fraction of
 * the time a full parse takes. What the other parts say, and the signature, are not looked at.
 */
export async function certificateFactsOf(der: Uint8Array): Promise<CertificateFacts> {
  const parts = certificatePartsOf(der);
  const subject = nameOf(der, parts.subject);
  const issuer = nameOf(der, parts.issuer);
  const keyIdentifier =
    parts.subjectKeyIdentifier ??
    new Uint8Array(await crypto.subtle.digest('SHA-1', toArrayBuffer(parts.keyBits)));
  return {
    subject: nameKey(subject),
    issuer: nameKey(issuer),
    looseSubject: looseNameKey(subject),
    looseIssuer: looseNameKey(issuer),
    subjectCountry: countryOf(subject),
    issuerCountry: countryOf(issuer),
    keyIdentifier: toHex(keyIdentifier),
    authorityKeyIdentifier: parts.authorityKeyIdentifier
      ? toHex(parts.authorityKeyIdentifier)
      : null,
    publicKey: toHex(derBytes(der, parts.publicKeyInfo)),
    keyBits: toHex(parts.keyBits),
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

/**
 * Whether a full parse reads `der`, as the signature check does before it puts a certificate on
 * a path: one it can't read there ends no path.
 */
export function readsInFull(der: Uint8Array): boolean {
  try {
    pkijs.Certificate.fromBER(toArrayBuffer(der));
    return true;
  } catch {
    return false;
  }
}

interface CertificateParts {
  subject: DerElement;
  issuer: DerElement;
  publicKeyInfo: DerElement;
  /** The key's bits, without the count of unused bits. */
  keyBits: Uint8Array;
  /** The first key identifier extension's value, or null when it has none it can read. */
  subjectKeyIdentifier: Uint8Array | null;
  authorityKeyIdentifier: Uint8Array | null;
}

/** Where the parts of a certificate are. Throws for bytes that aren't a certificate's shape. */
function certificatePartsOf(der: Uint8Array): CertificateParts {
  const certificate = derElementAt(der, 0, der.length);
  if (certificate.tag !== SEQUENCE || certificate.end !== der.length) {
    throw new Error('not one DER sequence');
  }
  derFilled(der, certificate);
  const [body, algorithm, signature, ...more] = derChildrenOf(der, certificate);
  if (
    body?.tag !== SEQUENCE ||
    algorithm?.tag !== SEQUENCE ||
    signature?.tag !== BIT_STRING ||
    more.length > 0
  ) {
    throw new Error('not the shape of a certificate');
  }
  const fields = derChildrenOf(der, body);
  const first = fields[0]?.tag === VERSION ? 1 : 0;
  const [serial, signedWith, issuer, validity, subject, publicKeyInfo] = fields.slice(
    first,
    first + 6,
  );
  if (
    serial?.tag !== INTEGER ||
    signedWith?.tag !== SEQUENCE ||
    issuer?.tag !== SEQUENCE ||
    validity?.tag !== SEQUENCE ||
    subject?.tag !== SEQUENCE ||
    publicKeyInfo?.tag !== SEQUENCE
  ) {
    throw new Error('not the shape of a certificate');
  }
  const [keyAlgorithm, key] = derChildrenOf(der, publicKeyInfo);
  if (keyAlgorithm?.tag !== SEQUENCE || key?.tag !== BIT_STRING || key.end === key.contents) {
    throw new Error('not the shape of a public key');
  }
  const extensions = extensionsOf(der, fields.slice(first + 6));
  return {
    subject,
    issuer,
    publicKeyInfo,
    keyBits: der.subarray(key.contents + 1, key.end),
    subjectKeyIdentifier: subjectKeyIdentifierOf(der, extensions.get('subject')),
    authorityKeyIdentifier: authorityKeyIdentifierOf(der, extensions.get('authority')),
  };
}

/** The value of the first extension of each kind the facts read, by kind. */
function extensionsOf(
  der: Uint8Array,
  rest: readonly DerElement[],
): Map<'subject' | 'authority', DerElement> {
  const found = new Map<'subject' | 'authority', DerElement>();
  const list = rest.find((element) => element.tag === EXTENSIONS);
  const [sequence] = list ? derChildrenOf(der, list) : [];
  for (const extension of sequence ? derChildrenOf(der, sequence) : []) {
    const parts = derChildrenOf(der, extension);
    const id = parts[0];
    const value = parts[parts.length - 1];
    if (!id || !value || value.tag !== OCTET_STRING) continue;
    const kind = sameBytes(derBytes(der, id), SUBJECT_KEY_IDENTIFIER)
      ? 'subject'
      : sameBytes(derBytes(der, id), AUTHORITY_KEY_IDENTIFIER)
        ? 'authority'
        : null;
    if (kind && !found.has(kind)) found.set(kind, value);
  }
  return found;
}

/** The key identifier an extension's value holds: an octet string. */
function subjectKeyIdentifierOf(der: Uint8Array, value: DerElement | undefined): Uint8Array | null {
  const inner = value ? innerOf(der, value) : null;
  return inner?.tag === OCTET_STRING ? derContents(der, inner) : null;
}

/** The key identifier an authority key identifier holds: its first, implicitly tagged, field. */
function authorityKeyIdentifierOf(
  der: Uint8Array,
  value: DerElement | undefined,
): Uint8Array | null {
  const inner = value ? innerOf(der, value) : null;
  if (inner?.tag !== SEQUENCE) return null;
  const field = derChildrenOf(der, inner).find((child) => child.tag === KEY_IDENTIFIER);
  return field ? derContents(der, field) : null;
}

/** The one element an extension's octet string holds, or null when it holds something else. */
function innerOf(der: Uint8Array, value: DerElement): DerElement | null {
  try {
    const inner = derElementAt(der, value.contents, value.end);
    if (inner.end !== value.end) return null;
    if (inner.tag & 0x20) derFilled(der, inner);
    return inner;
  } catch {
    return null;
  }
}

function sameBytes(bytes: Uint8Array, expected: readonly number[]): boolean {
  return bytes.length === expected.length && expected.every((byte, i) => bytes[i] === byte);
}

/** One attribute of a name: its type, and its value as asn1js reads it. */
interface NameAttribute {
  type: string;
  value: asn1js.AsnType;
}

/** The attributes of a name, in order: each set's, one set after the other. */
function nameOf(der: Uint8Array, name: DerElement): NameAttribute[] {
  const attributes: NameAttribute[] = [];
  for (const set of derChildrenOf(der, name)) {
    if (set.tag !== SET) throw new Error('not the shape of a name');
    for (const attribute of derChildrenOf(der, set)) {
      const parts = attribute.tag === SEQUENCE ? derChildrenOf(der, attribute) : [];
      const [type, value] = parts;
      if (parts.length !== 2 || type!.tag !== OBJECT_IDENTIFIER) {
        throw new Error('not the shape of a name');
      }
      const id = asn1js.fromBER(derBytes(der, type!));
      const read = asn1js.fromBER(derBytes(der, value!));
      if (
        id.offset === -1 ||
        read.offset === -1 ||
        !(id.result instanceof asn1js.ObjectIdentifier)
      ) {
        throw new Error('a name that cannot be read');
      }
      attributes.push({ type: id.result.valueBlock.toString(), value: read.result });
    }
  }
  return attributes;
}

/**
 * The one name a certificate's holder goes by: its common name, or its organization. Also for a
 * certificate only the parts the facts read can be read in.
 */
export function certificateName(der: Uint8Array): string {
  try {
    const subject = certificateSubject(der);
    return subject.commonName ?? subject.organization ?? 'a certificate without a name';
  } catch {
    try {
      const subject = nameOf(der, certificatePartsOf(der).subject);
      return (
        textOf(subject, COMMON_NAME) ??
        textOf(subject, ORGANIZATION) ??
        'a certificate without a name'
      );
    } catch {
      return 'a certificate that cannot be read';
    }
  }
}

/**
 * A name as a key: each attribute's type and value, with the value's case and runs of white
 * space folded, as RFC 5280 compares names. Two encodings of one name give one key.
 */
function nameKey(name: readonly NameAttribute[]): string {
  return name
    .map((entry) => {
      const raw = (entry.value as { valueBlock?: { value?: unknown } }).valueBlock?.value;
      const text = typeof raw === 'string' ? raw : toHex(new Uint8Array(entry.value.toBER(false)));
      return `${entry.type}=${text.trim().replace(/\s+/g, ' ').toLowerCase()}`;
    })
    .join(',');
}

/**
 * A name as a key that no comparison a path makes is looser than: each attribute's type, and its
 * text with case, accents, characters a comparison may skip (a soft hyphen) and every character
 * that isn't a letter or a digit folded away. A path links names as equal that differ in white
 * space, case or skipped characters, and each of those gives the same key. A value that isn't
 * text is its bytes.
 */
function looseNameKey(name: readonly NameAttribute[]): string {
  return name
    .map((entry) => {
      const raw = (entry.value as { valueBlock?: { value?: unknown } }).valueBlock?.value;
      const text =
        typeof raw === 'string' ? looseText(raw) : toHex(new Uint8Array(entry.value.toBER(false)));
      return `${entry.type}=${text}`;
    })
    .join(',');
}

function looseText(text: string): string {
  let loose = '';
  for (const character of text
    .normalize('NFKD')
    .toLowerCase()
    .replace(/[^\p{L}\p{N}]/gu, '')) {
    if (!skipped(character)) loose += character;
  }
  return loose;
}

/**
 * Whether a comparison of text skips `character` altogether, as it does a soft hyphen: asked of
 * the same comparison a path makes, since which characters it skips depends on where it runs.
 */
function skipped(character: string): boolean {
  let skip = SKIPPED.get(character);
  if (skip === undefined) {
    skip = character.localeCompare('') === 0;
    SKIPPED.set(character, skip);
  }
  return skip;
}

const SKIPPED = new Map<string, boolean>();

/** The text of the first attribute of `type` in a name, or null when it has none. */
function textOf(name: readonly NameAttribute[], type: string): string | null {
  const raw = (
    name.find((entry) => entry.type === type)?.value as {
      valueBlock?: { value?: unknown };
    }
  )?.valueBlock?.value;
  return typeof raw === 'string' ? raw : null;
}

function countryOf(name: readonly NameAttribute[]): string | null {
  const entry = name.find((candidate) => candidate.type === COUNTRY);
  const raw = (entry?.value as { valueBlock?: { value?: unknown } } | undefined)?.valueBlock?.value;
  return typeof raw === 'string' && /^[A-Za-z]{2}$/.test(raw.trim())
    ? raw.trim().toUpperCase()
    : null;
}
