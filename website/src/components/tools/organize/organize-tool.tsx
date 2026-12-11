'use client';

import type { DocumentHandle } from '@embedpdf/engine';
import {
  Alert02Icon,
  CheckmarkCircle02Icon,
  Delete02Icon,
  Download04Icon,
  FileAddIcon,
  FileEmpty02Icon,
  RedoIcon,
  RotateCcwSquareIcon,
  RotateCwSquareIcon,
  UndoIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import { useCallback, useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';

import {
  blankItem,
  commit,
  fileItems,
  historyOf,
  insertionAfter,
  insertItems,
  isUnchanged,
  moveItems,
  moveItemsBy,
  pictureKey,
  redo,
  removeItems,
  sameArrangement,
  turnItems,
  undo,
  type History,
  type Item,
} from './arrangement';
import { loadOrganize } from './load-organize';
import { ORGANIZE_SPACING, OrganizeGrid } from './organize-grid';
import { DropOverlay, useFilePicker, useWindowFileDrop } from '../shared/drop-zone';
import { toolEngine } from '../shared/engine';
import { looksLikePdf } from '../shared/files';
import { NextSteps } from '../shared/next-steps';
import { useGridView, usePictures } from '../shared/page-grid';
import { pageSourceOf, type PageSource } from '../shared/page-source';
import { saveBytes } from '../shared/save-file';
import type { OpenFile } from '../shared/single-file';
import { UnlockForm } from '../shared/unlock-form';

/** The engine side of opening an added file, loaded with the engine. */
const loadOpenPdf = () => import('../shared/open-pdf');

/** A PDF whose pages were added: open while the tool is, to draw its pages and copy them. */
interface AddedFile {
  readonly name: string;
  readonly doc: DocumentHandle;
}

/** An added PDF that waits for its password, and the files chosen with it, still to add. */
interface Locked {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly incorrect: boolean;
  readonly trying: boolean;
  readonly rest: readonly File[];
}

const TOOL_BUTTON =
  'border-ep-border text-ep-navy hover:border-ep-blue hover:text-ep-blue focus-visible:outline-ep-blue disabled:hover:border-ep-border disabled:hover:text-ep-navy inline-flex h-10 flex-shrink-0 items-center justify-center gap-2 rounded-[10px] border bg-white px-3 font-sans text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed disabled:opacity-45';

const plural = (count: number, one: string, other: string) =>
  `${count} ${count === 1 ? one : other}`;

/** A button of the toolbar: its icon, and its name where there's room for it. */
function ToolButton({
  icon,
  label,
  description,
  shortcut,
  disabled,
  onClick,
  wide = false,
}: {
  icon: typeof UndoIcon;
  label: string;
  /** What it does, for a screen reader and the tooltip, when the label alone doesn't say. */
  description?: string;
  shortcut?: string;
  disabled?: boolean;
  onClick: () => void;
  /** Shows its name on a phone too. */
  wide?: boolean;
}) {
  const title = [description ?? label, shortcut && `(${shortcut})`].filter(Boolean).join(' ');
  return (
    <button
      type="button"
      onClick={onClick}
      disabled={disabled}
      aria-label={description ?? label}
      aria-keyshortcuts={shortcut}
      title={title}
      className={TOOL_BUTTON}
    >
      <HugeiconsIcon icon={icon} size={18} strokeWidth={2.1} />
      <span className={wide ? '' : 'max-[640px]:sr-only'}>{label}</span>
    </button>
  );
}

/**
 * Organize PDF: the pages in a grid, to drag into a new order, rotate, delete, and add to, with
 * pages from other PDFs or blank pages. Every change can be undone; nothing changes in the file
 * until Save and download, which writes a new copy with the file's name. The grid works the same
 * with a mouse, a finger (hold a page to pick it up) and the keyboard.
 */
export function OrganizeTool({ file }: { file: OpenFile & { readonly doc: DocumentHandle } }) {
  const [history, setHistory] = useState<History>(() => historyOf(fileItems(0, file.pageCount)));
  const items = history.present;
  const [chosen, setChosen] = useState<ReadonlySet<string>>(() => new Set());
  const anchor = useRef<string | null>(null);
  const [added, setAdded] = useState<readonly AddedFile[]>([]);
  const [locked, setLocked] = useState<Locked | null>(null);
  const [saving, setSaving] = useState(false);
  const [saved, setSaved] = useState<Uint8Array | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [announcement, setAnnouncement] = useState('');
  const say = (text: string) => setAnnouncement(text);

  // The selection, without pages an undo or a delete took away.
  const selected = useMemo(() => {
    const present = new Set(items.map((item) => item.id));
    return new Set([...chosen].filter((id) => present.has(id)));
  }, [chosen, items]);
  const latest = useRef({ items, selected });
  latest.current = { items, selected };

  const change = useCallback((next: (items: readonly Item[]) => readonly Item[]) => {
    setHistory((current) => commit(current, next(current.present)));
    setSaved(null);
    setProblem(null);
  }, []);

  // ── Pictures ────────────────────────────────────────────────────────────────────────────────
  // One source of pictures for each file, by its number: the file itself, then each one added.
  const sources = useRef<(PageSource | null)[]>([]);
  const [ready, setReady] = useState(false);
  useEffect(() => {
    let current = true;
    void pageSourceOf(file.doc, false).then((source) => {
      if (!current) return;
      sources.current[0] = source;
      setReady(true);
    });
    return () => {
      current = false;
    };
  }, [file.doc]);
  // The added files are this tool's: they close with it.
  useEffect(
    () => () => {
      sources.current.slice(1).forEach((source) => void source?.close());
    },
    [],
  );

  const grid = useGridView({ count: items.length, spacing: ORGANIZE_SPACING });
  const draw = useCallback((key: string) => {
    const [source, page] = key.split(':').map(Number);
    return sources.current[source!]?.thumbnail(page!) ?? Promise.resolve(null);
  }, []);
  const wanted = useMemo(
    () =>
      items.slice(grid.first, grid.end).flatMap((item) => {
        const key = pictureKey(item);
        return key ? [key] : [];
      }),
    [items, grid.first, grid.end],
  );
  const pictures = usePictures(wanted, ready ? draw : null);
  const pictureOf = useCallback(
    (item: Item) => {
      const key = pictureKey(item);
      return key ? pictures.get(key) : undefined;
    },
    [pictures],
  );
  const originOf = useCallback(
    (item: Item) =>
      item.kind === 'page' && item.source > 0 ? (added[item.source - 1]?.name ?? null) : null,
    [added],
  );

  const [focusPage, setFocusPage] = useState<string | null>(null);
  useEffect(() => {
    if (!focusPage) return;
    setFocusPage(null);
    grid.scroller.current
      ?.querySelector<HTMLElement>(`[data-page-id="${CSS.escape(focusPage)}"]`)
      ?.focus();
  }, [focusPage, grid.scroller]);

  // New pages are brought into view once they're placed.
  const [reveal, setReveal] = useState<string | null>(null);
  useEffect(() => {
    if (!reveal) return;
    setReveal(null);
    const scroller = grid.scroller.current;
    const index = items.findIndex((item) => item.id === reveal);
    if (!scroller || index < 0) return;
    const box = grid.cellBox(index);
    const height = (grid.layout.pageWidth * 4) / 3;
    if (
      box.top >= scroller.scrollTop &&
      box.top + height <= scroller.scrollTop + scroller.clientHeight
    )
      return;
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)').matches;
    scroller.scrollTo({
      top: box.top - ORGANIZE_SPACING.padding,
      behavior: reduced ? 'auto' : 'smooth',
    });
  }, [reveal, items, grid]);

  // ── Changes ─────────────────────────────────────────────────────────────────────────────────
  // Each click builds on the selection as it is by then, so quick clicks all count.
  const select = (id: string, range: boolean) => {
    const from = anchor.current;
    const now = latest.current.items;
    const a = range && from ? now.findIndex((item) => item.id === from) : -1;
    const b = now.findIndex((item) => item.id === id);
    if (a >= 0 && b >= 0) {
      const span = now.slice(Math.min(a, b), Math.max(a, b) + 1).map((item) => item.id);
      setChosen((current) => new Set([...current, ...span]));
      return;
    }
    anchor.current = id;
    setChosen((current) => {
      const next = new Set(current);
      if (next.has(id)) next.delete(id);
      else next.add(id);
      return next;
    });
  };
  const selectAll = () => setChosen(new Set(items.map((item) => item.id)));
  const clearSelection = () => setChosen(new Set());

  // Rotate turns the selected pages, or every page when none is selected.
  const turnTargets = selected.size > 0 ? selected : new Set(items.map((item) => item.id));
  const turn = (by: 90 | 270) => {
    change((now) => turnItems(now, turnTargets, by));
    say(
      `${selected.size > 0 ? plural(selected.size, 'page', 'pages') : 'Every page'} turned ${
        by === 90 ? 'right' : 'left'
      }.`,
    );
  };
  const turnOne = (id: string) => {
    change((now) => turnItems(now, new Set([id]), 90));
    say('Page turned right.');
  };

  const canRemove = selected.size > 0 && selected.size < items.length;
  const remove = (ids: ReadonlySet<string>) => {
    if (ids.size === 0 || ids.size >= items.length) return;
    // The focus goes to the page that takes the first deleted page's place, not to nowhere.
    const first = items.findIndex((item) => ids.has(item.id));
    const left = removeItems(items, ids);
    setFocusPage(left[Math.min(first, left.length - 1)]?.id ?? null);
    change((now) => removeItems(now, ids));
    setChosen(new Set());
    say(
      `${plural(ids.size, 'page', 'pages')} deleted. Undo brings ${ids.size === 1 ? 'it' : 'them'} back.`,
    );
  };

  const move = (ids: ReadonlySet<string>, to: number) => {
    // A page let go where it was isn't a move.
    if (sameArrangement(moveItems(latest.current.items, ids, to), latest.current.items)) return;
    change((now) => moveItems(now, ids, to));
    say(`${plural(ids.size, 'page', 'pages')} moved.`);
  };

  const blanks = useRef(0);
  const addBlank = () => {
    const blank = blankItem(++blanks.current);
    change((now) => insertItems(now, [blank], insertionAfter(now, latest.current.selected)));
    setChosen(new Set([blank.id]));
    setReveal(blank.id);
    say('Blank page added.');
  };

  /** Add an open PDF's pages after the selection, or at the end, and select them. */
  const addPages = async (name: string, doc: DocumentHandle) => {
    const source = await pageSourceOf(doc, true);
    const number = sources.current.length || 1;
    sources.current[number] = source;
    setAdded((current) => {
      const next = [...current];
      next[number - 1] = { name, doc };
      return next;
    });
    const pages = fileItems(number, source.pageCount);
    change((now) => insertItems(now, pages, insertionAfter(now, latest.current.selected)));
    setChosen(new Set(pages.map((page) => page.id)));
    setReveal(pages[0]!.id);
    say(`${plural(pages.length, 'page', 'pages')} added from ${name}.`);
  };

  /** Open the chosen files one by one and add their pages; one with a password waits for it. */
  const addFiles = async (files: readonly File[], password?: string, first?: Locked) => {
    const [{ openPdf }, engine] = await Promise.all([loadOpenPdf(), toolEngine()]);
    const queue: { name: string; bytes: Uint8Array }[] = [];
    if (first) queue.push({ name: first.name, bytes: first.bytes });
    for (const each of files) {
      queue.push({ name: each.name, bytes: new Uint8Array(await each.arrayBuffer()) });
    }
    for (const [index, { name, bytes }] of queue.entries()) {
      if (!looksLikePdf(bytes)) {
        setProblem(`${name} isn’t a PDF, so its pages couldn’t be added.`);
        continue;
      }
      const opened = await openPdf(engine, bytes, index === 0 ? password : undefined);
      if (opened.kind === 'ready') {
        await addPages(name, opened.doc);
      } else if (opened.kind === 'locked') {
        const rest = files.slice(first ? index : index + 1);
        setLocked({ name, bytes, incorrect: opened.incorrect, trying: false, rest });
        return;
      } else {
        setProblem(`${name} can’t be opened, so its pages couldn’t be added. It may be damaged.`);
      }
    }
    setLocked(null);
  };
  const picker = useFilePicker((files) => void addFiles(files));
  const dragging = useWindowFileDrop((files) => void addFiles(files), !saving);
  const unlock = (password: string) => {
    if (!locked) return;
    setLocked({ ...locked, trying: true });
    void addFiles(locked.rest, password, locked);
  };

  const canUndo = history.past.length > 0;
  const canRedo = history.future.length > 0;
  const undoChange = () => {
    if (!canUndo) return;
    setHistory(undo);
    setSaved(null);
    say('Undone.');
  };
  const redoChange = () => {
    if (!canRedo) return;
    setHistory(redo);
    setSaved(null);
    say('Redone.');
  };

  // Undo and redo work anywhere on the page, except in a text field, which has its own.
  const undoKeys = useRef({ undoChange, redoChange });
  undoKeys.current = { undoChange, redoChange };
  useEffect(() => {
    const onKey = (event: globalThis.KeyboardEvent) => {
      const target = event.target;
      if (target instanceof Element && target.closest('input, textarea, [contenteditable="true"]'))
        return;
      if (!(event.metaKey || event.ctrlKey) || event.altKey) return;
      const key = event.key.toLowerCase();
      if (key === 'z' && !event.shiftKey) undoKeys.current.undoChange();
      else if ((key === 'z' && event.shiftKey) || key === 'y') undoKeys.current.redoChange();
      else return;
      event.preventDefault();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, []);

  /** In the grid: Delete deletes, Alt and the arrows move, Ctrl+A selects all, Escape clears. */
  const onGridKey = (event: KeyboardEvent<HTMLDivElement>) => {
    if (saving) return;
    if ((event.key === 'Delete' || event.key === 'Backspace') && canRemove) {
      event.preventDefault();
      remove(selected);
      return;
    }
    if (event.key === 'Escape' && selected.size > 0) {
      event.preventDefault();
      clearSelection();
      return;
    }
    if ((event.metaKey || event.ctrlKey) && event.key.toLowerCase() === 'a') {
      event.preventDefault();
      selectAll();
      return;
    }
    const steps: Record<string, number> = {
      ArrowLeft: -1,
      ArrowRight: 1,
      ArrowUp: -grid.layout.columns,
      ArrowDown: grid.layout.columns,
    };
    const step = steps[event.key];
    if (event.altKey && step !== undefined) {
      event.preventDefault();
      // The page with the focus moves when it isn't selected.
      const focused = (event.target as HTMLElement)
        .closest('[data-page-id]')
        ?.getAttribute('data-page-id');
      const ids = selected.size > 0 ? selected : focused ? new Set([focused]) : null;
      if (!ids) return;
      if (sameArrangement(moveItemsBy(items, ids, step), items)) return;
      change((now) => moveItemsBy(now, ids, step));
      say(`${plural(ids.size, 'page', 'pages')} moved.`);
    }
  };

  // ── Saving ──────────────────────────────────────────────────────────────────────────────────
  const unchanged = isUnchanged(items, file.pageCount);
  const save = async () => {
    if (unchanged || saving) return;
    setSaving(true);
    setProblem(null);
    try {
      const [{ organizePdf }, engine] = await Promise.all([loadOrganize(), toolEngine()]);
      const { bytes } = await organizePdf(
        engine,
        { bytes: file.bytes, password: file.password },
        added.map((each) => each.doc),
        items,
      );
      saveBytes(bytes, file.name);
      setSaved(bytes);
      say(`Saved. ${file.name} is downloading.`);
    } catch (error) {
      console.error('Organizing failed', error);
      setProblem('The PDF couldn’t be saved. Try again.');
    }
    setSaving(false);
  };

  const hint = saved
    ? null
    : unchanged
      ? 'Move, rotate, delete or add pages to save a new copy.'
      : file.signed
        ? 'This PDF is signed. Saving changes will show the signature as changed.'
        : `The new PDF has ${plural(items.length, 'page', 'pages')}.`;

  return (
    <div className="flex flex-col gap-4">
      <p aria-live="polite" className="sr-only">
        {announcement}
      </p>
      {picker.input}
      <DropOverlay visible={dragging} label="Drop to add its pages" />

      <div className="flex flex-col gap-3">
        <div role="toolbar" aria-label="Pages" className="flex flex-wrap items-center gap-2">
          <ToolButton
            icon={RotateCcwSquareIcon}
            label="Left"
            description={
              selected.size > 0 ? 'Rotate the selected pages left' : 'Rotate every page left'
            }
            disabled={saving}
            onClick={() => turn(270)}
          />
          <ToolButton
            icon={RotateCwSquareIcon}
            label="Right"
            description={
              selected.size > 0 ? 'Rotate the selected pages right' : 'Rotate every page right'
            }
            disabled={saving}
            onClick={() => turn(90)}
          />
          <ToolButton
            icon={Delete02Icon}
            label="Delete"
            description="Delete the selected pages"
            shortcut="Delete"
            disabled={!canRemove || saving}
            onClick={() => remove(selected)}
          />
          <span aria-hidden className="bg-ep-border mx-1 h-6 w-px max-[640px]:hidden" />
          <ToolButton
            icon={FileAddIcon}
            label="Add PDF"
            description="Add the pages of another PDF"
            disabled={saving || locked !== null}
            onClick={picker.open}
            wide
          />
          <ToolButton
            icon={FileEmpty02Icon}
            label="Blank page"
            description="Add a blank page"
            disabled={saving}
            onClick={addBlank}
          />
          <span className="ml-auto flex gap-2">
            <ToolButton
              icon={UndoIcon}
              label="Undo"
              shortcut="Control+Z"
              disabled={!canUndo || saving}
              onClick={undoChange}
            />
            <ToolButton
              icon={RedoIcon}
              label="Redo"
              shortcut="Control+Shift+Z"
              disabled={!canRedo || saving}
              onClick={redoChange}
            />
          </span>
        </div>
        <p className="text-ep-muted m-0 font-sans text-sm leading-[1.55]">
          {selected.size > 0 ? (
            <>
              <span className="text-ep-navy font-bold">
                {plural(selected.size, 'page', 'pages')} selected.
              </span>{' '}
              Rotate or delete them, or drag them together.{' '}
              <button
                type="button"
                onClick={clearSelection}
                className="text-ep-blue font-semibold hover:underline"
              >
                Clear
              </button>
            </>
          ) : (
            <>
              <span className="text-ep-navy font-bold">Drag pages to move them.</span> On a phone,
              hold a page first. Tap pages to select several.{' '}
              <button
                type="button"
                onClick={selectAll}
                className="text-ep-blue font-semibold hover:underline"
              >
                Select all
              </button>
            </>
          )}
        </p>
      </div>

      {locked && (
        <div className="border-ep-border bg-ep-bg flex flex-col gap-1 rounded-2xl border p-3.5">
          <p className="text-ep-navy m-0 truncate font-sans text-[15px] font-bold">{locked.name}</p>
          <UnlockForm
            key={locked.name}
            state={locked}
            name={locked.name}
            purpose="This PDF has a password. Enter it to add its pages."
            onUnlock={unlock}
          />
          <button
            type="button"
            onClick={() => {
              const rest = locked.rest;
              setLocked(null);
              if (rest.length > 0) void addFiles(rest);
            }}
            className="text-ep-soft hover:text-ep-blue mt-1 self-start font-sans text-sm font-semibold"
          >
            Don’t add it
          </button>
        </div>
      )}

      <div onKeyDown={onGridKey}>
        <OrganizeGrid
          grid={grid}
          items={items}
          selected={selected}
          pictureOf={pictureOf}
          originOf={originOf}
          disabled={saving}
          onSelect={select}
          onMove={move}
          onTurn={turnOne}
          onRemove={(id) => remove(new Set([id]))}
        />
      </div>

      {problem && (
        <p role="alert" className="m-0 flex items-start gap-2 font-sans text-sm text-[#B42318]">
          <HugeiconsIcon
            icon={Alert02Icon}
            size={18}
            strokeWidth={2}
            className="mt-px flex-shrink-0"
          />
          {problem}
        </p>
      )}

      {/* Only the button and what it waits for stay in reach while the pages scroll. */}
      <div className="border-ep-border sticky bottom-0 z-[3] -mx-[clamp(14px,2.2vw,24px)] -mb-[clamp(14px,2.2vw,24px)] flex flex-col-reverse gap-2 rounded-b-[22px] border-t bg-white/95 px-[clamp(14px,2.2vw,24px)] py-3.5 backdrop-blur min-[641px]:flex-row min-[641px]:items-center min-[641px]:justify-end min-[641px]:gap-4">
        {hint && (
          <p className="text-ep-soft m-0 font-sans text-[13px] leading-[1.45] min-[641px]:max-w-[460px] min-[641px]:text-right">
            {hint}
          </p>
        )}
        <button
          type="button"
          onClick={() => void save()}
          disabled={unchanged || saving}
          className="bg-ep-blue hover:bg-ep-blue600 focus-visible:outline-ep-blue disabled:bg-ep-faint inline-flex h-[52px] flex-shrink-0 items-center justify-center gap-2.5 rounded-[10px] px-6 font-sans text-base font-bold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-[3px] disabled:cursor-not-allowed"
        >
          {saving ? (
            <span className="h-4 w-4 animate-spin rounded-full border-2 border-white/40 border-t-white" />
          ) : (
            <HugeiconsIcon icon={Download04Icon} size={20} strokeWidth={2.2} />
          )}
          {saving ? 'Saving…' : 'Save and download'}
        </button>
      </div>

      {saved && (
        <div className="mt-8 flex flex-col items-center gap-5 text-center">
          <p className="text-ep-ink m-0 flex items-center gap-2 font-sans text-[15px] font-semibold">
            <HugeiconsIcon
              icon={CheckmarkCircle02Icon}
              size={20}
              strokeWidth={2}
              className="text-[#15803D]"
            />
            Saved. {file.name} is downloading.
          </p>
          <NextSteps file={{ name: file.name, bytes: saved }} from="pdf-organize" />
        </div>
      )}
    </div>
  );
}
