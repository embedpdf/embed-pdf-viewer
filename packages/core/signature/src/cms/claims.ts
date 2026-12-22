/**
 * What the holder of a signing key states inside the signature: the claimed attributes of
 * `signer-attributes-v2` (ETSI EN 319 122-1 §5.2.6.1), one of the signed attributes.
 *
 *     SignerAttributeV2 ::= sequence { claimedAttributes [0] explicit sequence of Attribute optional,
 *                                      certifiedAttributesV2 [1] explicit ... optional,
 *                                      signedAssertions [2] explicit ... optional }
 *     Attribute         ::= sequence { type object identifier, values set of any }
 *
 * A signing server may compare the bytes it is asked to sign with the ones it expects, so the
 * bytes written for the same claims must stay the same: the claims in the order given, and the
 * values of one claim in the order DER gives a set.
 */
import { EngineError, EngineErrorCode } from '@embedpdf/engine-core/runtime';

import { derProblem } from './der';
import { CmsError } from './error';
import { OID } from './oids';
import { childrenOf, concat, derOrder, encodeElement, readElement } from './splice';

/** One fact the holder of a key states inside a signature: what kind it is, and its value or values. */
export interface ClaimedAttribute {
  /** The kind of fact, as a dotted object identifier. */
  readonly oid: string;
  /** Its value or values, each one DER element. */
  readonly values: readonly Uint8Array[];
}

/**
 * Why the facts in a signature can't be read: `'repeated'` when one kind, or the whole list, is
 * there twice, so nobody can tell which one counts; `'unreadable'` when they aren't written the
 * way the standard says.
 */
export type ClaimedAttributesProblem = 'repeated' | 'unreadable';

/** The kind of fact {@link claimedEmailAddress} states (PKCS #9 `emailAddress`). */
export const EMAIL_ADDRESS_OID: string = OID.emailAddress;

const OBJECT_IDENTIFIER = 0x06;
const OCTET_STRING = 0x04;
const UTF8_STRING = 0x0c;
const IA5_STRING = 0x16;
const SEQUENCE = 0x30;
const SET = 0x31;
/** `[0]` explicit. */
const CLAIMED = 0xa0;

/**
 * The most octets of an object identifier that are written or read; one made from a UUID has 20.
 * A number of any size is slow to read, and the file with it may come from anyone.
 */
const LONGEST_IDENTIFIER = 256;

/** The longest address the standard's type takes (PKCS #9, `pkcs-9-ub-emailAddress`). */
const LONGEST_EMAIL_ADDRESS = 255;

function invalid(message: string, field: string): EngineError {
  return new EngineError(EngineErrorCode.InvalidArg, message, { details: { field } });
}

/**
 * An email address, in the type other software knows it by. That type holds ASCII only: state
 * another address with {@link claimedText}. Throws `InvalidArg` for one it can't hold.
 */
export function claimedEmailAddress(email: string): ClaimedAttribute {
  if (email.length === 0) throw invalid('the email address is empty', 'email');
  if (!/^[\x20-\x7e]+$/.test(email)) {
    throw invalid(
      'a claimed email address holds ASCII characters only; state this one with `claimedText()` and an OID of your own',
      'email',
    );
  }
  if (email.length > LONGEST_EMAIL_ADDRESS) {
    throw invalid(`an email address takes up to ${LONGEST_EMAIL_ADDRESS} characters`, 'email');
  }
  return {
    oid: EMAIL_ADDRESS_OID,
    values: [encodeElement(IA5_STRING, new TextEncoder().encode(email))],
  };
}

/** A text of the kind `oid` names. Throws `InvalidArg` for an empty text, or an `oid` that isn't one. */
export function claimedText(oid: string, text: string): ClaimedAttribute {
  objectIdentifier(oid, 'oid');
  if (text.length === 0) throw invalid('the text is empty', 'text');
  const bytes = new TextEncoder().encode(text);
  // Half of a surrogate pair is written as the replacement character: another text than the one given.
  if (decodeText('utf-8', bytes) !== text) throw invalid('the text is not valid Unicode', 'text');
  return { oid, values: [encodeElement(UTF8_STRING, bytes)] };
}

/**
 * Bytes of the kind `oid` names, such as the fingerprint of a record. Throws `InvalidArg` for no
 * bytes, or an `oid` that isn't one.
 */
