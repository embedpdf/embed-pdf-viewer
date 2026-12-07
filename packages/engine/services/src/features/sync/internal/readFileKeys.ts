import {
  EngineError,
  EngineErrorCode,
  isValidPageObjectNumber,
  toPageRef,
  type SyncKey,
  type SyncKeyAssignment,
} from '@embedpdf/engine-core/runtime';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import type { DocumentSession } from '../../../document-session/DocumentSession';
import { throwIfAborted } from '../../../shared/abort';
import { annotationRefOf } from '../../annotations/internal/identity/annotationName';
import { pickReader } from '../../annotations/internal/read/annotationReaderRegistry';
import { readAnnotString } from '../../annotations/internal/read/annotationReadPrimitives';

/**
 * The key of every annotation the document holds, read as it is now: once,
 * before anything writes, it is the file as opened. An annotation's key is
 * its `/NM` on its page, or its ref when it has none, or shares it with
 * another annotation of its page. Widgets and kinds the engine doesn't model
 * have none. Read from the page dictionaries: no page is loaded.
 */
export function readFileKeys(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  signal: AbortSignal,
): SyncKeyAssignment[] {
  const { fn, mem } = runtime;
  const docPtr = session.requireDocPtr();
  const assignments: SyncKeyAssignment[] = [];
  const pageCount = fn.FPDF_GetPageCount(docPtr);
  for (let pageIndex = 0; pageIndex < pageCount; pageIndex++) {
    throwIfAborted(signal);
    const pageObjectNumber = fn.EPDFDoc_GetPageObjectNumberByIndex(docPtr, pageIndex);
    // A page that is no object of its own has no ref the engine writes
    // through, so its annotations have no key: the file still opens.
    if (!isValidPageObjectNumber(pageObjectNumber)) continue;
    const page = toPageRef(pageObjectNumber);
    const count = fn.EPDFPage_GetAnnotCountRaw(docPtr, pageIndex);
    if (count < 0) {
      throw new EngineError(
        EngineErrorCode.Unknown,
        `EPDFPage_GetAnnotCountRaw returned ${count} for page ${pageObjectNumber}`,
      );
    }
    const entries: Array<{ ref: SyncKeyAssignment['ref']; nm: string | null; synced: boolean }> =
      [];
    const names = new Map<string, number>();
    for (let index = 0; index < count; index++) {
      const annotPtr = fn.EPDFPage_GetAnnotRaw(docPtr, pageIndex, index);
      if (!annotPtr) continue;
      try {
        const nm = readAnnotString(fn, mem, annotPtr, 'NM');
        if (nm !== null) names.set(nm, (names.get(nm) ?? 0) + 1);
        const { subtype } = pickReader(fn.FPDFAnnot_GetSubtype(annotPtr));
        entries.push({
          ref: annotationRefOf(fn, mem, docPtr, page, annotPtr, index),
          nm,
          synced: subtype !== 'widget' && subtype !== 'unsupported',
        });
      } finally {
        fn.FPDFPage_CloseAnnot(annotPtr);
      }
    }
    for (const { ref, nm, synced } of entries) {
      if (!synced) continue;
      const key: SyncKey =
        nm !== null && names.get(nm) === 1
          ? { kind: 'named', page, name: nm }
          : { kind: 'base', ref };
      assignments.push({ ref, key });
    }
  }
  return assignments;
}
