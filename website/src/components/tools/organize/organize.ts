import type {
  DocumentHandle,
  Engine,
  OutlineItem,
  PageLayout,
  PageRef,
  PdfRotation,
} from '@embedpdf/engine';

import { blankNeighbour, pagesUsed, type Item } from './arrangement';
import { downloadWhole } from '../shared/open-pdf';
import { outlineKept } from '../shared/outline-copy';

export interface OrganizeResult {
  readonly bytes: Uint8Array;
  readonly pageCount: number;
}

/** A blank page with no page beside it to match: A4. */
const A4 = { width: 595.28, height: 841.89 };

const pageKey = (source: number, page: number) => `${source}:${page}`;

/** Copy `pages` of `from` in at the end of `into`; the new pages, in the order given. */
async function copyPagesIn(
  into: DocumentHandle,
  from: DocumentHandle,
  pages: PageRef[],
): Promise<readonly PageRef[]> {
  // A copy carries no password, so pages of a file that had one go in like any other.
  const bytes = await from.pages.extract(pages);
  return (await into.pages.insert(bytes)).insertedPages;
}

/**
 * Bookmarks to a page that went, read before it went, go too: the rule merging follows
 * ({@link outlineKept}). One that stays as the heading of bookmarks that stay leads nowhere.
 */
async function pruneOutline(
  doc: DocumentHandle,
  outline: readonly OutlineItem[],
  pages: ReadonlySet<number>,
): Promise<void> {
  const lost = (item: OutlineItem) =>
    item.target?.kind === 'goto' && !pages.has(item.target.destination.page.objectNumber);
  const kept = outlineKept(outline, lost);
  for (const item of outline) {
    if (kept.has(item.ref.objectNumber)) {
      if (lost(item)) await doc.outline.update(item.ref, { target: null });
    } else if (!item.parent || kept.has(item.parent.objectNumber)) {
      // The items under it go with it.
      await doc.outline.delete(item.ref);
    }
  }
}

/**
 * Make the PDF the arrangement shows, from the file being organized (`file`, opened anew so the
 * grid's document stays as it was) and the files added to it (`added`, still open, `added[0]` is
 * source 1). The pages keep their annotations, form fields and links; pages from an added file
 * are copied in, and bookmarks to a deleted page go. Blank pages take the size of the page beside
 * them. The file is written whole, so
 * a deleted page is really gone, unless the file is signed: then it's saved incrementally, as
 * `downloadWhole` says.
 */
export async function organizePdf(
  engine: Engine,
  file: { readonly bytes: Uint8Array; readonly password?: string },
  added: readonly DocumentHandle[],
  items: readonly Item[],
): Promise<OrganizeResult> {
  const doc = await engine.open(
    { kind: 'bytes', bytes: file.bytes.slice() },
    file.password ? { password: file.password } : undefined,
  );
  try {
    const original = (await doc.pages.list()).pages;
    const used = pagesUsed(items);

    // Where each page of the arrangement is in the new document, by file and page.
    const refs = new Map<string, PageRef>();
    original.forEach((page, index) => refs.set(pageKey(0, index), page.ref));
    for (const [source, pages] of used) {
      if (source === 0) continue;
      const from = added[source - 1];
      if (!from) throw new Error(`No file ${source} to copy pages from`);
      const fromPages = (await from.pages.list()).pages;
      const inserted = await copyPagesIn(
        doc,
        from,
        pages.map((page) => fromPages[page]!.ref),
      );
      pages.forEach((page, index) => refs.set(pageKey(source, page), inserted[index]!));
    }

    // The size and rotation of every page there now, to size blank pages and turn the others.
    const layout = new Map<number, PageLayout>(
      (await doc.pages.list()).pages.map((page) => [page.ref.objectNumber, page]),
    );
    const layoutOf = (ref: PageRef) => layout.get(ref.objectNumber)!;
    const turned = (item: Item, rotation: PdfRotation) =>
      ((rotation + item.turn) % 360) as PdfRotation;

    const order: PageRef[] = [];
    for (const [index, item] of items.entries()) {
      if (item.kind === 'page') {
        order.push(refs.get(pageKey(item.source, item.page))!);
        continue;
      }
      // A blank page looks like the page beside it, as that page shows once it's turned.
      const neighbour = blankNeighbour(items, index);
      let size = A4;
      if (neighbour?.kind === 'page') {
        const page = layoutOf(refs.get(pageKey(neighbour.source, neighbour.page))!);
        const sideways = turned(neighbour, page.rotation) % 180 !== 0;
        size = sideways ? { width: page.size.height, height: page.size.width } : page.size;
      }
      const { insertedPages } = await doc.pages.insertBlank({ size });
      order.push(insertedPages[0]!);
    }

    // The file's own pages that aren't in the arrangement go; then the rest take their order.
    const kept = new Set(order.map((ref) => ref.objectNumber));
    const removed = original.filter((page) => !kept.has(page.ref.objectNumber));
    if (removed.length > 0) {
      const { items: outline } = await doc.outline.get();
      await doc.pages.delete(removed.map((page) => page.ref));
      await pruneOutline(doc, outline, kept);
    }
    await doc.pages.reorder(order, 'start');

    // One rotate for each rotation the pages end up at.
    const byRotation = new Map<PdfRotation, PageRef[]>();
    items.forEach((item, index) => {
      if (item.turn === 0) return;
      const ref = order[index]!;
      const rotation = turned(item, layout.get(ref.objectNumber)?.rotation ?? 0);
      byRotation.set(rotation, [...(byRotation.get(rotation) ?? []), ref]);
    });
    for (const [rotation, pages] of byRotation) await doc.pages.rotate(pages, rotation);

    const bytes = await downloadWhole(doc);
    return { bytes, pageCount: order.length };
  } finally {
    await doc.close().catch(() => {});
  }
}
