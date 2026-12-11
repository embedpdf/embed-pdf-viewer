'use client';

import type { DocumentHandle } from '@embedpdf/engine';
import { Scissor01Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import { useCallback, useMemo } from 'react';

import { partOfEachPage, seamAt } from './parts';
import { usePageGrid, type GridSpacing } from '../shared/page-grid';
import type { PageRange } from '../shared/page-ranges';
import { pageSourceOf } from '../shared/page-source';

/** Wide gaps: the scissors between two pages sit in them. */
const SPACING: GridSpacing = { minPageWidth: 104, gap: 28, padding: 28, labelHeight: 24 };
/** The scissors button, in px. */
const SEAM = 26;

/** The parts take turns in the brand's blue and purple, so where one ends shows at a glance. */
const PART_STYLES = [
  {
    frame: 'border-ep-blue shadow-[0_6px_16px_-10px_rgba(8,118,253,0.6)]',
    badge: 'bg-ep-blue',
    line: 'bg-ep-blue',
  },
  {
    frame: 'border-ep-purple shadow-[0_6px_16px_-10px_rgba(151,71,255,0.6)]',
    badge: 'bg-ep-purple',
    line: 'bg-ep-purple',
  },
] as const;

const range = (count: number) => Array.from({ length: count }, (_, index) => index);

/**
 * The pages of the file, with where they're split. Once split, each part's pages are framed in its
 * color and its first page says which PDF it starts, by number or by its bookmark's title. Between
 * two pages sit scissors: a press cuts there, or joins two parts again. Pages in no part are
 * faded. The grid only makes and draws the pages in view ({@link usePageGrid}), so a long file
 * stays quick.
 */
export function SplitGrid({
  doc,
  pageCount,
  parts,
  titles,
  disabled,
  onToggle,
}: {
  doc: DocumentHandle;
  pageCount: number;
  parts: readonly PageRange[];
  /** Each part's title, a bookmark's, shown where it starts in place of its number. */
  titles: readonly (string | null)[];
  disabled: boolean;
  /** Cut between page `after` and the next, or join the parts that meet there. */
  onToggle: (after: number) => void;
}) {
  // The tool keeps the document open, so the grid draws from it and leaves it open.
  const loadSource = useCallback(() => pageSourceOf(doc, false), [doc]);
  const grid = usePageGrid({ pageCount, loadSource, spacing: SPACING });
  const { layout, measured, first, end } = grid;
  const owners = useMemo(() => partOfEachPage(parts, pageCount), [parts, pageCount]);
  const pictureHeight = (layout.pageWidth * 4) / 3;
  // One part of every page is the file as it is: no colors until there's something to tell apart.
  const split = !(parts.length === 1 && parts[0]!.first === 0 && parts[0]!.last === pageCount - 1);

  return (
    <div
      ref={grid.scroller}
      onScroll={grid.onScroll}
      className="border-ep-border h-[min(560px,62svh)] min-h-[320px] overflow-y-auto rounded-2xl border bg-white"
    >
      <div className="relative" style={{ height: measured ? layout.height : 0 }}>
        {range(end - first).map((offset) => {
          const index = first + offset;
          const owner = owners[index]!;
          const style = owner >= 0 ? PART_STYLES[owner % 2]! : null;
          const starts = split && owner >= 0 && (index === 0 || owners[index - 1] !== owner);
          const title = owner >= 0 ? titles[owner] : null;
          const picture = grid.pictureOf(index);
          const box = grid.cellBox(index);
          const seam = index < pageCount - 1 ? seamAt(parts, index) : 'none';
          const seamLeft = box.left + box.width + SPACING.gap / 2;
          return (
            <div key={index}>
              <div
                className="absolute flex flex-col items-center gap-1.5"
                style={box}
                aria-label={
                  owner < 0
                    ? `Page ${index + 1}, left out`
                    : split
                      ? `Page ${index + 1}, in PDF ${owner + 1}`
                      : `Page ${index + 1}`
                }
                role="img"
              >
                <span
                  className={`relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-md border-2 bg-white transition-[opacity,border-color] ${
                    !style
                      ? 'border-ep-border opacity-45 grayscale'
                      : split
                        ? style.frame
                        : 'border-ep-border'
                  }`}
                >
                  {picture ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a blob URL of a page the engine drew
                    <img src={picture} alt="" className="h-full w-full object-contain" />
                  ) : (
                    <span className="bg-ep-tint h-full w-full" />
                  )}
                  {starts && style && (
                    <span
                      title={title ?? undefined}
                      className={`absolute left-1.5 top-1.5 max-w-[calc(100%-12px)] truncate rounded-full px-2 py-0.5 font-sans text-[11px] font-bold leading-4 text-white ${style.badge}`}
                    >
                      {title || `PDF ${owner + 1}`}
                    </span>
                  )}
                </span>
                <span
                  className={`font-sans text-xs font-semibold leading-[18px] ${style ? 'text-ep-navy' : 'text-ep-soft'}`}
                >
                  {index + 1}
                </span>
              </div>
              {seam === 'cut' && (
                <span
                  aria-hidden
                  className="bg-ep-navy absolute w-0.5 rounded-full"
                  style={{
                    left: seamLeft - 1,
                    top: box.top - 6,
                    height: pictureHeight + 12,
                  }}
                />
              )}
              {seam !== 'none' && (
                <button
                  type="button"
                  disabled={disabled}
                  aria-pressed={seam === 'cut'}
                  aria-label={
                    seam === 'cut'
                      ? `Join pages ${index + 1} and ${index + 2} again`
                      : `Split after page ${index + 1}`
                  }
                  title={seam === 'cut' ? 'Join these pages again' : 'Split here'}
                  onClick={() => onToggle(index)}
                  className={`focus-visible:outline-ep-blue absolute z-[1] inline-flex items-center justify-center rounded-full border transition-[background-color,border-color,color,opacity] focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed ${
                    seam === 'cut'
                      ? 'bg-ep-navy border-ep-navy hover:bg-ep-blue hover:border-ep-blue text-white'
                      : 'border-ep-mistDeep text-ep-faint hover:border-ep-blue hover:text-ep-blue hover:bg-ep-tint bg-white'
                  }`}
                  style={{
                    width: SEAM,
                    height: SEAM,
                    left: seamLeft - SEAM / 2,
                    top: box.top + pictureHeight / 2 - SEAM / 2,
                  }}
                >
                  <HugeiconsIcon icon={Scissor01Icon} size={14} strokeWidth={2.2} />
                </button>
              )}
            </div>
          );
        })}
      </div>
    </div>
  );
}
