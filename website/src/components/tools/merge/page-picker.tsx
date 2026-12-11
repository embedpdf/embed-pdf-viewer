'use client';

import { Tick02Icon } from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import {
  useCallback,
  useEffect,
  useId,
  useMemo,
  useRef,
  useState,
  type FormEvent,
  type MouseEvent,
} from 'react';

import { toolEngine } from '../shared/engine';
import { usePageGrid, type GridSpacing } from '../shared/page-grid';
import { formatPageRanges, parsePageRanges } from '../shared/page-ranges';
import { openPageSource } from '../shared/page-source';

const range = (count: number) => Array.from({ length: count }, (_, index) => index);

/** The grid, in px: at least 92 px a page, with its number under it. */
const SPACING: GridSpacing = { minPageWidth: 92, gap: 12, padding: 12, labelHeight: 24 };

/**
 * The pages of one file, to choose which go into the merge. Every page is in until it's left
 * out, so nothing changes for someone who opens this and closes it again. A page is left out or
 * put back with a tap (Shift takes the pages between too), or the pages are typed, `1-3, 8`:
 * the quick way through a long file.
 *
 * A file can have hundreds of pages: the grid only makes and draws the pages in view
 * ({@link usePageGrid}).
 */
export function PagePicker({
  name,
  bytes,
  password,
  pageCount,
  pages,
  onChange,
  onDone,
}: {
  name: string;
  bytes: Uint8Array;
  password?: string;
  pageCount: number;
  /** The chosen pages, 0-based and in order; `null` for every page. */
  pages: readonly number[] | null;
  onChange: (pages: readonly number[] | null) => void;
  onDone: () => void;
}) {
  const chosen = useMemo(() => new Set(pages ?? range(pageCount)), [pages, pageCount]);
  const fieldId = useId();
  const lastTapped = useRef<number | null>(null);

  const loadSource = useCallback(
    () => toolEngine().then((engine) => openPageSource(engine, bytes, password)),
    [bytes, password],
  );
  const grid = usePageGrid({ pageCount, loadSource, spacing: SPACING });
  const { layout, measured, first, end, unavailable } = grid;

  // ── Choosing ────────────────────────────────────────────────────────────────────────────────
  // The typed pages follow the taps, except while they're being typed, and while what was typed
  // doesn't read as pages: it stays, next to the message, to be fixed.
  const written = formatPageRanges(pages ?? range(pageCount));
  const [typed, setTyped] = useState(written);
  const [typing, setTyping] = useState(false);
  const [typo, setTypo] = useState(false);
  useEffect(() => {
    if (!typing && !typo) setTyped(written);
  }, [written, typing, typo]);

  const choose = (next: Set<number>) => {
    setTypo(false);
    onChange(next.size === pageCount ? null : [...next].sort((left, right) => left - right));
  };

  const tap = (index: number, event: MouseEvent) => {
    const next = new Set(chosen);
    const keep = !chosen.has(index);
    const from = event.shiftKey && lastTapped.current !== null ? lastTapped.current : index;
    for (let page = Math.min(from, index); page <= Math.max(from, index); page++) {
      if (keep) next.add(page);
      else next.delete(page);
    }
    lastTapped.current = index;
    choose(next);
  };

  // What the field holds now, not what was last rendered: a paste can leave it in one go.
  const field = useRef<HTMLInputElement>(null);
  const applyTyped = () => {
    const parsed = parsePageRanges(field.current?.value ?? typed, pageCount);
    setTypo(parsed === null);
    if (parsed) choose(new Set(parsed));
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    applyTyped();
  };

  return (
    <div
      role="group"
      aria-label={`Pages of ${name}`}
      onKeyDown={(event) => {
        if (event.key === 'Escape') onDone();
      }}
      className="border-ep-border bg-ep-bg mt-3 rounded-xl border"
    >
      <div className="flex flex-col gap-3 p-3 min-[641px]:flex-row min-[641px]:items-center min-[641px]:justify-between">
        <p className="text-ep-ink m-0 font-sans text-sm">
          {pages
            ? 'Tap a page to leave it out or put it back, or type the pages you want.'
            : 'Every page is in. Tap a page to leave it out, or type the pages you want.'}
        </p>
        <form
          onSubmit={submit}
          className="flex min-w-0 items-center gap-2 min-[641px]:flex-shrink-0"
        >
          <label className="text-ep-ink font-sans text-sm font-semibold" htmlFor={fieldId}>
            Pages
          </label>
          <input
            ref={field}
            id={fieldId}
            type="text"
            inputMode="numeric"
            value={typed}
            placeholder="1-3, 8"
            aria-invalid={typo}
            onFocus={() => setTyping(true)}
            onChange={(event) => {
              setTyped(event.target.value);
              setTypo(false);
            }}
            onBlur={() => {
              applyTyped();
              setTyping(false);
            }}
            className={`h-9 w-full min-w-0 flex-1 rounded-lg border bg-white px-2.5 font-sans text-sm outline-none min-[641px]:w-[180px] min-[641px]:flex-none ${
              typo ? 'border-[#B42318]' : 'border-ep-border focus:border-ep-blue'
            }`}
          />
          <button
            type="button"
            onClick={() => choose(new Set(range(pageCount)))}
            className="text-ep-blue hover:bg-ep-mist h-9 rounded-lg px-2.5 font-sans text-sm font-bold"
          >
            All
          </button>
          <button
            type="button"
            onClick={() => choose(new Set())}
            className="text-ep-blue hover:bg-ep-mist h-9 rounded-lg px-2.5 font-sans text-sm font-bold"
          >
            None
          </button>
        </form>
      </div>
      {typo && (
        <p
          role="alert"
          className="m-0 px-3 pb-2 font-sans text-[13px] font-semibold text-[#B42318]"
        >
          Type page numbers from 1 to {pageCount}, like 1-3, 8.
        </p>
      )}
      {unavailable && (
        <p className="text-ep-soft m-0 px-3 pb-2 font-sans text-[13px]">
          The pages can’t be shown right now, but you can still choose them by number.
        </p>
      )}

      <div
        ref={grid.scroller}
        onScroll={grid.onScroll}
        className="h-[min(440px,60svh)] overflow-y-auto border-y border-[#E6EAF2] bg-white"
      >
        <div className="relative" style={{ height: measured ? layout.height : 0 }}>
          {range(end - first).map((offset) => {
            const index = first + offset;
            const on = chosen.has(index);
            const picture = grid.pictureOf(index);
            return (
              <button
                key={index}
                type="button"
                aria-pressed={on}
                aria-label={`Page ${index + 1}${on ? '' : ', left out'}`}
                onClick={(event) => tap(index, event)}
                style={grid.cellBox(index)}
                className="focus-visible:outline-ep-blue group absolute flex flex-col items-center gap-1.5 rounded-lg focus-visible:outline-2"
              >
                <span
                  className={`relative flex aspect-[3/4] w-full items-center justify-center overflow-hidden rounded-md border-2 bg-white transition-[opacity,border-color] ${
                    on
                      ? 'border-ep-blue shadow-[0_6px_16px_-10px_rgba(8,118,253,0.6)]'
                      : 'border-ep-border opacity-45 grayscale group-hover:opacity-70'
                  }`}
                >
                  {picture ? (
                    // eslint-disable-next-line @next/next/no-img-element -- a blob URL of a page the engine drew
                    <img src={picture} alt="" className="h-full w-full object-contain" />
                  ) : (
                    <span className="bg-ep-tint h-full w-full" />
                  )}
                  <span
                    className={`absolute right-1.5 top-1.5 inline-flex h-5 w-5 items-center justify-center rounded-full border-2 ${
                      on ? 'border-ep-blue bg-ep-blue text-white' : 'border-ep-faint bg-white'
                    }`}
                  >
                    {on && <HugeiconsIcon icon={Tick02Icon} size={12} strokeWidth={3} />}
                  </span>
                </span>
                <span
                  className={`font-sans text-xs font-semibold leading-[18px] ${on ? 'text-ep-navy' : 'text-ep-soft'}`}
                >
                  {index + 1}
                </span>
              </button>
            );
          })}
        </div>
      </div>

      <div className="flex items-center justify-between gap-3 p-3">
        <p className="text-ep-muted m-0 font-sans text-sm" aria-live="polite">
          <span className="text-ep-navy font-bold">{chosen.size}</span> of {pageCount} pages will be
          merged
        </p>
        <button
          type="button"
          onClick={onDone}
          className="bg-ep-navy inline-flex h-9 items-center rounded-lg px-4 font-sans text-sm font-bold text-white"
        >
          Done
        </button>
      </div>
    </div>
  );
}
