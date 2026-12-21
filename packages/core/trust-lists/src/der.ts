/**
 * A small reader of DER, enough to find the parts of a certificate without parsing all of it:
 * where each element starts and ends, and whether the elements inside fill their parents.
 */

/** One element: its first identifier byte, and where it starts, its contents start and it ends. */
export interface DerElement {
  tag: number;
  start: number;
  contents: number;
  end: number;
}

/** How deep elements may nest in what is read. */
const MAX_DEPTH = 32;

/** The element that starts at `at` and ends by `limit`. Throws when its header isn't DER's. */
export function derElementAt(bytes: Uint8Array, at: number, limit: number): DerElement {
  let cursor = at;
  if (cursor >= limit) throw new Error('an element is missing');
  const tag = bytes[cursor++]!;
  if ((tag & 0x1f) === 0x1f) {
    // A tag number of 31 or more takes further bytes, the last without the high bit.
    for (;;) {
      if (cursor >= limit) throw new Error('a tag runs past its parent');
      if ((bytes[cursor++]! & 0x80) === 0) break;
    }
  }
  if (cursor >= limit) throw new Error('a length is missing');
  const first = bytes[cursor++]!;
  let length = first;
  if (first & 0x80) {
    const count = first & 0x7f;
    // 0 is the indefinite form, which DER does not have.
    if (count === 0 || count > 4 || cursor + count > limit) {
      throw new Error('a length is not a DER length');
    }
    length = 0;
    for (let i = 0; i < count; i++) length = length * 256 + bytes[cursor++]!;
  }
  const end = cursor + length;
  if (end > limit) throw new Error('an element runs past its parent');
  return { tag, start: at, contents: cursor, end };
}

/** The elements that fill `parent`'s contents, in order. Throws when they don't fill them. */
export function derChildrenOf(bytes: Uint8Array, parent: DerElement): DerElement[] {
  const children: DerElement[] = [];
  for (let cursor = parent.contents; cursor < parent.end; ) {
    const child = derElementAt(bytes, cursor, parent.end);
    children.push(child);
    cursor = child.end;
  }
  return children;
}

/** Throws unless each constructed element inside `parent` is filled by its own elements. */
export function derFilled(bytes: Uint8Array, parent: DerElement, depth = 0): void {
  if (depth > MAX_DEPTH) throw new Error('elements nest too deep');
  for (const child of derChildrenOf(bytes, parent)) {
    if (child.tag & 0x20) derFilled(bytes, child, depth + 1);
  }
}

/** The bytes of `element`, header and all. */
export function derBytes(bytes: Uint8Array, element: DerElement): Uint8Array {
  return bytes.subarray(element.start, element.end);
}

/** The bytes of `element`'s contents. */
export function derContents(bytes: Uint8Array, element: DerElement): Uint8Array {
  return bytes.subarray(element.contents, element.end);
}
