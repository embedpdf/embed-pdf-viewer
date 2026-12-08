'use client';

import type { Viewer } from '@embedpdf/viewer-react';
import {
  Alert02Icon,
  CallIcon,
  CheckmarkCircle02Icon,
  Download04Icon,
  Mail01Icon,
  Search01Icon,
} from '@hugeicons/core-free-icons';
import { HugeiconsIcon } from '@hugeicons/react';
import dynamic from 'next/dynamic';
import { useEffect, useRef, useState, type FormEvent } from 'react';

import { PATTERNS, type FindPattern } from './patterns';
import { signedRewriteEngine, toolEngine } from '../shared/engine';
import { NextSteps } from '../shared/next-steps';
import { saveBytes } from '../shared/save-file';
import type { OpenFile } from '../shared/single-file';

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
 * Only redaction changes the file here. What stays to find what to mark: text selection (a mark
 * over text follows the selection), search, page thumbnails and the bookmarks to move around.
 */
const FEATURES = {
  redaction: true,
  annotations: false,
  shapes: false,
  stamps: false,
  comments: false,
  forms: false,
  signatures: false,
  attachments: false,
  pages: false,
  'outline.editing': false,
} as const;

/** The empty list of marks says how to make one with what this page has. */
const STRINGS = {
  en: {
    demo: {
      redactionEmpty: 'Nothing marked yet. Drag over text, or around any area, to mark it.',
    },
  },
};

const SECONDARY_BUTTON =
  'border-ep-border text-ep-navy hover:border-ep-blue hover:text-ep-blue focus-visible:outline-ep-blue inline-flex h-10 flex-shrink-0 items-center gap-2 rounded-[10px] border bg-white px-3.5 font-sans text-sm font-bold transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:opacity-50';

/** The redacted copy's name, so it's never mistaken for the original: `contract-redacted.pdf`. */
const redactedName = (name: string): string => `${name.replace(/\.pdf$/i, '')}-redacted.pdf`;

/** What the last find marked, said back in words. */
type Found =
  | { readonly kind: 'text'; readonly text: string; readonly count: number }
  | { readonly kind: FindPattern; readonly count: number };

const plural = (count: number, one: string, other: string) =>
  `${count} ${count === 1 ? one : other}`;

function foundMessage(found: Found): string {
  if (found.kind === 'text') {
    return found.count === 0
      ? `“${found.text}” isn’t in the text of this PDF. On a scanned page, drag over it instead.`
      : `Marked ${plural(found.count, 'match', 'matches')} of “${found.text}”.`;
  }
  const [one, other] =
    found.kind === 'email'
      ? ['email address', 'email addresses']
      : ['phone number', 'phone numbers'];
  return found.count === 0 ? `No ${other} found.` : `Marked ${plural(found.count, one, other)}.`;
}

/** `a, b and c`. */
const listOf = (items: readonly string[]): string =>
  items.length < 2 ? (items[0] ?? '') : `${items.slice(0, -1).join(', ')} and ${items.at(-1)}`;

/**
 * What the file keeps apart from its pages that could still name what was redacted: its stored
 * details, its bookmarks and the files attached to it. Redacting changes none of them, so the
 * page says which this file has, and the next steps lead to the tools that edit them.
 */
async function keptApartFromPages(viewer: Viewer): Promise<string[]> {
  const metadata = viewer.get('metadata');
  const outline = viewer.get('outline');
  const attachment = viewer.get('attachment');
  await Promise.all(
    [metadata.ensureLoaded(), outline.ensureLoaded(), attachment.ensureLoaded()].map((loading) =>
      loading.catch(() => {}),
    ),
  );
  const details = metadata.getSnapshot();
  const kept: string[] = [];
  if (details && [details.title, details.author, details.subject, details.keywords].some(Boolean)) {
    kept.push('a title or author');
  }
  if (outline.list().length > 0) kept.push('bookmarks');
  if (attachment.list().length > 0) kept.push('attached files');
  return kept;
}

/** From this width the viewer docks its panels beside the pages; below it they cover them. */
const DOCKS_PANELS_PX = 1024;

/**
 * Arm the Redact mode and its tool once the document is open, so the first drag marks, and open
 * the list of marks when it fits beside the pages: on a narrower viewer it would cover them, and
 * the toolbar's list button opens it.
 */
