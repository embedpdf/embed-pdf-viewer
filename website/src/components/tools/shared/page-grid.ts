'use client';

import {
  useCallback,
  useEffect,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type RefObject,
  type UIEvent,
} from 'react';

import type { PageSource, Thumbnail } from './page-source';

/** A page grid's spacing, in px. */
export interface GridSpacing {
  /** The narrowest a page may be. */
  readonly minPageWidth: number;
  /** Between two pages, across and down. */
  readonly gap: number;
  /** Around the pages. */
  readonly padding: number;
  /** Under each page: its number, and the space above it. */
  readonly labelHeight: number;
}

export interface GridLayout {
  readonly columns: number;
  readonly pageWidth: number;
  /** From the top of one row to the top of the next. */
  readonly rowStep: number;
  readonly height: number;
}

/** Where a page sits in the grid, in px from the grid's top left. */
export interface CellBox {
  readonly top: number;
  readonly left: number;
  readonly width: number;
}

/** Columns of at least `minPageWidth` that fill `width`, and the rows they make. */
export function gridLayout(width: number, pageCount: number, spacing: GridSpacing): GridLayout {
  const { minPageWidth, gap, padding, labelHeight } = spacing;
  const inner = Math.max(0, width - 2 * padding);
  const columns = Math.max(2, Math.floor((inner + gap) / (minPageWidth + gap)));
  const pageWidth = (inner - gap * (columns - 1)) / columns;
  const rowStep = (pageWidth * 4) / 3 + labelHeight + gap;
  const rows = Math.ceil(pageCount / columns);
  return { columns, pageWidth, rowStep, height: 2 * padding + rows * rowStep - gap };
}

/** Rows made beyond the ones in view, so a short scroll finds pages already there. */
const EXTRA_ROWS = 2;
/** The most pictures kept at once; the ones drawn longest ago, out of view, are freed first. */
const KEEP_PICTURES = 120;

export interface GridView {
  /** The scrolling box: give it a height, and `onScroll`. */
  readonly scroller: RefObject<HTMLDivElement>;
  readonly onScroll: (event: UIEvent<HTMLDivElement>) => void;
  readonly layout: GridLayout;
  /** The scroller has a width: until then, no page is placed. */
  readonly measured: boolean;
  /** The cells to make, `first` up to `end`: the ones in view, and a few rows around them. */
  readonly first: number;
  readonly end: number;
  readonly cellBox: (index: number) => CellBox;
}

/**
 * A scrolling grid of `count` pages that only makes the rows in view, and a few around them, so
 * it stays quick at hundreds of pages.
 */
export function useGridView({ count, spacing }: { count: number; spacing: GridSpacing }): GridView {
  const scroller = useRef<HTMLDivElement>(null);
  const [view, setView] = useState({ width: 0, height: 0, top: 0 });
  useLayoutEffect(() => {
    const element = scroller.current;
    if (!element) return;
    const measure = () =>
      setView((current) => ({
        ...current,
        width: element.clientWidth,
        height: element.clientHeight,
      }));
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(element);
    return () => observer.disconnect();
  }, []);

  const layout = gridLayout(view.width, count, spacing);
  const measured = view.width > 0;
  const { padding, gap } = spacing;
  const firstRow = Math.max(0, Math.floor((view.top - padding) / layout.rowStep) - EXTRA_ROWS);
  const lastRow = Math.floor((view.top + view.height - padding) / layout.rowStep) + EXTRA_ROWS;
  const first = measured ? Math.min(count, firstRow * layout.columns) : 0;
  const end = measured ? Math.min(count, (lastRow + 1) * layout.columns) : 0;

  const onScroll = useCallback((event: UIEvent<HTMLDivElement>) => {
    const top = event.currentTarget.scrollTop;
    setView((current) => (current.top === top ? current : { ...current, top }));
  }, []);

  const cellBox = (index: number): CellBox => ({
    top: padding + Math.floor(index / layout.columns) * layout.rowStep,
    left: padding + (index % layout.columns) * (layout.pageWidth + gap),
    width: layout.pageWidth,
  });

  return { scroller, onScroll, layout, measured, first, end, cellBox };
}

/** What a page that couldn't be drawn keeps: its placeholder, and no second try. */
const NOT_DRAWN: Thumbnail = { url: '', revoke: () => {} };

