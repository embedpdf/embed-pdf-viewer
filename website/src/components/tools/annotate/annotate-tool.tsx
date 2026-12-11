'use client';

import { HistoryToken } from '@embedpdf/react/history';
import type { Viewer } from '@embedpdf/viewer-react';
import {
  Alert02Icon,
  Cancel01Icon,
  CheckmarkCircle02Icon,
  Download04Icon,
  HighlighterIcon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState } from 'react';

import { useMediaQuery } from '../shared/media-query';
import { NextSteps } from '../shared/next-steps';
import { saveBytes } from '../shared/save-file';
import type { OpenFile } from '../shared/single-file';
import { TOOL_ANCHOR } from '../shared/tool-anchor';
import { downloadViewerWhole } from '../shared/viewer-download';

const ToolViewer = dynamic(
  () => import('../shared/tool-viewer').then((module) => module.ToolViewer),
  {
    ssr: false,
    loading: () => (
      <div className="text-ep-soft flex h-full items-center justify-center gap-3 font-sans text-sm">
        <span className="border-ep-mistDeep border-t-ep-blue h-5 w-5 animate-spin rounded-full border-2" />
        Opening the pages…
      </div>
    ),
  },
);

/**
 * Everything that marks up a page stays: the Annotate, Shapes and Insert modes, comments, and
 * filling in the file's fields. The features other tools on this site do are off, so the
 * toolbar is only about annotating: pages, bookmarks, attached files and redaction.
 */
const FEATURES = {
  pages: false,
  attachments: false,
  'outline.editing': false,
  redaction: false,
} as const;

/**
 * A phone, upright or on its side. The viewer takes every touch on its pages, so inside a page
 * that scrolls it can leave its own toolbar out of sight with no way back; here it annotates
 * on the whole screen instead.
 */
const PHONE = '(max-width: 767px), (max-height: 520px)';

/** Open the Annotate mode once the document is, so its tools are the first thing above the pages. */
function startAnnotating(viewer: Viewer) {
  const stop = viewer.watch(
    () => viewer.tryGet('shell'),
    (shell) => {
      if (!shell) return;
      stop();
      void viewer.commands.execute('mode:annotate');
    },
  );
}

/** While `on`, the page under a full-screen layer stays where it is. */
function useLockedPage(on: boolean) {
  useEffect(() => {
    if (!on) return;
    const root = document.documentElement;
    const before = root.style.overflow;
    root.style.overflow = 'hidden';
    return () => {
      root.style.overflow = before;
    };
  }, [on]);
}

/**
 * Annotate a PDF: the file in the EmbedPDF viewer, open in its Annotate mode. On a computer the
 * viewer sits in the page. On a phone it fills the screen under a bar to close it and to save,
 * and closed, the pages show in the page as a preview to tap to carry on. Save and download
 * writes the file whole, so an annotation deleted here is gone from the file too; a signed file
 * is saved as a new version after the signed one, which stays inside it unchanged. The file keeps
 * its name.
 */
