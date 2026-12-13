import { EngineError, type AnnotationRef } from '@embedpdf/engine-core/runtime';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import { canonicalDict, exportDict, importDict } from './captures';
import { readPopupLink, restorePopupLink } from './popupLinks';
import type { DocumentSession } from '../../../document-session/DocumentSession';
import { bytesEqual } from '../../../shared/bytesEqual';
import type { CapturedObject } from '../ChangeRecord';

/** What an op is about to replace, before its comparison bytes are known. */
export type PendingCapture = Omit<CapturedObject, 'after'>;

/**
 * Capture each dictionary and its deep objects before a write. For a popup's
 * parent only the link and the shared open flag belong to this operation.
 */
export function captureBefore(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  objects: readonly {
    readonly objectNumber: number;
    readonly deep: readonly string[];
    readonly popupLink?: { readonly parent: AnnotationRef };
  }[],
): PendingCapture[] {
  const captured = new Map<number, PendingCapture>();
  for (const { objectNumber, deep, popupLink } of objects) {
    if (objectNumber <= 0 || captured.has(objectNumber)) continue;
    if (popupLink) {
      captured.set(objectNumber, {
        objectNumber,
        deep,
        before: null,
        popupLink: readPopupLink(runtime, session, popupLink.parent),
      });
    } else {
      const before = tryExportDict(runtime, session, objectNumber, deep);
      captured.set(objectNumber, { objectNumber, deep, before });
    }
  }
  return [...captured.values()];
}

/**
 * Completes captures once the op has written: each dictionary as the op left
 * it, the guard, in canonical bytes (`canonicalDict`).
 */
export function captureAfter(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  pending: readonly PendingCapture[],
): CapturedObject[] {
  return pending.map((object) => ({
    ...object,
    after: canonicalDict(runtime, session.requireDocPtr(), object.objectNumber, []),
  }));
}

/** Whether every dictionary still reads exactly as the op left it. */
export function unchangedSince(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  objects: readonly CapturedObject[],
): boolean {
  return objects.every((object) => {
    const now = tryCanonicalDict(runtime, session, object.objectNumber);
    return now !== null && bytesEqual(now, object.after);
  });
}

/**
 * Restore what the op wrote and return the captures that redo it. A dictionary
 * the op created stays as it is once nothing reaches it.
 */
export function revertObjects(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  objects: readonly CapturedObject[],
): CapturedObject[] {
  const redo = captureBefore(runtime, session, objects);
  const docPtr = session.requireDocPtr();
  for (const [index, object] of objects.entries()) {
    if (object.popupLink) {
      const current = redo[index]?.popupLink;
      if (!current) throw new Error('missing popup link for redo');
      restorePopupLink(runtime, session, object.popupLink, current);
    } else if (object.before) {
      importDict(runtime, docPtr, object.before);
    }
  }
  session.invalidateDerived();
  return captureAfter(runtime, session, redo);
}

/** A dictionary's canonical bytes, or null when there is none at that number. */
function tryCanonicalDict(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  objectNumber: number,
): Uint8Array | null {
  try {
    return canonicalDict(runtime, session.requireDocPtr(), objectNumber, []);
  } catch (error) {
    if (EngineError.is(error)) return null;
    throw error;
  }
}

/** The capture of a dictionary, or null when there is none at that number. */
function tryExportDict(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  objectNumber: number,
  deep: readonly string[],
): Uint8Array | null {
  try {
    return exportDict(runtime, session.requireDocPtr(), objectNumber, deep);
  } catch (error) {
    if (EngineError.is(error)) return null;
    throw error;
  }
}
