/** A quarter turn clockwise, as many times as it was turned: what a page's rotation gains. */
export type Turn = 0 | 90 | 180 | 270;

/**
 * One page of the PDF being made, in its place: a page of one of the files (`source` 0 is the file
 * being organized, then each file added, in turn), or a blank page. `id` stays with the page as it
 * moves.
 */
export type Item =
  | {
      readonly kind: 'page';
      readonly id: string;
      readonly source: number;
      /** 0-based, in its file. */
      readonly page: number;
      readonly turn: Turn;
    }
  | { readonly kind: 'blank'; readonly id: string; readonly turn: Turn };

/** Every page of a file, in its order and as it is. */
export function fileItems(source: number, pageCount: number): Item[] {
  return Array.from({ length: pageCount }, (_, page) => ({
    kind: 'page' as const,
    id: `${source}:${page}`,
    source,
    page,
    turn: 0 as const,
  }));
}

/** A blank page; `n` makes its id one no other blank page has. */
export function blankItem(n: number): Item {
  return { kind: 'blank', id: `blank:${n}`, turn: 0 };
}

/** The key a page's picture is kept by: the same page from the same file has the same picture. */
export function pictureKey(item: Item): string | null {
  return item.kind === 'page' ? `${item.source}:${item.page}` : null;
}

/** The arrangement is still the file as it was: every page, in its order, none turned. */
export function isUnchanged(items: readonly Item[], pageCount: number): boolean {
  return (
    items.length === pageCount &&
    items.every(
      (item, index) =>
        item.kind === 'page' && item.source === 0 && item.page === index && item.turn === 0,
    )
  );
}

/** Two arrangements are the same pages, in the same order, turned the same way. */
export function sameArrangement(a: readonly Item[], b: readonly Item[]): boolean {
  return a.length === b.length && a.every((item, index) => item === b[index]);
}

/**
 * The pages named by `ids` go together, in their order, to `to`: an index among the pages as they
 * are now, from 0 (before the first) to `items.length` (after the last).
 */
export function moveItems(items: readonly Item[], ids: ReadonlySet<string>, to: number): Item[] {
  const moving = items.filter((item) => ids.has(item.id));
  if (moving.length === 0) return [...items];
  const staying = items.filter((item) => !ids.has(item.id));
  const before = items.slice(0, Math.max(0, to)).filter((item) => ids.has(item.id)).length;
  const at = Math.min(staying.length, Math.max(0, to - before));
  return [...staying.slice(0, at), ...moving, ...staying.slice(at)];
}

/**
 * The pages named by `ids` one step along: `step` places back (negative) or on (positive), as a
 * group that starts where the first of them is.
 */
export function moveItemsBy(
  items: readonly Item[],
  ids: ReadonlySet<string>,
  step: number,
): Item[] {
  const indices = items.flatMap((item, index) => (ids.has(item.id) ? [index] : []));
  if (indices.length === 0) return [...items];
  const first = indices[0]!;
  const last = indices[indices.length - 1]!;
  const to = step < 0 ? Math.max(0, first + step) : Math.min(items.length, last + 1 + step);
  return moveItems(items, ids, to);
}

/** The pages named by `ids` turned a quarter clockwise (90) or back (270). */
export function turnItems(items: readonly Item[], ids: ReadonlySet<string>, by: 90 | 270): Item[] {
  return items.map((item) =>
    ids.has(item.id) ? { ...item, turn: ((item.turn + by) % 360) as Turn } : item,
  );
}

/** Without the pages named by `ids`. */
export function removeItems(items: readonly Item[], ids: ReadonlySet<string>): Item[] {
  return items.filter((item) => !ids.has(item.id));
}

/** `added` put in at `at`, an index among the pages as they are now. */
export function insertItems(items: readonly Item[], added: readonly Item[], at: number): Item[] {
  const index = Math.min(items.length, Math.max(0, at));
  return [...items.slice(0, index), ...added, ...items.slice(index)];
}

/** Where new pages go: after the last page named by `ids`, or at the end when none is. */
export function insertionAfter(items: readonly Item[], ids: ReadonlySet<string>): number {
  for (let index = items.length - 1; index >= 0; index--) {
    if (ids.has(items[index]!.id)) return index + 1;
  }
  return items.length;
}

/** The page a blank page takes its size from: the nearest page before it, or else after it. */
export function blankNeighbour(items: readonly Item[], index: number): Item | null {
  for (let at = index - 1; at >= 0; at--) if (items[at]!.kind === 'page') return items[at]!;
  for (let at = index + 1; at < items.length; at++)
    if (items[at]!.kind === 'page') return items[at]!;
  return null;
}

/** Each file's pages that stay, 0-based and in their file's order. */
export function pagesUsed(items: readonly Item[]): Map<number, number[]> {
  const used = new Map<number, Set<number>>();
  for (const item of items) {
    if (item.kind !== 'page') continue;
    const pages = used.get(item.source) ?? new Set<number>();
    pages.add(item.page);
    used.set(item.source, pages);
  }
  return new Map(
    [...used].map(([source, pages]) => [source, [...pages].sort((a, b) => a - b)] as const),
  );
}

// ── Undo ──────────────────────────────────────────────────────────────────────────────────────

/** An arrangement with the ones before it, to undo to, and the ones undone, to redo. */
export interface History {
  readonly past: readonly (readonly Item[])[];
  readonly present: readonly Item[];
  readonly future: readonly (readonly Item[])[];
}

/** How many steps back undo goes. */
const UNDO_STEPS = 100;

export function historyOf(present: readonly Item[]): History {
  return { past: [], present, future: [] };
}

/** `next` becomes the arrangement; one that changes nothing isn't a step to undo. */
export function commit(history: History, next: readonly Item[]): History {
  if (sameArrangement(history.present, next)) return history;
  return {
    past: [...history.past, history.present].slice(-UNDO_STEPS),
    present: next,
    future: [],
  };
}

export function undo(history: History): History {
  const previous = history.past[history.past.length - 1];
  if (!previous) return history;
  return {
    past: history.past.slice(0, -1),
    present: previous,
    future: [history.present, ...history.future],
  };
}

export function redo(history: History): History {
  const [next, ...rest] = history.future;
  if (!next) return history;
  return { past: [...history.past, history.present], present: next, future: rest };
}