function startRedacting(viewer: Viewer, listFits: boolean) {
  const stop = viewer.watch(
    () => viewer.tryGet('shell'),
    (shell) => {
      if (!shell) return;
      stop();
      if (listFits) shell.open('redaction');
      void viewer.commands
        .execute('mode:redact')
        .then(() => viewer.commands.execute('tool:redact'));
    },
  );
}

/**
 * Redact a PDF: the file in the EmbedPDF viewer in its Redact mode with the tool armed, so a drag
 * over text or around an area marks it, and the list of marks open beside the pages. Above it,
 * a box marks every match of a word, and two buttons every email address or phone number. Redact
 * and download applies the marks and saves a file written whole (`'rewrite'`): an incremental
 * save would keep the original, with everything redacted, inside the file. A signed file is shown
 * with an engine that allows that, since its signature can't stay valid anyway.
 */
export function RedactTool({ file }: { file: OpenFile }) {
  const [viewer, setViewer] = useState<Viewer | null>(null);
  const [pending, setPending] = useState(0);
  const [applied, setApplied] = useState(false);
  const [query, setQuery] = useState('');
  const [finding, setFinding] = useState(false);
  const [found, setFound] = useState<Found | null>(null);
  const [saving, setSaving] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [saved, setSaved] = useState<Uint8Array | null>(null);
  const [kept, setKept] = useState<readonly string[]>([]);
  const frame = useRef<HTMLDivElement>(null);

  useEffect(() => {
    if (!viewer) return;
    const stopPending = viewer.watch(
      () => viewer.get('redaction').getPendingCount(),
      (count) => setPending(count),
      { immediate: true },
    );
    const stopApplied = viewer.watch(
      () => viewer.get('redaction').getLastResult() !== null,
      (done) => setApplied(done),
      { immediate: true },
    );
    return () => {
      stopPending();
      stopApplied();
    };
  }, [viewer]);

  const markAll = async (kind: Found['kind'], text: string) => {
    if (!viewer || finding) return;
    setFinding(true);
    setProblem(null);
    try {
      const { marks } = await viewer
        .get('redaction')
        .markMatches(kind === 'text' ? { text } : { text: PATTERNS[kind], regex: true });
      setFound(
        kind === 'text' ? { kind, text, count: marks.length } : { kind, count: marks.length },
      );
    } catch {
      setFound(null);
      setProblem('The PDF couldn’t be searched. Try again.');
    }
    setFinding(false);
  };

  const findText = (event: FormEvent) => {
    event.preventDefault();
    const text = query.trim();
    if (text) void markAll('text', text);
  };

  const download = async () => {
    if (!viewer) return;
    setSaving(true);
    setProblem(null);
    try {
      const redaction = viewer.get('redaction');
      if (redaction.getPendingCount() > 0) await redaction.applyAll();
      const bytes = await viewer.documents.download(undefined, { mode: 'rewrite' });
      saveBytes(bytes, redactedName(file.name));
      setSaved(bytes);
      setFound(null);
      setKept(await keptApartFromPages(viewer));
    } catch {
      setProblem('The PDF couldn’t be redacted. Try again.');
    }
    setSaving(false);
  };

  const status =
    pending > 0
      ? `${plural(pending, 'part', 'parts')} marked. Check ${pending === 1 ? 'it' : 'them'}, then press Redact and download.`
      : saved
        ? `Redacted. ${redactedName(file.name)} is downloading.`
        : applied
          ? 'Redacted. Download the file to keep it.'
          : 'Drag over text, or around any area on a page, to mark it.';
  const done = saved !== null && pending === 0;

  return (
    <div data-tool-wide className="flex flex-col gap-3">
      <div className="flex flex-wrap items-center justify-between gap-3">
        <p
          aria-live="polite"
          className={`m-0 min-w-0 flex-1 basis-[280px] font-sans text-sm leading-[1.5] ${done ? 'text-ep-ink font-semibold' : 'text-ep-muted'}`}
        >
          {done && (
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
              This PDF is signed. The redacted file won’t have a valid signature.
            </span>
          )}
        </p>
        <button
          type="button"
          onClick={() => void download()}
          disabled={saving || (pending === 0 && !applied)}
          className="bg-ep-blue hover:bg-ep-blue600 focus-visible:outline-ep-blue disabled:bg-ep-faint inline-flex h-11 w-full flex-shrink-0 items-center justify-center gap-2 rounded-[10px] px-5 font-sans text-sm font-bold text-white transition-colors focus-visible:outline-2 focus-visible:outline-offset-2 disabled:cursor-not-allowed min-[641px]:w-auto"
        >
          <HugeiconsIcon icon={Download04Icon} size={18} strokeWidth={2.2} />
          {saving
            ? 'Redacting…'
            : pending > 0 || !applied
              ? 'Redact and download'
              : saved
                ? 'Download again'
                : 'Download'}
        </button>
      </div>

      {saved && (
        <div className="border-ep-border flex flex-col items-center gap-3 rounded-2xl border bg-white px-4 py-5 text-center">
          {kept.length > 0 && (
            <p className="text-ep-muted m-0 max-w-[620px] font-sans text-sm leading-[1.55]">
              This file also keeps {listOf(kept)} apart from its pages, which redacting doesn’t
              change. If they name something you redacted, edit them next.
            </p>
          )}
          <NextSteps
            file={{ name: redactedName(file.name), bytes: saved, password: file.password }}
            from="pdf-redact"
          />
        </div>
      )}

      <div className="border-ep-border bg-ep-bg flex flex-col gap-2.5 rounded-2xl border p-3">
        <div className="flex flex-wrap items-center gap-2">
          <form onSubmit={findText} className="flex min-w-0 flex-1 basis-[300px] gap-2">
            <label className="relative min-w-0 flex-1">
              <span className="sr-only">Text to redact everywhere</span>
              <HugeiconsIcon
                icon={Search01Icon}
                size={18}
                strokeWidth={2}
                className="text-ep-soft pointer-events-none absolute left-3 top-1/2 -translate-y-1/2"
              />
              <input
                type="search"
                value={query}
                onChange={(event) => setQuery(event.target.value)}
                placeholder="Name or number"
                className="border-ep-border text-ep-navy placeholder:text-ep-soft focus:border-ep-blue h-10 w-full rounded-[10px] border bg-white pl-10 pr-3 font-sans text-[15px] outline-none"
              />
            </label>
            <button
              type="submit"
              disabled={!viewer || finding || query.trim() === ''}
              className={SECONDARY_BUTTON}
            >
              Mark all
            </button>
          </form>
          <div className="flex w-full flex-wrap items-center gap-2 min-[641px]:w-auto">
            <span className="text-ep-soft w-full font-sans text-sm min-[641px]:w-auto">
              Or mark every
            </span>
            <button
              type="button"
              disabled={!viewer || finding}
              onClick={() => void markAll('email', '')}
              className={`${SECONDARY_BUTTON} flex-1 justify-center min-[641px]:flex-none`}
            >
              <HugeiconsIcon
                icon={Mail01Icon}
                size={16}
                strokeWidth={2}
                className="hidden min-[400px]:block"
              />
              Email address
            </button>
            <button
              type="button"
              disabled={!viewer || finding}
              onClick={() => void markAll('phone', '')}
              className={`${SECONDARY_BUTTON} flex-1 justify-center min-[641px]:flex-none`}
            >
              <HugeiconsIcon
                icon={CallIcon}
                size={16}
                strokeWidth={2}
                className="hidden min-[400px]:block"
              />
              Phone number
            </button>
          </div>
        </div>
        {(finding || found) && (
          <p aria-live="polite" className="text-ep-muted m-0 px-1 font-sans text-sm">
            {finding ? 'Searching…' : found && foundMessage(found)}
          </p>
        )}
      </div>

      {problem && (
        <p role="alert" className="m-0 flex items-center gap-2 font-sans text-sm text-[#B42318]">
          <HugeiconsIcon icon={Alert02Icon} size={16} strokeWidth={2} />
          {problem}
        </p>
      )}

      <div
        ref={frame}
        className="border-ep-border h-[min(78svh,820px)] min-h-[480px] overflow-hidden rounded-2xl border"
      >
        <ToolViewer
          name={file.name}
          bytes={file.bytes}
          password={file.password}
          features={FEATURES}
          strings={STRINGS}
          loadEngine={file.signed ? signedRewriteEngine : toolEngine}
          onViewer={(ready) => {
            startRedacting(ready, (frame.current?.clientWidth ?? 0) >= DOCKS_PANELS_PX);
            setViewer(ready);
          }}
        />
      </div>
    </div>
  );
}
