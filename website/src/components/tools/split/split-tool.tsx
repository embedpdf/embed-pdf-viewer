'use client';

import type { DocumentHandle } from '@embedpdf/engine';
import {
  Alert02Icon,
  Bookmark02Icon,
  CheckmarkCircle02Icon,
  Download04Icon,
  Files01Icon,
  Pdf02Icon,
  Scissor01Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import { useEffect, useId, useMemo, useRef, useState, type FormEvent, type ReactNode } from 'react';

import { loadSplit } from './load-split';
import {
  everyPages,
  formatParts,
  pagesLeftOut,
  partFileNames,
  partsFromStarts,
  toggleSeam,
  whole,
  zipFileName,
} from './parts';
import type { BookmarkStart } from './split';
import { SplitGrid } from './split-grid';
import { toolEngine } from '../shared/engine';
import { formatSize, pageCountLabel } from '../shared/files';
import { NextSteps } from '../shared/next-steps';
import { formatRange, readRanges, type PageRange } from '../shared/page-ranges';
import { savedFile, saveFile, type SavedFile } from '../shared/save-file';
import type { OpenFile } from '../shared/single-file';
import { TOOL_ANCHOR } from '../shared/tool-anchor';
import { zip } from '../shared/zip';

/** How the pages are split: where the user chose, every few pages, or at each bookmark. */
type Mode = 'custom' | 'every' | 'bookmarks';

interface Result {
  readonly files: readonly (SavedFile & { readonly pageCount: number })[];
  /** Every file in one zip, when there are several. */
  readonly zip: SavedFile | null;
}

type Phase =
  | { readonly kind: 'edit' }
  | { readonly kind: 'splitting'; readonly done: number; readonly total: number }
  | { readonly kind: 'done'; readonly result: Result };

const SECONDARY_BUTTON =
  'border-ep-border text-ep-navy hover:border-ep-blue hover:text-ep-blue focus-visible:outline-ep-blue inline-flex h-9 flex-shrink-0 items-center gap-2 rounded-[10px] border bg-white px-3 font-sans text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';

const plural = (count: number, one: string, other: string) =>
  `${count} ${count === 1 ? one : other}`;

/** Free the URLs a result holds. */
const revokeResult = (result: Result) => {
  result.files.forEach((file) => URL.revokeObjectURL(file.url));
  if (result.zip) URL.revokeObjectURL(result.zip.url);
};

/** One way to split, as a choice in a row: a radio the whole chip selects. */
function Choice({
  checked,
  onSelect,
  icon,
  disabled,
  children,
}: {
  checked: boolean;
  onSelect: () => void;
  icon: typeof Scissor01Icon;
  disabled: boolean;
  children: ReactNode;
}) {
  return (
    <label
      className={`focus-within:outline-ep-blue inline-flex h-10 cursor-pointer items-center gap-2 rounded-[10px] border px-3.5 font-sans text-sm font-bold transition-colors focus-within:outline-2 focus-within:outline-offset-2 ${
        checked
          ? 'border-ep-blue bg-ep-tint text-ep-blue'
          : 'border-ep-border text-ep-navy hover:border-ep-blue bg-white'
      } ${disabled ? 'pointer-events-none opacity-60' : ''}`}
    >
      <input
        type="radio"
        name="split-how"
        checked={checked}
        disabled={disabled}
        onChange={onSelect}
        className="sr-only"
      />
      <HugeiconsIcon icon={icon} size={17} strokeWidth={2.1} />
      {children}
    </label>
  );
}

/**
 * Split PDF: the pages in a grid, and scissors between them. A press on the scissors cuts there,
 * so the split is what the grid shows. The quick ways sit above it: every page or every few
 * pages, and each chapter when the file has bookmarks. The pages of each new PDF can be typed
 * too, which also leaves pages out. One button makes the PDFs; several download as one zip.
 */
export function SplitTool({ file }: { file: OpenFile & { readonly doc: DocumentHandle } }) {
  const { doc, pageCount } = file;
  const [mode, setMode] = useState<Mode>('custom');
  const [everyText, setEveryText] = useState('1');
  const [custom, setCustom] = useState<readonly PageRange[]>(() => whole(pageCount));
  const [starts, setStarts] = useState<readonly BookmarkStart[]>([]);
  const [phase, setPhase] = useState<Phase>({ kind: 'edit' });
  const [failure, setFailure] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');

  // The chapters, for splitting at each bookmark: read once, while the grid draws.
  useEffect(() => {
    let current = true;
    void loadSplit()
      .then(({ bookmarkStarts }) => bookmarkStarts(doc))
      .then((found) => {
        if (current) setStarts(found);
      })
      .catch(() => {});
    return () => {
      current = false;
    };
  }, [doc]);

  const every = Math.min(Math.max(1, Number.parseInt(everyText, 10) || 1), pageCount);
  const byBookmarks = useMemo(
    () =>
      partsFromStarts(
        starts.map((start) => start.page),
        pageCount,
      ),
    [starts, pageCount],
  );
  const hasBookmarks = byBookmarks.length >= 2;
  const parts = useMemo(
    () =>
      mode === 'every'
        ? everyPages(pageCount, every)
        : mode === 'bookmarks' && hasBookmarks
          ? byBookmarks
          : custom,
    [mode, pageCount, every, hasBookmarks, byBookmarks, custom],
  );
  const titles = useMemo(
    () =>
      mode === 'bookmarks'
        ? parts.map((part) => starts.find((start) => start.page === part.first)?.title ?? null)
        : [],
    [mode, parts, starts],
  );
  const leftOut = useMemo(() => pagesLeftOut(parts, pageCount), [parts, pageCount]);
  // One part of every page is the file as it is: nothing to split yet.
  const unsplit = parts.length === 1 && parts[0]!.first === 0 && parts[0]!.last === pageCount - 1;

  // Free what the last result holds when it goes, and when the page does.
  const resultRef = useRef<Result | null>(null);
  useEffect(() => {
    const previous = resultRef.current;
    resultRef.current = phase.kind === 'done' ? phase.result : null;
    if (previous && previous !== resultRef.current) revokeResult(previous);
  }, [phase]);
  useEffect(
    () => () => {
      if (resultRef.current) revokeResult(resultRef.current);
    },
    [],
  );

  // A step shorter than the last (the result after the grid) can leave the tool's top under the
  // sticky header: bring it back into view.
  const step = phase.kind === 'done' ? 'done' : 'edit';
  useEffect(() => {
    const tool = document.getElementById(TOOL_ANCHOR);
    if (!tool) return;
    const header = parseFloat(getComputedStyle(tool).scrollMarginTop) || 0;
    if (tool.getBoundingClientRect().top >= header) return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    tool.scrollIntoView({ block: 'start', behavior: reduced ? 'auto' : 'smooth' });
  }, [step]);

  // ── Choosing where ──────────────────────────────────────────────────────────────────────────
  // The typed pages follow the grid, except while they're being typed, and while what was typed
  // doesn't read as pages: it stays, next to the message, to be fixed.
  const written = formatParts(parts);
  const [typed, setTyped] = useState(written);
  const [typing, setTyping] = useState(false);
  const [typo, setTypo] = useState(false);
  useEffect(() => {
    if (!typing && !typo) setTyped(written);
  }, [written, typing, typo]);

  // A press on the scissors changes what the grid shows, whichever way made it, and from then on
  // the split is the user's own.
  const toggle = (after: number) => {
    const next = toggleSeam(parts, after);
    setCustom(next);
    setMode('custom');
    setTyping(false);
    setTypo(false);
    setAnnouncement(
      next.length > parts.length
        ? `Split after page ${after + 1}. ${plural(next.length, 'PDF', 'PDFs')}.`
        : `Pages ${after + 1} and ${after + 2} joined. ${plural(next.length, 'PDF', 'PDFs')}.`,
    );
  };

  const field = useRef<HTMLInputElement>(null);
  const fieldId = useId();
  const applyTyped = () => {
    const value = field.current?.value ?? typed;
    if (value.trim() === written) return;
    const ranges = readRanges(value, pageCount);
    if (!ranges || ranges.length === 0) {
      setTypo(true);
      return;
    }
    setTypo(false);
    setCustom(ranges);
    setMode('custom');
  };
  const submit = (event: FormEvent) => {
    event.preventDefault();
    applyTyped();
  };

  // ── Splitting ───────────────────────────────────────────────────────────────────────────────
  const splitting = phase.kind === 'splitting';
  const names = useMemo(() => partFileNames(file.name, parts, titles), [file.name, parts, titles]);

  const split = async () => {
    if (unsplit || splitting) return;
    setFailure(null);
    setPhase({ kind: 'splitting', done: 0, total: parts.length });
    try {
      const [{ splitPdf }, engine] = await Promise.all([loadSplit(), toolEngine()]);
      const made = await splitPdf(
        engine,
        doc,
        parts.map((range, index) => ({ range, name: names[index]!, title: titles[index] ?? null })),
        (done) => setPhase({ kind: 'splitting', done, total: parts.length }),
      );
      const files = made.map((made) => ({
        ...savedFile(made.bytes, made.name),
        pageCount: made.pageCount,
      }));
      const bundle =
        files.length > 1
          ? savedFile(
              zip(files.map((saved) => ({ name: saved.name, bytes: saved.bytes }))),
              zipFileName(file.name),
              'application/zip',
            )
          : null;
      setPhase({ kind: 'done', result: { files, zip: bundle } });
      const download = bundle ?? files[0]!;
      saveFile(download);
      setAnnouncement(`Done. ${download.name} is downloading.`);
    } catch (error) {
      console.error('Splitting failed', error);
      setPhase({ kind: 'edit' });
      setFailure('The PDF couldn’t be split. Try again, or choose fewer pages for each PDF.');
    }
  };

  const live = (
    <p aria-live="polite" className="sr-only">
      {announcement}
    </p>
  );

  if (phase.kind === 'done') {
    const { files, zip: bundle } = phase.result;
    const main = bundle ?? files[0]!;
    return (
      <div className="flex flex-col items-center px-2 py-[clamp(24px,4vw,40px)] text-center">
        {live}
        <span className="inline-flex h-16 w-16 items-center justify-center rounded-full bg-[#E8F7EE] text-[#15803D]">
          <HugeiconsIcon icon={CheckmarkCircle02Icon} size={34} strokeWidth={2} />
        </span>
        <h2 className="font-display text-ep-navy mb-2 mt-5 text-[clamp(24px,3vw,30px)] font-extrabold">
          {files.length > 1 ? `Your ${files.length} PDFs are ready` : 'Your PDF is ready'}
        </h2>
        <p className="text-ep-muted m-0 max-w-[540px] font-sans text-[15.5px] leading-[1.6]">
          {bundle ? (
            <>
              They’re together in <span className="text-ep-navy font-semibold">{bundle.name}</span>,{' '}
              {formatSize(bundle.size)}.
            </>
          ) : (
            <>
              <span className="text-ep-navy font-semibold">{main.name}</span>,{' '}
              {pageCountLabel(files[0]!.pageCount)}, {formatSize(main.size)}.
            </>
          )}{' '}
          It’s downloading now; if it didn’t start, press Download.
        </p>
        <div className="mt-7 flex flex-wrap justify-center gap-3">
          <button
            type="button"
            onClick={() => saveFile(main)}
            className="bg-ep-blue hover:bg-ep-blue600 focus-visible:outline-ep-blue inline-flex h-[50px] items-center gap-2.5 rounded-[10px] px-[22px] font-sans text-base font-bold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-[3px]"
          >
            <HugeiconsIcon icon={Download04Icon} size={20} strokeWidth={2.2} />
            {bundle ? 'Download all (.zip)' : 'Download'}
          </button>
        </div>
        {bundle && (
          <ul
            aria-label="The new PDFs"
            className="border-ep-border mt-7 flex max-h-[340px] w-full max-w-[640px] list-none flex-col overflow-y-auto rounded-2xl border bg-white p-0 text-left"
          >
            {files.map((saved) => (
              <li
                key={saved.name}
                className="border-ep-border flex items-center gap-3 border-b px-3.5 py-2.5 last:border-b-0"
              >
                <span className="bg-ep-mist text-ep-blue inline-flex h-9 w-9 flex-shrink-0 items-center justify-center rounded-lg">
                  <HugeiconsIcon icon={Pdf02Icon} size={19} strokeWidth={2} />
                </span>
                <span className="min-w-0 flex-1">
                  <span
                    className="text-ep-navy block truncate font-sans text-sm font-bold"
                    title={saved.name}
                  >
                    {saved.name}
                  </span>
                  <span className="text-ep-soft block font-sans text-[13px]">
                    {pageCountLabel(saved.pageCount)}, {formatSize(saved.size)}
                  </span>
                </span>
                <button
                  type="button"
                  onClick={() => saveFile(saved)}
                  aria-label={`Download ${saved.name}`}
                  className={SECONDARY_BUTTON}
                >
                  <HugeiconsIcon icon={Download04Icon} size={16} strokeWidth={2.2} />
                  <span className="max-[480px]:sr-only">Download</span>
                </button>
              </li>
            ))}
          </ul>
        )}
        <div className="text-ep-soft mt-6 flex flex-wrap justify-center gap-x-5 gap-y-2 font-sans text-sm">
          <button
            type="button"
            onClick={() => setPhase({ kind: 'edit' })}
            className="hover:text-ep-blue font-semibold underline-offset-2 hover:underline"
          >
            Change the split
          </button>
        </div>
        {!bundle && (
          <div className="mt-9">
            <NextSteps file={{ name: main.name, bytes: main.bytes }} from="pdf-split" />
          </div>
        )}
      </div>
    );
  }

  const hint = splitting
    ? null
    : unsplit
      ? 'Choose where to split first.'
      : leftOut > 0
        ? `${plural(leftOut, 'page is', 'pages are')} left out.`
        : null;

  const label = splitting
    ? `Splitting ${Math.min(phase.done + 1, phase.total)} of ${phase.total}…`
    : unsplit
      ? 'Split PDF'
      : parts.length === 1
        ? `Save ${parts[0]!.first === parts[0]!.last ? 'page' : 'pages'} ${formatRange(parts[0]!, '–')} as a PDF`
        : `Split into ${parts.length} PDFs`;

  const explanation =
    mode === 'every'
      ? every === 1
        ? 'Every page becomes a PDF of its own.'
        : `A new PDF starts every ${every} pages.`
      : mode === 'bookmarks'
        ? 'Each top-level bookmark starts a new PDF, named after it.'
        : unsplit
          ? 'Press the scissors between two pages to split there.'
          : 'Press the scissors between two pages to split there, or again to join them.';

  return (
    <div className="flex flex-col gap-4">
      {live}
      <div className="flex flex-col gap-3">
        <fieldset className="m-0 flex flex-wrap items-center gap-2 border-0 p-0">
          <legend className="sr-only">How to split</legend>
          <Choice
            checked={mode === 'custom'}
            onSelect={() => setMode('custom')}
            icon={Scissor01Icon}
            disabled={splitting}
          >
            Where I choose
          </Choice>
          <Choice
            checked={mode === 'every'}
            onSelect={() => setMode('every')}
            icon={Files01Icon}
            disabled={splitting}
          >
            Every
            <input
              type="number"
              inputMode="numeric"
              min={1}
              max={pageCount}
              value={everyText}
              aria-label="Pages in each PDF"
              onFocus={() => setMode('every')}
              onChange={(event) => {
                setEveryText(event.target.value);
                setMode('every');
              }}
              onBlur={() => setEveryText(String(every))}
              className="border-ep-border focus:border-ep-blue text-ep-navy h-7 w-12 rounded-md border bg-white px-1.5 text-center font-sans text-sm font-bold outline-none"
            />
            {every === 1 ? 'page' : 'pages'}
          </Choice>
          {hasBookmarks && (
            <Choice
              checked={mode === 'bookmarks'}
              onSelect={() => setMode('bookmarks')}
              icon={Bookmark02Icon}
              disabled={splitting}
            >
              At each bookmark
            </Choice>
          )}
        </fieldset>
        <p className="text-ep-muted m-0 font-sans text-sm">
          <span className="text-ep-navy font-bold">
            {unsplit ? 'Not split yet.' : `${plural(parts.length, 'PDF', 'PDFs')}.`}
          </span>{' '}
          {explanation}
        </p>
      </div>

      <SplitGrid
        doc={doc}
        pageCount={pageCount}
        parts={parts}
        titles={titles}
        disabled={splitting}
        onToggle={toggle}
      />

      <form onSubmit={submit} className="flex flex-col gap-1.5">
        <div className="flex flex-col gap-2 min-[641px]:flex-row min-[641px]:items-center">
          <label
            htmlFor={fieldId}
            className="text-ep-ink flex-shrink-0 font-sans text-sm font-semibold"
          >
            Pages in each PDF
          </label>
          <input
            ref={field}
            id={fieldId}
            type="text"
            inputMode="numeric"
            value={typed}
            disabled={splitting}
            placeholder="1-3, 4-8"
            aria-invalid={typo}
            aria-describedby={`${fieldId}-hint`}
            onFocus={() => setTyping(true)}
            onChange={(event) => {
              setTyped(event.target.value);
              setTypo(false);
            }}
            onBlur={() => {
              applyTyped();
              setTyping(false);
            }}
            className={`h-9 w-full min-w-0 flex-1 rounded-lg border bg-white px-2.5 font-sans text-sm outline-none ${
              typo ? 'border-[#B42318]' : 'border-ep-border focus:border-ep-blue'
            }`}
          />
        </div>
        {typo ? (
          <p
            role="alert"
            id={`${fieldId}-hint`}
            className="m-0 font-sans text-[13px] font-semibold text-[#B42318]"
          >
            Type page numbers from 1 to {pageCount}, one range for each PDF, like 1-3, 4-8.
          </p>
        ) : (
          <p id={`${fieldId}-hint`} className="text-ep-soft m-0 font-sans text-[13px]">
            Each range is one PDF. Pages you leave out aren’t in any of them.
          </p>
        )}
      </form>

      {/* Only the button and what it waits for stay in reach while the pages scroll. */}
      <div className="border-ep-border sticky bottom-0 z-[3] -mx-[clamp(14px,2.2vw,24px)] -mb-[clamp(14px,2.2vw,24px)] rounded-b-[22px] border-t bg-white/95 px-[clamp(14px,2.2vw,24px)] py-3.5 backdrop-blur">
        <div className="flex flex-col-reverse gap-2 min-[761px]:flex-row min-[761px]:items-center min-[761px]:justify-end min-[761px]:gap-4">
          {hint && (
            <p className="text-ep-soft m-0 font-sans text-[13px] leading-[1.45] min-[761px]:max-w-[460px] min-[761px]:text-right">
              {hint}
            </p>
          )}
          <button
            type="button"
            onClick={() => void split()}
            disabled={unsplit || splitting}
            className="bg-ep-blue hover:bg-ep-blue600 focus-visible:outline-ep-blue disabled:bg-ep-faint inline-flex h-[52px] flex-shrink-0 items-center justify-center gap-2.5 rounded-[10px] px-7 font-sans text-base font-bold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-[3px] disabled:cursor-not-allowed"
          >
            {splitting ? (
              <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
            ) : (
              <HugeiconsIcon icon={Scissor01Icon} size={19} strokeWidth={2.2} />
            )}
            {label}
          </button>
        </div>
        {failure && (
          <p
            role="alert"
            className="m-0 mt-3 flex items-start gap-2 font-sans text-sm text-[#B42318]"
          >
            <HugeiconsIcon
              icon={Alert02Icon}
              size={18}
              strokeWidth={2}
              className="mt-px flex-shrink-0"
            />
            {failure}
          </p>
        )}
      </div>
    </div>
  );
}