export function claimedBytes(oid: string, bytes: Uint8Array): ClaimedAttribute {
  objectIdentifier(oid, 'oid');
  if (bytes.byteLength === 0) throw invalid('there are no bytes', 'bytes');
  return { oid, values: [encodeElement(OCTET_STRING, bytes)] };
}

/** The encodings of the ASN.1 texts, by their tag. */
const TEXT_ENCODINGS: Readonly<Record<number, 'ascii' | 'utf-8' | 'utf-16be'>> = {
  [UTF8_STRING]: 'utf-8',
  // NumericString, PrintableString, IA5String and VisibleString.
  0x12: 'ascii',
  0x13: 'ascii',
  [IA5_STRING]: 'ascii',
  0x1a: 'ascii',
  // BMPString.
  0x1e: 'utf-16be',
};

/** The text a fact states, or `null` when it doesn't state exactly one text. */
export function claimedTextOf(attribute: ClaimedAttribute): string | null {
  const value = onlyValueOf(attribute);
  const encoding = value && TEXT_ENCODINGS[value.tag];
  if (!encoding) return null;
  if (encoding === 'ascii' && value.content.some((octet) => octet > 0x7f)) return null;
  return decodeText(encoding === 'ascii' ? 'utf-8' : encoding, value.content);
}

/** The bytes a fact states, or `null` when it doesn't state exactly one value of bytes. */
export function claimedBytesOf(attribute: ClaimedAttribute): Uint8Array | null {
  const value = onlyValueOf(attribute);
  return value?.tag === OCTET_STRING ? value.content.slice() : null;
}

function onlyValueOf(attribute: ClaimedAttribute): { tag: number; content: Uint8Array } | null {
  const [value, ...others] = attribute.values;
  if (!value || others.length > 0) return null;
  try {
    const element = readElement(value, 0, value.byteLength);
    return {
      tag: element.tag,
      content: value.subarray(element.contentStart, element.contentEnd),
    };
  } catch (error) {
    if (error instanceof CmsError) return null;
    throw error;
  }
}

/** `null` for bytes that aren't this encoding. A byte order mark is part of the text. */
function decodeText(encoding: 'utf-8' | 'utf-16be', bytes: Uint8Array): string | null {
  try {
    return new TextDecoder(encoding, { fatal: true, ignoreBOM: true }).decode(bytes);
  } catch {
    return null;
  }
}

/**
 * The DER of the signed attribute that states `claims`, or `null` when there are none: the
 * standard has no empty one. Throws `InvalidArg` for claims that can't be written.
 */
export function claimsAttributeDer(
  claims: readonly ClaimedAttribute[] | undefined,
): Uint8Array | null {
  if (!claims || claims.length === 0) return null;
  const seen = new Set<string>();
  const attributes = claims.map(({ oid, values }, index) => {
    const at = `claimedAttributes[${index}]`;
    const type = objectIdentifier(oid, `${at}.oid`);
    if (seen.has(oid)) {
      throw invalid(
        `'${oid}' is stated twice: give one claimed attribute all its values`,
        `${at}.oid`,
      );
    }
    seen.add(oid);
    if (values.length === 0) {
      throw invalid(`the claimed attribute '${oid}' has no value`, `${at}.values`);
    }
    values.forEach((value, valueIndex) => {
      const problem = derProblem(value);
      if (problem) {
        throw invalid(
          `a value of the claimed attribute '${oid}' is not one DER element: ${problem}`,
          `${at}.values[${valueIndex}]`,
        );
      }
    });
    const set = encodeElement(SET, concat(...[...values].sort(derOrder)));
    return encodeElement(SEQUENCE, concat(type, set));
  });
  const claimed = encodeElement(CLAIMED, encodeElement(SEQUENCE, concat(...attributes)));
  return encodeElement(
    SEQUENCE,
    concat(
      objectIdentifier(OID.signerAttributesV2, 'oid'),
      encodeElement(SET, encodeElement(SEQUENCE, claimed)),
    ),
  );
}

/**
 * The facts a signature states, from the values of each `signer-attributes-v2` among its signed
 * attributes, as they were written. Facts that can't be read never fail the signature that
 * holds them: they are left out, with the reason.
 */
