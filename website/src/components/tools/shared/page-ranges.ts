/**
 * Pages as people write them, `1-3, 8`: read from what they type and written back. Page numbers
 * count from 1 here and from 0 in the code. No engine and no DOM, so they're tested on their own.
 */

/** Pages `first` to `last`, 0-based, both in. */
export interface PageRange {
  readonly first: number;
  readonly last: number;
}

/** `1-3`, or `4` for one page. `dash` joins a range: a hyphen to type, an en dash for a label. */
export function formatRange({ first, last }: PageRange, dash = '-'): string {
  return last > first ? `${first + 1}${dash}${last + 1}` : `${first + 1}`;
}

/** Pages, 0-based and in order, as people write them: `1-3, 8`. */
export function formatPageRanges(pages: readonly number[], dash = '-'): string {
  const ranges: string[] = [];
  for (let index = 0; index < pages.length; index++) {
    const first = pages[index]!;
    let last = first;
    while (pages[index + 1] === last + 1) last = pages[++index]!;
    ranges.push(formatRange({ first, last }, dash));
  }
  return ranges.join(', ');
}

/**
 * The ranges typed as `1-3, 8`, 0-based, in the order they were typed. Forgiving where intent is
 * clear: spaces, en dashes, a backwards range (`5-3`), an open end (`10-` to the last page, `-3`
 * from the first), and a range running past the end, which stops at the last page. `null` when it
 * doesn't read as pages of this file: a word, a zero, or a page past the end.
 */
export function readRanges(text: string, pageCount: number): PageRange[] | null {
  const tokens = text
    .replace(/\s*[-–—]\s*/g, '-')
    .split(/[\s,;]+/)
    .filter(Boolean);
  const ranges: PageRange[] = [];
  for (const token of tokens) {
    const match = /^(\d*)(-?)(\d*)$/.exec(token);
    if (!match || (!match[1] && !match[3])) return null;
    const [, from, dash, to] = match;
    const start = from ? Number(from) : 1;
    const end = dash ? (to ? Number(to) : pageCount) : start;
    const low = Math.min(start, end);
    const high = Math.min(Math.max(start, end), pageCount);
    if (low < 1 || low > pageCount) return null;
    ranges.push({ first: low - 1, last: high - 1 });
  }
  return ranges;
}

/** The pages typed as `1-3, 8`, 0-based, in order and once each; `null` as {@link readRanges}. */
export function parsePageRanges(text: string, pageCount: number): number[] | null {
  const ranges = readRanges(text, pageCount);
  if (!ranges) return null;
  const pages = new Set<number>();
  for (const { first, last } of ranges) {
    for (let page = first; page <= last; page++) pages.add(page);
  }
  return [...pages].sort((left, right) => left - right);
}