/**
 * Pictures of the pages named by `wanted`, drawn one at a time with `draw` and kept by name, so a
 * page that moves keeps its picture. Over {@link KEEP_PICTURES}, the pictures drawn longest ago
 * that aren't wanted are freed. A new `draw` starts over; `null` draws nothing yet.
 */
export function usePictures(
  wanted: readonly string[],
  draw: ((key: string) => Promise<Thumbnail | null>) | null,
): ReadonlyMap<string, string> {
  const [pictures, setPictures] = useState<ReadonlyMap<string, string>>(new Map());
  const drawn = useRef(new Map<string, Thumbnail>());
  const wantedNow = useRef(wanted);
  wantedNow.current = wanted;
  const drawNow = useRef(draw);
  const drawing = useRef(false);

  const run = useCallback(async () => {
    if (drawing.current) return;
    drawing.current = true;
    for (;;) {
      const current = drawNow.current;
      if (!current) break;
      const next = wantedNow.current.find((key) => !drawn.current.has(key));
      if (next === undefined) break;
      const picture = await current(next).catch(() => null);
      if (drawNow.current !== current) {
        // The pictures started over while this one was drawn: it belongs to no one.
        picture?.revoke();
        continue;
      }
      drawn.current.set(next, picture ?? NOT_DRAWN);
      if (picture) setPictures((shown) => new Map(shown).set(next, picture.url));
      freeOldPictures(drawn.current, new Set(wantedNow.current), setPictures);
    }
    drawing.current = false;
  }, []);

  useEffect(() => {
    drawNow.current = draw;
    const cache = drawn.current;
    void run();
    return () => {
      drawNow.current = null;
      cache.forEach((picture) => picture.revoke());
      cache.clear();
      setPictures(new Map());
    };
  }, [draw, run]);

  const wantedKey = wanted.join('\n');
  useEffect(() => {
    void run();
  }, [wantedKey, run]);

  return pictures;
}

function freeOldPictures(
  drawn: Map<string, Thumbnail>,
  wanted: ReadonlySet<string>,
  setPictures: (
    update: (shown: ReadonlyMap<string, string>) => ReadonlyMap<string, string>,
  ) => void,
) {
  let extra = drawn.size - KEEP_PICTURES;
  if (extra <= 0) return;
  const freed: string[] = [];
  // A map keeps the order things were put in: the first are the oldest.
  for (const [key, picture] of drawn) {
    if (extra <= 0) break;
    if (wanted.has(key)) continue;
    picture.revoke();
    drawn.delete(key);
    freed.push(key);
    extra--;
  }
  setPictures((shown) => {
    const next = new Map(shown);
    for (const key of freed) next.delete(key);
    return next;
  });
}

export interface PageGrid extends GridView {
  /** The picture of a page, once it's drawn. */
  readonly pictureOf: (index: number) => string | undefined;
  /** The file couldn't be opened for pictures: the pages show as placeholders. */
  readonly unavailable: boolean;
}

/**
 * A grid of a file's pages that stays quick at hundreds of pages: it only makes the rows in view
 * ({@link useGridView}), and draws pictures only for pages on screen, one at a time, while
 * `loadSource`'s file stays open ({@link usePictures}). A new `loadSource` starts over, so the
 * caller keeps it stable.
 */
export function usePageGrid({
  pageCount,
  loadSource,
  spacing,
}: {
  pageCount: number;
  loadSource: () => Promise<PageSource>;
  spacing: GridSpacing;
}): PageGrid {
  const view = useGridView({ count: pageCount, spacing });
  const [source, setSource] = useState<PageSource | null>(null);
  const [unavailable, setUnavailable] = useState(false);
  useEffect(() => {
    let closed = false;
    let opened: PageSource | null = null;
    void loadSource()
      .then((ready) => {
        if (closed) return void ready.close();
        opened = ready;
        setSource(ready);
      })
      .catch(() => setUnavailable(true));
    return () => {
      closed = true;
      setSource(null);
      void opened?.close();
    };
  }, [loadSource]);

  const draw = useMemo(
    () => (source ? (key: string) => source.thumbnail(Number(key)) : null),
    [source],
  );
  const wanted = useMemo(
    () => Array.from({ length: view.end - view.first }, (_, offset) => String(view.first + offset)),
    [view.first, view.end],
  );
  const pictures = usePictures(wanted, draw);
  const pictureOf = (index: number) => pictures.get(String(index));

  return { ...view, pictureOf, unavailable };
}
