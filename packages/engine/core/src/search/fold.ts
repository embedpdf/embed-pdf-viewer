import type { TextRange } from '../text/TextRange';

/**
 * Text folding for literal search: the deterministic normalization applied
 * to both the page text and the needle so that "Café" finds "cafe" and a
 * line-wrapped "hello\n  world" finds "hello world".
 *
 * Fold version 2:
 *   - invisible characters are ignored, so a match runs straight across
 *     them: format characters (soft hyphen, zero-width space and joiners,
 *     bidi marks, `U+FEFF`), control codes other than whitespace, and
 *     noncharacters,
 *   - whitespace runs collapse to a single space (any `\s`, including the
 *     spaces some compatibility decompositions emit) — or are dropped
 *     entirely with `dropWhitespace` (ignoreWhitespace),
 *   - each code point is NFKD-decomposed (ligatures split: "ﬁ" → "fi",
 *     "²" → "2"),
 *   - combining marks are stripped unless `keepMarks`,
 *   - case is folded via upper→lower round-trip unless `keepCase` (this
 *     poor-man's full fold catches "ß"→"ss" and "ς"→"σ", which a plain
 *     `toLowerCase` misses).
 *
 * Every folded code unit remembers which original code point produced it
 * (`map`), so match ranges found in folded space translate back to exact
 * original-text ranges — the property the whole anchor stage rests on.
 *
 * Pre-folded corpus artifacts store this fold's output; a release that
 * changes what it gives has a higher `SEARCH_FOLD_VERSION`, so stored corpora
 * are rebuilt instead of silently mismatching fresh needles.
 */

/**
 * The fold's version: stamps persisted pre-folded corpora, and a server's
 * engine value for search changes with it, so cached searches run again.
 * The number moves once per release, not once per change: compare it with the
 * last release tag. See "Who raises one" in docs/conventions/api-evolution.md.
 */
export const SEARCH_FOLD_VERSION = 2;

export interface FoldOptions {
  /** Preserve case (matchCase). */
  keepCase?: boolean;
  /** Preserve combining marks (matchDiacritics). */
  keepMarks?: boolean;
  /** Drop whitespace instead of collapsing it to one space (ignoreWhitespace). */
  dropWhitespace?: boolean;
}

export interface FoldedText {
  folded: string;
  /** Folded code unit i → code-unit index of the original code point it came from. */
  map: Uint32Array;
  original: string;
}

const WHITESPACE = /\s/;
const MARKS = /\p{M}/gu;
// Invisible in print and meaningless to a reader. Tab and line breaks are
// whitespace instead.
const IGNORABLE = /^(?![\t\n\v\f\r])[\p{Cf}\p{Cc}\p{Noncharacter_Code_Point}]$/u;

export function foldText(original: string, options: FoldOptions = {}): FoldedText {
  const units: string[] = [];
  const map: number[] = [];
  let lastWasSpace = false;

  let index = 0;
  for (const cp of original) {
    // Before the whitespace test: JavaScript's `\s` includes `U+FEFF`.
    if (IGNORABLE.test(cp)) {
      index += cp.length;
      continue;
    }
    let piece: string;
    if (WHITESPACE.test(cp)) {
      piece = ' ';
    } else {
      piece = cp.normalize('NFKD');
      if (!options.keepMarks) piece = piece.replace(MARKS, '');
      if (!options.keepCase) piece = piece.toUpperCase().toLowerCase();
    }
    // A decomposition can itself contain whitespace (U+00A8 → space +
    // combining diaeresis), so collapse (or drop) runs at the unit level,
    // not just for source whitespace.
    for (let u = 0; u < piece.length; u++) {
      const unit = piece[u];
      if (WHITESPACE.test(unit)) {
        if (options.dropWhitespace || lastWasSpace) continue;
        units.push(' ');
        map.push(index);
        lastWasSpace = true;
      } else {
        units.push(unit);
        map.push(index);
        lastWasSpace = false;
      }
    }
    index += cp.length;
  }

  return { folded: units.join(''), map: Uint32Array.from(map), original };
}

/** Code-unit length of the code point starting at `index` (1 or 2). */
function codePointLengthAt(text: string, index: number): number {
  const unit = text.charCodeAt(index);
  if (unit >= 0xd800 && unit <= 0xdbff && index + 1 < text.length) {
    const next = text.charCodeAt(index + 1);
    if (next >= 0xdc00 && next <= 0xdfff) return 2;
  }
  return 1;
}

/**
 * Translate a match found in folded space back to a range of the original
 * text (code units).
 * The range covers whole original code points: a hit on either folded
 * half of "ﬁ" spans the full ligature, and a hit ending on a collapsed
 * space extends only through the first whitespace char of the run (the
 * remainder is presentation, not match).
 */
export function toOriginalRange(
  folded: FoldedText,
  foldedStart: number,
  foldedLength: number,
): TextRange {
  const start = folded.map[foldedStart];
  const lastOriginal = folded.map[foldedStart + foldedLength - 1];
  const end = lastOriginal + codePointLengthAt(folded.original, lastOriginal);
  return { start, count: end - start };
}