export function readClaims(attributes: readonly (readonly Uint8Array[])[]): {
  claimedAttributes: ClaimedAttribute[];
  claimedAttributesProblem: ClaimedAttributesProblem | null;
} {
  const none = (claimedAttributesProblem: ClaimedAttributesProblem | null) => ({
    claimedAttributes: [],
    claimedAttributesProblem,
  });
  const [values, ...others] = attributes;
  if (!values) return none(null);
  const [value, ...otherValues] = values;
  if (others.length > 0 || otherValues.length > 0) return none('repeated');
  if (!value) return none('unreadable');
  let claims: ClaimedAttribute[];
  try {
    claims = claimsIn(value);
  } catch (error) {
    if (error instanceof CmsError) return none('unreadable');
    throw error;
  }
  if (new Set(claims.map((claim) => claim.oid)).size < claims.length) return none('repeated');
  return { claimedAttributes: claims, claimedAttributesProblem: null };
}

/** The claims in one SignerAttributeV2. Throws `CmsError`. */
function claimsIn(bytes: Uint8Array): ClaimedAttribute[] {
  const unexpected = (what: string) =>
    new CmsError('malformed', `signer-attributes-v2 has ${what}`);
  const root = readElement(bytes, 0, bytes.byteLength);
  if (root.tag !== SEQUENCE) throw unexpected('no sequence');
  const claimed = childrenOf(bytes, root).filter((member) => member.tag === CLAIMED);
  if (claimed.length === 0) return [];
  if (claimed.length > 1) throw unexpected('two lists of claims');
  const lists = childrenOf(bytes, claimed[0]!);
  if (lists.length !== 1 || lists[0]!.tag !== SEQUENCE) throw unexpected('no list of claims');
  return childrenOf(bytes, lists[0]!).map((attribute) => {
    const members = attribute.tag === SEQUENCE ? childrenOf(bytes, attribute) : [];
    const [type, set] = members;
    if (members.length !== 2 || type!.tag !== OBJECT_IDENTIFIER || set!.tag !== SET) {
      throw unexpected('a claim that is not a type with its values');
    }
    const values = childrenOf(bytes, set!).map((value) => bytes.slice(value.start, value.end));
    if (values.length === 0) throw unexpected('a claim with no value');
    return { oid: dottedIdentifier(bytes.subarray(type!.contentStart, type!.contentEnd)), values };
  });
}

/**
 * The DER of a dotted object identifier (`X.690`, 8.19). A number in it can be larger than a
 * `number` holds: one made from a UUID is 128 bits long. Throws `InvalidArg` for a text that isn't
 * one, or is too long.
 */
function objectIdentifier(oid: string, field: string): Uint8Array {
  const tooLong = () =>
    invalid(`an object identifier takes up to ${LONGEST_IDENTIFIER} bytes`, field);
  // An octet is at most four characters of the text, as in `.127`: a longer text can't fit.
  if (oid.length > LONGEST_IDENTIFIER * 4) throw tooLong();
  const [root, second, ...rest] = /^[0-2](\.(0|[1-9]\d*))+$/.test(oid)
    ? oid.split('.').map(BigInt)
    : [];
  // Under the roots 0 and 1 the second number goes up to 39: the two share the first octets.
  if (root === undefined || second === undefined || (root < 2n && second > 39n)) {
    throw invalid(`'${oid}' is not an object identifier such as '1.2.840.113549.1.9.1'`, field);
  }
  const octets = [root * 40n + second, ...rest].flatMap((number) => {
    const groups = [Number(number & 0x7fn)];
    for (let left = number >> 7n; left > 0n; left >>= 7n) {
      groups.unshift(Number(left & 0x7fn) | 0x80);
    }
    return groups;
  });
  if (octets.length > LONGEST_IDENTIFIER) throw tooLong();
  return encodeElement(OBJECT_IDENTIFIER, new Uint8Array(octets));
}

/** The dotted form of an object identifier's content. Throws `CmsError`. */
function dottedIdentifier(content: Uint8Array): string {
  const malformed = () => new CmsError('malformed', 'an object identifier is not one');
  if (content.byteLength > LONGEST_IDENTIFIER) throw malformed();
  const numbers: bigint[] = [];
  let number = 0n;
  let started = false;
  for (const octet of content) {
    // A number that starts with an empty group of bits has a shorter form.
    if (!started && octet === 0x80) throw malformed();
    number = (number << 7n) | BigInt(octet & 0x7f);
    started = (octet & 0x80) !== 0;
    if (!started) {
      numbers.push(number);
      number = 0n;
    }
  }
  const [first, ...rest] = numbers;
  if (started || first === undefined) throw malformed();
  const root = first < 80n ? first / 40n : 2n;
  return [root, first - root * 40n, ...rest].join('.');
}
