/** The texts of ASN.1: which encoding each type has, and the text in its bytes. */

export type TextEncodingName = 'ascii' | 'utf-8' | 'utf-16be';

/** The encodings of the ASN.1 texts, by their tag. */
export const TEXT_ENCODINGS: Readonly<Record<number, TextEncodingName>> = {
  // UTF8String.
  0x0c: 'utf-8',
  // NumericString, PrintableString, IA5String and VisibleString.
  0x12: 'ascii',
  0x13: 'ascii',
  0x16: 'ascii',
  0x1a: 'ascii',
  // BMPString.
  0x1e: 'utf-16be',
};

/** `null` for bytes that aren't this encoding. A byte order mark is part of the text. */
export function decodeText(encoding: TextEncodingName, bytes: Uint8Array): string | null {
  if (encoding === 'ascii' && bytes.some((octet) => octet > 0x7f)) return null;
  try {
    return new TextDecoder(encoding === 'ascii' ? 'utf-8' : encoding, {
      fatal: true,
      ignoreBOM: true,
    }).decode(bytes);
  } catch {
    return null;
  }
}
