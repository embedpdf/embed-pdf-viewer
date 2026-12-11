/**
 * The split tool's plain helpers: which pages go into each new PDF, where two of them meet, and
 * what each is called. No engine and no DOM, so they're tested on their own.
 *
 * A split is a list of parts, each a run of pages that becomes one PDF, in order. The quick ways
 * (every page, every few pages, at each bookmark) make parts that follow each other and hold every
 * page. Typed pages can do more: leave pages out, or put a page in two parts.
 */

import { baseName, fileNameSafe } from '../shared/files';
import { formatRange, type PageRange } from '../shared/page-ranges';
import { uniqueName } from '../shared/zip';

/** The whole file as one part: nothing split yet. */
export const whole = (pageCount: number): PageRange[] => [{ first: 0, last: pageCount - 1 }];

/** A new part every `size` pages: `1-2, 3-4, 5`. */
export function everyPages(pageCount: number, size: number): PageRange[] {
  const step = Math.max(1, Math.floor(size));
  const parts: PageRange[] = [];
  for (let first = 0; first < pageCount; first += step) {
    parts.push({ first, last: Math.min(first + step, pageCount) - 1 });
  }
  return parts;
}

/**
 * Parts that start at each of `starts` (0-based, in any order) and run to the next. The pages
 * before the first start, a cover or a table of contents, are a part of their own.
 */
export function partsFromStarts(starts: readonly number[], pageCount: number): PageRange[] {
  const firsts = [...new Set([0, ...starts])]
    .filter((page) => page >= 0 && page < pageCount)
    .sort((left, right) => left - right);
  return firsts.map((first, index) => ({
    first,
    last: (firsts[index + 1] ?? pageCount) - 1,
  }));
}

/**
 * Where page `after` meets the page after it:
 * - `joined`: both are in one part, so a cut can go between them;
 * - `cut`: a part ends at `after` and the next part starts right after it, so they can be joined;
 * - `none`: neither, around a page left out or parts that overlap.
 */
export type Seam = 'joined' | 'cut' | 'none';

export function seamAt(parts: readonly PageRange[], after: number): Seam {
  const index = parts.findIndex((part) => part.first <= after && after < part.last);
  if (index >= 0) return 'joined';
  const ending = parts.findIndex(
    (part, position) => part.last === after && parts[position + 1]?.first === after + 1,
  );
  return ending >= 0 ? 'cut' : 'none';
}

/** Cut between page `after` and the next, or join the two parts that meet there. */
export function toggleSeam(parts: readonly PageRange[], after: number): PageRange[] {
  const inside = parts.findIndex((part) => part.first <= after && after < part.last);
  if (inside >= 0) {
    const part = parts[inside]!;
    return [
      ...parts.slice(0, inside),
      { first: part.first, last: after },
      { first: after + 1, last: part.last },
      ...parts.slice(inside + 1),
    ];
  }
  const ending = parts.findIndex(
    (part, position) => part.last === after && parts[position + 1]?.first === after + 1,
  );
  if (ending < 0) return [...parts];
  return [
    ...parts.slice(0, ending),
    { first: parts[ending]!.first, last: parts[ending + 1]!.last },
    ...parts.slice(ending + 2),
  ];
}

/** For each page, the first part it's in, or -1 for a page left out. */
export function partOfEachPage(parts: readonly PageRange[], pageCount: number): Int32Array {
  const owner = new Int32Array(pageCount).fill(-1);
  parts.forEach((part, index) => {
    for (let page = part.first; page <= Math.min(part.last, pageCount - 1); page++) {
      if (owner[page] === -1) owner[page] = index;
    }
  });
  return owner;
}

/** How many pages are in no part. */
export function pagesLeftOut(parts: readonly PageRange[], pageCount: number): number {
  return partOfEachPage(parts, pageCount).filter((owner) => owner === -1).length;
}

/** The parts the way they're typed: `1-3, 4-8, 9`. */
export const formatParts = (parts: readonly PageRange[]): string =>
  parts.map((part) => formatRange(part)).join(', ');

/** The longest a bookmark's title gets in a file name. */
const TITLE_LENGTH = 80;

/**
 * What each part is saved as. A part is named after the file and its pages, `report-4-8.pdf`, or
 * after its bookmark, `report - Methods.pdf`. Each name is used once.
 */
export function partFileNames(
  fileName: string,
  parts: readonly PageRange[],
  titles: readonly (string | null)[] = [],
): string[] {
  const base = baseName(fileNameSafe(fileName));
  const taken = new Set<string>();
  return parts.map((part, index) => {
    const title = fileNameSafe(titles[index] ?? '')
      .slice(0, TITLE_LENGTH)
      .trim();
    const name = uniqueName(
      title ? `${base} - ${title}.pdf` : `${base}-${formatRange(part)}.pdf`,
      taken,
    );
    taken.add(name);
    return name;
  });
}

/** The zip that holds every part: `report-split.zip`. */
export const zipFileName = (fileName: string): string =>
  `${baseName(fileNameSafe(fileName))}-split.zip`;
