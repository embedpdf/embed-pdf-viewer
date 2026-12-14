import type {
  AnnotationAuthority,
  AnnotationRef,
  AnnotationReplyType,
  PageObjectNumber,
} from '@embedpdf/engine-core/runtime';
import {
  authorizeAnnotationUpdate,
  EngineError,
  EngineErrorCode,
  PdfAnnotationSubtypeCode,
} from '@embedpdf/engine-core/runtime';
import { NULL_PTR, type PdfRuntimeModule, type Ptr } from '@embedpdf/engine-runtime';

import { applyEmbedMetadataOnUpdate } from './writeEmbedMetadata';
import type { DocumentSession } from '../../../../document-session/DocumentSession';
import { openAnnotRaw, openNamedAnnotRaw } from '../identity/resolveAnnotIndexRaw';
import { readAnnotBoolean } from '../read/annotationReadPrimitives';
import { readEmbedMetadata } from '../read/readEmbedMetadata';
import { RT_UNKNOWN, replyTypeToCode } from '../replyType';

/**
 * The `/IRT` + `/RT` slice of a draft or patch, normalized to the three
 * cases the writer handles.
 */
export interface RelationshipWrite {
  /**
   * undefined -> leave `/IRT` untouched
   * null      -> clear `/IRT` (+ `/RT`)
   * ref       -> set/relink `/IRT` to this parent
   */
  inReplyTo?: AnnotationRef | null;
  /** `/RT` to write; defaults to `'reply'` when a link is set without it. */
  replyType?: AnnotationReplyType;
}

/**
 * Apply the `/IRT` + `/RT` relationship to `annotPtr`; the parent is
 * opened raw, so no page is loaded. Only the reply is written: linking to a
 * parent born inline makes it an object (`/IRT` must be an indirect
 * reference), which keeps its name.
 *
 * ISO 32000 §12.5.6.2 requires the reply and its parent to share a page;
 * we enforce that here with a fast `InvalidArg` (PDFium itself only checks
 * same-document).
 */
export function writeAnnotationRelationship(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  annotPtr: Ptr,
  pageObjectNumber: PageObjectNumber,
  rel: RelationshipWrite,
): void {
  const { fn } = runtime;

  // Clear: remove /IRT and /RT; the annotation becomes top-level.
  if (rel.inReplyTo === null) {
    fn.EPDFAnnot_SetLinkedAnnot(annotPtr, 'IRT', NULL_PTR);
    fn.EPDFAnnot_SetReplyType(annotPtr, RT_UNKNOWN);
    return;
  }

  // Set / relink.
  if (rel.inReplyTo) {
    if (rel.inReplyTo.page.objectNumber !== pageObjectNumber) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `/IRT parent must be on the same page as the reply (parent page ${rel.inReplyTo.page.objectNumber}, reply page ${pageObjectNumber})`,
      );
    }
    const parentPtr = openAnnotRaw(runtime, session, rel.inReplyTo);
    try {
      linkReply(runtime, annotPtr, parentPtr, rel.replyType ?? 'reply');
    } finally {
      fn.FPDFPage_CloseAnnot(parentPtr);
    }
    return;
  }

  // inReplyTo undefined: a standalone /RT change only applies if the
  // annotation already has an /IRT link (RT without IRT is meaningless per
  // ISO 32000 §12.5.6.2). Silently skip otherwise.
  if (rel.replyType !== undefined) {
    const linkedPtr = fn.FPDFAnnot_GetLinkedAnnot(annotPtr, 'IRT');
    if (linkedPtr) {
      try {
        fn.EPDFAnnot_SetReplyType(annotPtr, replyTypeToCode(rel.replyType));
      } finally {
        fn.FPDFPage_CloseAnnot(linkedPtr);
      }
    }
  }
}

/**
 * Link a popup to the annotation it shows, in both directions: the popup's
 * `/Parent` and the parent's `/Popup` (ISO 32000-2 §12.5.6.14). `null`
 * unlinks it. A previous parent loses its `/Popup` when it pointed at this
 * popup. Returns the parent's name, as the annotation the link wrote.
 */
export function writePopupParent(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  popupPtr: Ptr,
  pageObjectNumber: PageObjectNumber,
  parent: AnnotationRef | null,
  previousParent: AnnotationRef | null,
): AnnotationRef | null {
  const { fn } = runtime;
  if (previousParent) {
    const previousPtr = openAnnotRaw(runtime, session, previousParent);
    try {
      const linkedPtr = fn.FPDFAnnot_GetLinkedAnnot(previousPtr, 'Popup');
      if (linkedPtr) {
        const pointsHere =
          fn.EPDFAnnot_GetObjectNumber(linkedPtr) === fn.EPDFAnnot_GetObjectNumber(popupPtr);
        fn.FPDFPage_CloseAnnot(linkedPtr);
        if (pointsHere) fn.EPDFAnnot_SetLinkedAnnot(previousPtr, 'Popup', NULL_PTR);
      }
    } finally {
      fn.FPDFPage_CloseAnnot(previousPtr);
    }
  }

  if (parent === null) {
    fn.EPDFAnnot_SetLinkedAnnot(popupPtr, 'Parent', NULL_PTR);
    return null;
  }
  if (parent.page.objectNumber !== pageObjectNumber) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `a popup's parent must be on the same page (parent page ${parent.page.objectNumber}, popup page ${pageObjectNumber})`,
    );
  }
  const { annotPtr: parentPtr, name } = openNamedAnnotRaw(runtime, session, parent);
  try {
    linkPopup(runtime, popupPtr, parentPtr);
    return name;
  } finally {
    fn.FPDFPage_CloseAnnot(parentPtr);
  }
}

