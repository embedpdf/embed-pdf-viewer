import {
  type AnnotationRef,
  EngineError,
  EngineErrorCode,
  PdfAnnotationSubtypeCode,
  annotationKey,
} from '@embedpdf/engine-core/runtime';
import { NULL_PTR, type PdfRuntimeModule } from '@embedpdf/engine-runtime';

import type { DocumentSession } from '../../../document-session/DocumentSession';
import { openAnnotRaw } from '../../annotations/internal/identity/resolveAnnotIndexRaw';
import { readAnnotBoolean } from '../../annotations/internal/read/annotationReadPrimitives';
import { readLinkedAnnotationRef } from '../../annotations/internal/read/readAnnotationRelationship';
import type { PopupLink } from '../ChangeRecord';

/** Capture the parent's side of the relationship, including a note's own open flag. */
export function readPopupLink(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  parent: AnnotationRef,
): PopupLink {
  const { fn, mem } = runtime;
  const ptr = openAnnotRaw(runtime, session, parent);
  try {
    const popup = readLinkedAnnotationRef(
      fn,
      mem,
      session.requireDocPtr(),
      ptr,
      'Popup',
      parent.page.objectNumber,
    );
    const link = { parent, popup };
    return fn.FPDFAnnot_GetSubtype(ptr) === PdfAnnotationSubtypeCode.TEXT
      ? { ...link, open: readAnnotBoolean(fn, mem, ptr, 'Open') }
      : link;
  } finally {
    fn.FPDFPage_CloseAnnot(ptr);
  }
}

/**
 * A checked peer may have changed the last editor since the capture. The
 * popup already has its /Parent from its own restore. Put back just the
 * parent's /Popup and any /Open the move changed, leaving its metadata alone.
 */
export function restorePopupLink(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  saved: PopupLink,
  current: PopupLink,
): void {
  const { fn } = runtime;
  const parent = openAnnotRaw(runtime, session, saved.parent);
  try {
    if (
      (saved.popup && annotationKey(saved.popup)) !==
      (current.popup && annotationKey(current.popup))
    ) {
      const popup = saved.popup ? openAnnotRaw(runtime, session, saved.popup) : NULL_PTR;
      try {
        if (!fn.EPDFAnnot_SetLinkedAnnot(parent, 'Popup', popup)) {
          throw new EngineError(EngineErrorCode.Unknown, 'failed to restore a popup link');
        }
      } finally {
        if (popup) fn.FPDFPage_CloseAnnot(popup);
      }
    }
    if (saved.open !== undefined && saved.open !== current.open) {
      const ok =
        saved.open === null
          ? fn.EPDFAnnot_RemoveKey(parent, 'Open')
          : fn.EPDFAnnot_SetBooleanValue(parent, 'Open', saved.open);
      if (!ok) {
        throw new EngineError(EngineErrorCode.Unknown, 'failed to restore the note open flag');
      }
    }
  } finally {
    fn.FPDFPage_CloseAnnot(parent);
  }
}
