/**
 * The merge tool's plain helpers: the order of the files, and what the merged file is called. No
 * engine and no DOM, so they're tested on their own.
 */

import { baseName, fileNameSafe } from '../shared/files';

/**
 * The name the merged file is saved under, from what the user typed: always one `.pdf`, and
 * nothing a file system refuses. Empty falls back to `merged.pdf`.
 */
export function outputFileName(typed: string): string {
  const cleaned = baseName(fileNameSafe(typed));
  return `${cleaned === 'Untitled' ? 'merged' : cleaned}.pdf`;
}

/** Files in name order the way people number them: `scan 2` before `scan 10`. */
export function sortByName<T extends { readonly name: string }>(files: readonly T[]): T[] {
  const collator = new Intl.Collator(undefined, { numeric: true, sensitivity: 'base' });
  return [...files].sort((left, right) => collator.compare(left.name, right.name));
}

/** `items` with the one at `from` moved to `to`. */
export function moveItem<T>(items: readonly T[], from: number, to: number): T[] {
  const next = [...items];
  const [moved] = next.splice(from, 1);
  if (moved === undefined) return next;
  next.splice(Math.max(0, Math.min(to, next.length)), 0, moved);
  return next;
}
