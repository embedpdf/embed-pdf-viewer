/**
 * A strict reader of DER: it says what in a piece of ASN.1 is not DER. PKI.js and OpenSSL also
 * read the looser encodings, so reading back what was written never shows the difference. A
 * strict reader does (pyHanko refuses a timestamp token that is not DER), and PAdES asks for DER
 * in a signature's `/Contents`.
 *
 * It checks that every length is definite and in its shortest form, that no string or number is
 * built of parts, that the members of a set are in ascending order, and that each value is one
 * its type can hold. A universal type it has no rule for is a problem too, so nothing passes
 * unchecked. It does not look inside an octet string or a bit string: give it what they wrap to
 * check that too. It also can't tell what a value under a tag of its own is, such as a signer's
 * signed attributes, which are a set.
 */
import { derOrder } from './splice';
import { decodeText, TEXT_ENCODINGS } from './text';

const UNIVERSAL = 0;
const SEQUENCE = 16;
const SET = 17;

/** What is wrong with the content of a single value, or `null`. */
type ContentRule = (content: Uint8Array) => string | null;

/** The rule of every universal type that is a single value and is checked here, by its number. */
const CONTENT_RULES: Readonly<Record<number, ContentRule>> = {
  1: booleanProblem,
  2: integerProblem,
  3: bitStringProblem,
  // An octet string holds any bytes.
  4: () => null,
  // Null.
  5: (content) => (content.length === 0 ? null : 'a null with content'),
  6: identifierProblem,
  // An enumerated value is written as an integer.
  10: integerProblem,
  // UTF8String.
  12: textRule(12),
  // A relative object identifier.
  13: identifierProblem,
  // NumericString, PrintableString, IA5String and VisibleString.
  18: textRule(18, /^[0-9 ]*$/),
  19: textRule(19, /^[A-Za-z0-9 '()+,\-./:=?]*$/),
  22: textRule(22),
  26: textRule(26, /^[\x20-\x7e]*$/),
  // UTCTime and GeneralizedTime.
  23: timeRule(/^(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})Z$/),
  24: timeRule(/^(\d{4})(\d{2})(\d{2})(\d{2})(\d{2})(\d{2})(?:\.\d*[1-9])?Z$/),
  // BMPString: two bytes a character, so none that takes a surrogate pair.
  30: textRule(30, /^[^\ud800-\udfff]*$/),
};

function booleanProblem(content: Uint8Array): string | null {
  const right = content.length === 1 && (content[0] === 0x00 || content[0] === 0xff);
  return right ? null : 'a boolean that is not 00 or ff';
}

function integerProblem(content: Uint8Array): string | null {
  const [first, second] = content;
  if (first === undefined) return 'an integer of no bytes';
  if (second === undefined) return null;
  const spare =
    (first === 0x00 && (second & 0x80) === 0) || (first === 0xff && (second & 0x80) !== 0);
  return spare ? 'an integer with a spare leading byte' : null;
}

/** The first byte counts the bits at the end that are not used; those are zero. */
function bitStringProblem(content: Uint8Array): string | null {
  const [unused] = content;
  if (unused === undefined || unused > 7 || (unused > 0 && content.length === 1)) {
    return 'a bit string with a wrong count of unused bits';
  }
  const last = content[content.length - 1]!;
  return unused > 0 && (last & ((1 << unused) - 1)) !== 0
    ? 'a bit string with an unused bit that is set'
    : null;
}

/** Numbers in groups of seven bits: every byte but the last of a number has its high bit set. */
function identifierProblem(content: Uint8Array): string | null {
  if (content.length === 0) return 'an object identifier of no bytes';
  let started = false;
  for (const octet of content) {
    if (!started && octet === 0x80) return 'an object identifier with a spare leading byte';
    started = (octet & 0x80) !== 0;
  }
  return started ? 'an object identifier that stops inside a number' : null;
}

/** A text in its type's encoding, of the characters its type has. */
function textRule(type: number, characters?: RegExp): ContentRule {
  return (content) => {
    const text = decodeText(TEXT_ENCODINGS[type]!, content);
    return text === null || (characters && !characters.test(text))
      ? `bytes that are no text of universal type ${type}`
      : null;
  };
}

/** A time of a day that exists, to the second, in UTC. */
function timeRule(form: RegExp): ContentRule {
  return (content) => {
    const [, year, month, day, hour, minute, second] =
      form.exec(decodeText('ascii', content) ?? '') ?? [];
    // Two digits of a year say 1950 to 2049. Read as 20xx, each keeps its leap days.
    const written = `${year?.padStart(4, '20')}-${month}-${day}T${hour}:${minute}:${second}`;
    const time = new Date(`${written}Z`);
    // A day such as 30 February is read as a day in March.
    return !Number.isNaN(time.getTime()) && time.toISOString().startsWith(written)
      ? null
      : 'a time that is not one';
  };
}

interface Element {
  tagClass: number;
  tagNumber: number;
  constructed: boolean;
  /** Where the element starts, where its content starts, and where it ends. */
  start: number;
  content: number;
  end: number;
}

function readElement(bytes: Uint8Array, start: number, limit: number): Element | string {
  if (start >= limit) return `nothing at byte ${start}`;
  const first = bytes[start]!;
  let at = start + 1;
  let tagNumber = first & 0x1f;
  if (tagNumber === 0x1f) {
    tagNumber = 0;
    let more = true;
    if (bytes[at] === 0x80) return `a tag with a spare leading byte at byte ${start}`;
    while (more) {
      if (at >= limit) return `a tag runs past the end at byte ${start}`;
      const next = bytes[at++]!;
      tagNumber = tagNumber * 128 + (next & 0x7f);
      more = (next & 0x80) !== 0;
    }
    if (tagNumber < 31) return `a tag below 31 in the long form at byte ${start}`;
  }
  if (at >= limit) return `no length at byte ${start}`;
  const lengthByte = bytes[at++]!;
  let length = lengthByte;
  if (lengthByte === 0x80) return `an indefinite length at byte ${start}`;
  if (lengthByte > 0x80) {
    const count = lengthByte & 0x7f;
    if (at + count > limit) return `a length runs past the end at byte ${start}`;
    if (bytes[at] === 0) return `a length with a spare leading byte at byte ${start}`;
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[at++]!;
    if (length < 0x80) return `a short length in the long form at byte ${start}`;
  }
  if (at + length > limit) return `content runs past the end at byte ${start}`;
  return {
    tagClass: first >> 6,
    tagNumber,
    constructed: (first & 0x20) !== 0,
    start,
    content: at,
    end: at + length,
  };
}

function elementProblem(bytes: Uint8Array, element: Element): string | null {
  const { tagClass, tagNumber, constructed, start, content, end } = element;
  const universal = tagClass === UNIVERSAL;
  const builtOfMembers = tagNumber === SEQUENCE || tagNumber === SET;
  if (!constructed) {
    if (!universal) return null;
    if (builtOfMembers) return `a sequence or set that is not built of members at byte ${start}`;
    const rule = CONTENT_RULES[tagNumber];
    if (!rule)
      return `a value of universal type ${tagNumber}, which has no rule here, at byte ${start}`;
    const problem = rule(bytes.subarray(content, end));
    return problem && `${problem} at byte ${start}`;
  }
  if (universal && !builtOfMembers) {
    return `a value of universal type ${tagNumber} built of parts at byte ${start}`;
  }
  const members: Uint8Array[] = [];
  let at = content;
  while (at < end) {
    const member = readElement(bytes, at, end);
    if (typeof member === 'string') return member;
    const problem = elementProblem(bytes, member);
    if (problem) return problem;
    members.push(bytes.subarray(member.start, member.end));
    at = member.end;
  }
  if (universal && tagNumber === SET) {
    for (let i = 1; i < members.length; i++) {
      if (derOrder(members[i - 1]!, members[i]!) > 0) {
        return `the members of a set out of order at byte ${start}`;
      }
    }
  }
  return null;
}

/** What makes `bytes` not one DER value, or null when it is one. */
export function derProblem(bytes: Uint8Array): string | null {
  const element = readElement(bytes, 0, bytes.length);
  if (typeof element === 'string') return element;
  if (element.end !== bytes.length) return `${bytes.length - element.end} bytes after the value`;
  return elementProblem(bytes, element);
}
