import {
  isSyncKey,
  pageOfSyncKey,
  type PageRef,
  type PdfCoordinates,
  type SyncKey,
  type SyncRecord,
  type WorkerJobRequest,
} from '@embedpdf/engine-core/runtime';

/**
 * The pages a write can add or remove an annotation on, reorder, or give
 * another `/NM`: the pages it names, for a kind listed here as touching
 * only those; none for an undo or a redo, whose pages were read by the
 * change it undoes, and none for a signature that completes, after which
 * the sync starts over on the signed bytes (`SyncTracker.startOver`);
 * `'every'` for any other kind, one added later included. A page's keys
 * must be read before the first such write on it (see
 * `SyncTracker.beforeWrite`), so a kind is listed only where its writes are
 * known to stay on the pages it names.
 */
export function pagesWrittenBy(
  request: WorkerJobRequest<PdfCoordinates>,
): readonly PageRef[] | 'every' {
  switch (request.kind) {
    // An annotation's reply, popup and everything a delete takes with it
    // are on its page: a link to another page is refused.
    case 'annotations.create':
    case 'annotations.reorder':
      return [request.page];
    case 'annotations.update':
    case 'annotations.delete':
      return [request.ref.page];
    // A fill writes the value and widget appearances. It cannot change
    // the page's annotation list, object refs or names, including on undo.
    case 'forms.setValue':
      return [];
    case 'document.apply': {
      // An undo, or a redo (the undo of an undo), writes back only what the
      // change it undoes wrote, on pages that change's job read before it
      // ran: the session undoes only changes it ran itself, and keeps no
      // record of any other.
      if (!('ops' in request.change)) return [];
      const pages: PageRef[] = [];
      for (const op of request.change.ops) {
        switch (op.type) {
          case 'forms.setValue':
            break;
          case 'annotations.create':
          case 'annotations.reorder':
            pages.push(op.page);
            break;
          case 'annotations.update':
          case 'annotations.delete':
            pages.push(op.ref.page);
            break;
          default:
            return 'every';
        }
      }
      return pages;
    }
    case 'sync.answer':
      // The tracker rejects a malformed envelope before any PDF write.
      if (!Array.isArray(request.answer?.records) || !Array.isArray(request.answer.none)) return [];
      return pagesOfRecords(request.answer.records, request.answer.none);
    case 'sync.apply':
      return pagesOfRecords(request.records);
    // It writes no annotation of the document as it is: it installs the
    // signed bytes, whose keys are read anew.
    case 'signatures.complete':
      return [];
    default:
      return 'every';
  }
}

/**
 * The pages records write on: each one's key names it, and what a record
 * links to (its reply's parent, a popup's parent) is on the same page. A
 * record that waited, and shows now, is on a page read before: a key gets
 * a revision only once its page's keys are read. A record whose keys can't
 * be read makes it every page.
 */
function pagesOfRecords(
  records: readonly SyncRecord[],
  none: readonly SyncKey[] = [],
): readonly PageRef[] | 'every' {
  const pages: PageRef[] = [];
  const add = (key: unknown): boolean => {
    if (!isSyncKey(key)) return false;
    pages.push(pageOfSyncKey(key));
    return true;
  };
  for (const key of none) if (!add(key)) return 'every';
  for (const record of records) {
    if (!add(record?.key)) return 'every';
    const data = record.data as {
      readonly reply?: { readonly to: SyncKey } | null;
      readonly parent?: SyncKey | null;
    } | null;
    if (data?.reply && !add(data.reply.to)) return 'every';
    if (data?.parent && !add(data.parent)) return 'every';
  }
  return pages;
}