export function AnnotateTool({ file }: { file: OpenFile }) {
  const phone = useMediaQuery(PHONE);
  const [editing, setEditing] = useState(true);
  const fullScreen = phone && editing;
  useLockedPage(fullScreen);

  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [changed, setChanged] = useState(false);
  // Every undo, redo or new change counts, so a save can tell whether anything came after it.
  const [edits, setEdits] = useState(0);
  const [savedAt, setSavedAt] = useState<number | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<Uint8Array | null>(null);
  const editor = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!viewer) return;
    const history = () => viewer.tryGet(HistoryToken);
    const stopChanged = viewer.watch(
      () => history()?.canUndo() ?? false,
      (canUndo) => setChanged(canUndo),
      { immediate: true },
    );
    const stopEdits = viewer.watch(
      () => history()?.getUndoLabel() ?? null,
      () => setEdits((count) => count + 1),
    );
    return () => {
      stopChanged();
      stopEdits();
    };
  }, [viewer]);

  const upToDate = savedAt !== null && savedAt === edits;

  const download = async () => {
    if (!viewer) return;
    setSaving(true);
    setProblem(null);
    try {
      const bytes = await downloadViewerWhole(viewer);
      saveBytes(bytes, file.name);
      setSaved(bytes);
      setSavedAt(edits);
    } catch {
      setProblem('The PDF couldn’t be saved. Try again.');
    }
    setSaving(false);
  };

  const close = () => {
    setEditing(false);
    requestAnimationFrame(() =>
      document.getElementById(TOOL_ANCHOR)?.scrollIntoView({ block: 'start' }),
    );
  };

  // Focus goes into the editor as it opens, onto the layer itself, so no button shows a ring.
  useEffect(() => {
    if (fullScreen) editor.current?.focus({ preventScroll: true });
  }, [fullScreen]);

  const status = upToDate
    ? `Saved. ${file.name} is downloading.`
    : saved
      ? 'Changed since you saved. Save again to keep the changes.'
      : changed
        ? 'Press Save and download to keep your annotations.'
        : phone
          ? 'Tap the pages to annotate them.'
          : 'Pick a tool above the pages, then highlight, draw or type on a page.';
  const canSave = viewer !== null && !saving && (changed || saved !== null);

  return (
    <div data-tool-wide className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-live="polite"
          className={`m-0 min-w-0 flex-1 basis-[280px] font-sans text-sm leading-[1.5] ${upToDate ? 'text-ep-ink font-semibold' : 'text-ep-muted'}`}
        >
          {upToDate && (
            <HugeiconsIcon
              icon={CheckmarkCircle02Icon}
              size={18}
              strokeWidth={2}
              className="mr-1.5 inline-block align-[-4px] text-[#15803D]"
            />
          )}
          {status}
          {file.signed && (
            <span className="text-ep-soft block">
              This PDF is signed. Your annotations are saved after the signature, which stays in the
              file as it was signed.
            </span>
          )}
        </p>
        <button
          type="button"
          onClick={() => void download()}
          disabled={!canSave}
          className="bg-ep-blue hover:bg-ep-blue600 focus-visible:outline-ep-blue disabled:bg-ep-faint inline-flex h-11 w-full flex-shrink-0 items-center justify-center gap-2 rounded-[10px] px-5 font-sans text-sm font-bold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed min-[641px]:w-auto"
        >
          <HugeiconsIcon icon={Download04Icon} size={18} strokeWidth={2.2} />
          {saving ? 'Saving…' : 'Save and download'}
        </button>
      </div>

      {saved && upToDate && (
        <div className="border-ep-border flex flex-col items-center gap-3 rounded-2xl border bg-white px-4 py-5 text-center">
          <NextSteps
            file={{ name: file.name, bytes: saved, password: file.password }}
            from="pdf-annotate"
          />
        </div>
      )}

      {problem && !fullScreen && (
        <p role="alert" className="m-0 flex items-center gap-2 font-sans text-sm text-[#B42318]">
          <HugeiconsIcon icon={Alert02Icon} size={16} strokeWidth={2} />
          {problem}
        </p>
      )}

      {/* One element in both layouts, so the viewer and its annotations stay as they are. */}
      <div
        ref={editor}
        tabIndex={fullScreen ? -1 : undefined}
        role={fullScreen ? 'dialog' : undefined}
        aria-modal={fullScreen || undefined}
        aria-label={fullScreen ? `Annotate ${file.name}` : undefined}
        className={
          fullScreen
            ? 'fixed inset-0 z-[100] flex flex-col bg-white outline-none'
            : `border-ep-border flex flex-col overflow-hidden rounded-2xl border ${phone ? 'h-[min(60svh,560px)] min-h-[320px]' : 'h-[min(78svh,820px)] min-h-[480px]'}`
        }
      >
        {fullScreen && (
          <div className="border-ep-border flex flex-shrink-0 flex-col border-b bg-white">
            <div className="flex h-14 items-center gap-2 px-2">
              <button
                type="button"
                onClick={close}
                aria-label="Close the editor"
                className="text-ep-navy hover:bg-ep-tint focus-visible:outline-ep-blue inline-flex h-11 w-11 flex-shrink-0 items-center justify-center rounded-[10px] focus-visible:outline-2"
              >
                <HugeiconsIcon icon={Cancel01Icon} size={22} strokeWidth={2} />
              </button>
              <span className="text-ep-navy min-w-0 flex-1 truncate font-sans text-[15px] font-bold">
                {file.name}
              </span>
              <button
                type="button"
                onClick={() => void download()}
                disabled={!canSave}
                className="bg-ep-blue hover:bg-ep-blue600 focus-visible:outline-ep-blue disabled:bg-ep-faint inline-flex h-10 flex-shrink-0 items-center justify-center gap-1.5 rounded-[10px] px-4 font-sans text-sm font-bold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed"
              >
                <HugeiconsIcon
                  icon={upToDate ? CheckmarkCircle02Icon : Download04Icon}
                  size={17}
                  strokeWidth={2.2}
                />
                {saving ? 'Saving…' : upToDate ? 'Saved' : 'Save'}
              </button>
            </div>
            {problem && (
              <p
                role="alert"
                className="m-0 flex items-center gap-2 px-4 pb-2 font-sans text-sm text-[#B42318]"
              >
                <HugeiconsIcon icon={Alert02Icon} size={16} strokeWidth={2} />
                {problem}
              </p>
            )}
          </div>
        )}
        <div className="relative min-h-0 flex-1">
          <ToolViewer
            name={file.name}
            bytes={file.bytes}
            password={file.password}
            features={FEATURES}
            onViewer={(ready) => {
              startAnnotating(ready);
              setViewer(ready);
            }}
          />
          {phone && !editing && (
            // A swipe over the preview scrolls the page; a tap opens the editor again.
            <button
              type="button"
              onClick={() => setEditing(true)}
              className="focus-visible:outline-ep-blue absolute inset-0 flex items-end justify-center bg-transparent pb-5 focus-visible:outline-2 focus-visible:-outline-offset-2"
            >
              <span className="bg-ep-navy inline-flex h-11 items-center gap-2 rounded-full px-5 font-sans text-sm font-bold text-white shadow-[0_10px_30px_-12px_rgba(7,32,76,0.6)]">
                <HugeiconsIcon icon={HighlighterIcon} size={18} strokeWidth={2} />
                {changed ? 'Carry on annotating' : 'Tap to annotate'}
              </span>
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
