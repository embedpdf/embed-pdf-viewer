import type {
  Annotation,
  AnnotationRef,
  AnnotationFamily,
  AnnotationList,
  PageObjectNumber,
  PdfCoordinates,
} from '@embedpdf/engine-core/runtime';
import { concatAnnotationLists, EngineError, EngineErrorCode } from '@embedpdf/engine-core/runtime';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import type { DocumentSession } from '../../document-session/DocumentSession';
import { throwIfAborted } from '../../shared/abort';
import type { FontRegistrar } from '../fonts/FontRegistrar';
import { resolveAnnotIndexRaw, openAnnotAtRaw } from './internal/identity/resolveAnnotIndexRaw';
import { readContextFor } from './internal/read/annotationReadContext';
import { collectPageAnnotations } from './internal/read/collectPageAnnotations';
import { joinWidgetFieldNumbers } from './internal/read/joinWidgetField';
import { readAnnotationFromPtr } from './internal/read/readAnnotationFromPtr';

/**
 * Whole-document and per-page raw read paths. Never acquires a pagePtr;
 * uses `EPDFPage_GetAnnotCountRaw` / `EPDFPage_GetAnnotRaw` /
 * `EPDFAnnot_GetObjectNumber` directly off the docPtr.
 *
 * Per-subtype dispatch is the same as the full reader (both share
 * `collectPageAnnotations`), so the wire shape `Annotation[]` is
 * identical between raw and full read paths for the subtypes that don't
 * actually need a pagePtr to materialise their fields.
 *
 * `family` builds only one family's rows: the public reads pass it
 * (`'annotations'` for `annotations.list()`, `'widgets'` for the form);
 * the change internals read every row, by its `/Annots` index.
 */
export class RawAnnotationReader {
  constructor(
    private readonly runtime: PdfRuntimeModule,
    private readonly session: DocumentSession,
    /** This thread's font registry: FreeText faces read back as keys. */
    private readonly fonts?: FontRegistrar,
  ) {}

  /** Read just the named annotation, using the same index and context as a list. */
  readOne(ref: AnnotationRef, signal: AbortSignal): Annotation<PdfCoordinates> {
    throwIfAborted(signal);
    const { pageIndex, index } = resolveAnnotIndexRaw(this.runtime, this.session, ref);
    const ptr = openAnnotAtRaw(this.runtime, this.session, pageIndex, index);
    try {
      const row = readAnnotationFromPtr(
        this.runtime.fn,
        this.runtime.mem,
        ptr,
        ref.page.objectNumber,
        index,
        readContextFor(this.session, this.fonts),
      );
      joinWidgetFieldNumbers(this.runtime, this.session, [row]);
      return row;
    } finally {
      this.runtime.fn.FPDFPage_CloseAnnot(ptr);
    }
  }

  /** The given pages in their order, or every page in document order. */
  list(
    pages: readonly PageObjectNumber[] | undefined,
    signal: AbortSignal,
    family?: AnnotationFamily,
  ): AnnotationList<PdfCoordinates> {
    throwIfAborted(signal);
    if (pages === undefined) {
      this.session.ensureFullPageRegistry();
      pages = this.session.allRecords().map((record) => record.pageObjectNumber);
    }
    const lists: AnnotationList<PdfCoordinates>[] = [];
    for (const pageObjectNumber of pages) {
      throwIfAborted(signal);
      lists.push(this.listOne(pageObjectNumber, signal, family));
    }
    return concatAnnotationLists(lists);
  }

  listOne(
    pageObjectNumber: PageObjectNumber,
    signal: AbortSignal,
    family?: AnnotationFamily,
  ): AnnotationList<PdfCoordinates> {
    throwIfAborted(signal);
    const { fn } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const record = this.session.recordByObjectNumber(pageObjectNumber);

    const count = fn.EPDFPage_GetAnnotCountRaw(docPtr, record.pageIndex);
    if (count < 0) {
      throw new EngineError(
        EngineErrorCode.Unknown,
        `EPDFPage_GetAnnotCountRaw returned ${count} for page ${pageObjectNumber}`,
      );
    }

    return collectPageAnnotations({
      runtime: this.runtime,
      session: this.session,
      pageObjectNumber,
      count,
      getAnnotPtrAt: (i) => fn.EPDFPage_GetAnnotRaw(docPtr, record.pageIndex, i),
      signal,
      ...(this.fonts ? { fonts: this.fonts } : {}),
      ...(family ? { family } : {}),
    });
  }
}
