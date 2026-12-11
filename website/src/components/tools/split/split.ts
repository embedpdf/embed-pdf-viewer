import {
  pageRefsEqual,
  type DocumentHandle,
  type Engine,
  type OutlineItem,
  type OutlineItemRef,
  type PageRef,
} from '@embedpdf/engine';

import { downloadWhole } from '../shared/open-pdf';
import { outlineCopy } from '../shared/outline-copy';
import type { PageRange } from '../shared/page-ranges';

/** A top-level bookmark that starts a part: its page, 0-based, and its title. */
export interface BookmarkStart {
  readonly page: number;
  readonly title: string;
}

/** One new PDF: its pages, its file name, and the title it gets (a bookmark's), if any. */
export interface SplitPart {
  readonly range: PageRange;
  readonly name: string;
  readonly title: string | null;
}

/** A new PDF the split made. */
export interface SplitFile {
  readonly name: string;
  readonly bytes: Uint8Array;
  readonly pageCount: number;
}

/**
 * Where the top-level bookmarks go, in page order: the chapters of the file. Two at one page are
 * one start, under the first title. Bookmarks that go to no page of this file are left out.
 */
export async function bookmarkStarts(doc: DocumentHandle): Promise<BookmarkStart[]> {
  const [{ pages }, { items }] = await Promise.all([doc.pages.list(), doc.outline.get()]);
  const starts = new Map<number, string>();
  for (const item of items) {
    if (item.parent || item.target?.kind !== 'goto') continue;
    const destination = item.target.destination.page;
    const page = pages.findIndex((candidate) => pageRefsEqual(candidate.ref, destination));
    if (page >= 0 && !starts.has(page)) starts.set(page, item.title.trim());
  }
  return [...starts]
    .map(([page, title]) => ({ page, title }))
    .sort((left, right) => left.page - right.page);
}

/**
 * Make one part: a copy of its pages (`extract`, which keeps their annotations, form fields and
 * the file's title), then, when there's something to add, the bookmarks that go to its pages and
 * its own title, written whole.
 */
async function splitPart(
  engine: Engine,
  doc: DocumentHandle,
  pages: readonly PageRef[],
  outline: readonly OutlineItem[],
  part: SplitPart,
): Promise<SplitFile> {
  const sourcePages = pages.slice(part.range.first, part.range.last + 1);
  const bytes = await doc.pages.extract([...sourcePages]);
  const copied = outline.some((item) =>
    sourcePages.some(
      (page) => item.target?.kind === 'goto' && pageRefsEqual(item.target.destination.page, page),
    ),
  );
  if (!copied && !part.title) {
    return { name: part.name, bytes, pageCount: sourcePages.length };
  }
  const copy = await engine.open({ kind: 'bytes', bytes });
  try {
    const { pages: copiedPages } = await copy.pages.list();
    const made = new Map<number, OutlineItemRef>();
    for (const step of outlineCopy(
      outline,
      sourcePages,
      copiedPages.map((page) => page.ref),
    )) {
      const parent = step.parent ? made.get(step.parent.objectNumber) : undefined;
      const { item } = await copy.outline.create(step.draft, parent ? { parent } : undefined);
      made.set(step.source.objectNumber, item.ref);
    }
    if (part.title) await copy.metadata.update({ title: part.title });
    return { name: part.name, bytes: await downloadWhole(copy), pageCount: copiedPages.length };
  } finally {
    await copy.close().catch(() => {});
  }
}

/**
 * Split the open document into new PDFs, one per part, in order. The document itself doesn't
 * change. Each part keeps its pages' annotations and form fields, and the bookmarks that go to
 * its pages. A file behind a password is open already, and the parts have no password.
 */
export async function splitPdf(
  engine: Engine,
  doc: DocumentHandle,
  parts: readonly SplitPart[],
  onProgress?: (done: number) => void,
): Promise<SplitFile[]> {
  const [{ pages }, { items }] = await Promise.all([doc.pages.list(), doc.outline.get()]);
  const refs = pages.map((page) => page.ref);
  const files: SplitFile[] = [];
  for (const [index, part] of parts.entries()) {
    files.push(await splitPart(engine, doc, refs, items, part));
    onProgress?.(index + 1);
  }
  return files;
}