/** Make `annotPtr` a reply of `type` to `parentPtr`: `/IRT` and `/RT`. */
export function linkReply(
  runtime: PdfRuntimeModule,
  annotPtr: Ptr,
  parentPtr: Ptr,
  type: AnnotationReplyType,
): void {
  const { fn } = runtime;
  if (!fn.EPDFAnnot_SetLinkedAnnot(annotPtr, 'IRT', parentPtr)) {
    throw new EngineError(EngineErrorCode.Unknown, 'failed to set /IRT linked annotation');
  }
  fn.EPDFAnnot_SetReplyType(annotPtr, replyTypeToCode(type));
}

/** Link both ways and report whether the popup changed its note's open flag. */
export function linkPopup(
  runtime: PdfRuntimeModule,
  popupPtr: Ptr,
  parentPtr: Ptr,
  authority?: AnnotationAuthority,
): boolean {
  const { fn } = runtime;
  assertNoOtherPopup(runtime, popupPtr, parentPtr);
  if (
    !fn.EPDFAnnot_SetLinkedAnnot(popupPtr, 'Parent', parentPtr) ||
    !fn.EPDFAnnot_SetLinkedAnnot(parentPtr, 'Popup', popupPtr)
  ) {
    throw new EngineError(EngineErrorCode.Unknown, 'failed to link a popup to its parent');
  }
  return syncNoteOpen(runtime, popupPtr, parentPtr, authority);
}

/**
 * An annotation has one popup: a second is refused, naming the first.
 * Deleting a popup clears its parent's link, so delete, then create.
 */
function assertNoOtherPopup(runtime: PdfRuntimeModule, popupPtr: Ptr, parentPtr: Ptr): void {
  const { fn } = runtime;
  const existingPtr = fn.FPDFAnnot_GetLinkedAnnot(parentPtr, 'Popup');
  if (!existingPtr) return;
  const existing = fn.EPDFAnnot_GetObjectNumber(existingPtr);
  fn.FPDFPage_CloseAnnot(existingPtr);
  if (existing === fn.EPDFAnnot_GetObjectNumber(popupPtr)) return;
  throw new EngineError(
    EngineErrorCode.InvalidArg,
    `the annotation already has a popup (object ${existing}); delete it first`,
    { details: { field: 'parent', popupObjectNumber: existing } },
  );
}

/**
 * A note and its popup hold one `/Open`, kept equal. On linking, the
 * popup's wins when it has one, else it takes the note's. Other parents
 * keep theirs.
 */
function syncNoteOpen(
  runtime: PdfRuntimeModule,
  popupPtr: Ptr,
  parentPtr: Ptr,
  authority?: AnnotationAuthority,
): boolean {
  const { fn, mem } = runtime;
  if (fn.FPDFAnnot_GetSubtype(parentPtr) !== PdfAnnotationSubtypeCode.TEXT) return false;
  const popupOpen = readAnnotBoolean(fn, mem, popupPtr, 'Open');
  const noteOpen = readAnnotBoolean(fn, mem, parentPtr, 'Open');
  if (popupOpen === null) {
    if (noteOpen !== null) setOpen(runtime, popupPtr, noteOpen);
    return false;
  }
  const changed = popupOpen !== (noteOpen ?? false);
  if (changed && authority) {
    const owner = readEmbedMetadata(fn, mem, parentPtr) ?? {};
    const actor = authorizeAnnotationUpdate(authority, owner, undefined);
    applyEmbedMetadataOnUpdate(fn, mem, parentPtr, actor);
  }
  setOpen(runtime, parentPtr, popupOpen);
  return changed;
}

/**
 * Write `open` on the other half of a note and its popup: `target` is the
 * note's popup, or the popup's parent. Only a note shares it: `null` when
 * `target` is another parent, which keeps its own. Returns the name of the
 * annotation it wrote.
 */
export function writeLinkedOpen(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  target: AnnotationRef,
  open: boolean,
  onlyNote: boolean,
  opener?: string,
): AnnotationRef | null {
  const { fn } = runtime;
  const { annotPtr: targetPtr, name } = openNamedAnnotRaw(runtime, session, target);
  try {
    if (onlyNote && fn.FPDFAnnot_GetSubtype(targetPtr) !== PdfAnnotationSubtypeCode.TEXT) {
      return null;
    }
    setOpen(runtime, targetPtr, open);
    // The shared flag travels in the note's record. Attribute that edit
    // to the opener without changing the note's owner or group.
    if (onlyNote && opener) {
      applyEmbedMetadataOnUpdate(fn, runtime.mem, targetPtr, { userId: opener });
    }
    return name;
  } finally {
    fn.FPDFPage_CloseAnnot(targetPtr);
  }
}

function setOpen(runtime: PdfRuntimeModule, annotPtr: Ptr, open: boolean): void {
  if (!runtime.fn.EPDFAnnot_SetBooleanValue(annotPtr, 'Open', open)) {
    throw new EngineError(EngineErrorCode.Unknown, 'EPDFAnnot_SetBooleanValue returned false');
  }
}
