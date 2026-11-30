import type { FormWidget, PlacedWidget, WidgetFlags } from '@embedpdf/engine-core/runtime';
import { EngineError, EngineErrorCode, generateUuidV7 } from '@embedpdf/engine-core/runtime';
import { NULL_PTR, type PdfRuntimeModule, type Ptr } from '@embedpdf/engine-runtime';

import {
  objectNumberUnavailable,
  type DocumentSession,
} from '../../../document-session/DocumentSession';
import { writeWidgetActions } from '../../actions/internal/writeWidgetActions';
import { openAnnotRaw } from '../../annotations/internal/identity/resolveAnnotIndexRaw';
import type { AnnotationWriteContext } from '../../annotations/internal/write/annotationWriteContext';
import {
  setAnnotFlags,
  setAnnotRect,
  writeAnnotString,
} from '../../annotations/internal/write/annotationWritePrimitives';
import {
  applyWidgetStyle,
  setWidgetTurn,
} from '../../annotations/internal/write/writeWidgetAnnotation';

const WIDGET_SUBTYPE_CODE = 20; // FPDF_ANNOT_WIDGET

/**
 * Birth a widget through the annotation plane (EPDFPage_CreateAnnotRaw -
 * indirect, durable object number, no page load), place it and turn it
 * (`/MK /R`), style it with the placement's style fields through the
 * widget-plane writer (`applyWidgetStyle` - the same code the widget
 * annotation kind uses for create/patch), and give it the placement's
 * actions. Like every annotation the engine makes, it gets a fresh UUIDv7
 * `/NM`. Returns the widget's object number (`objectNumber`, which the
 * session checked, or the next free one), ready for EPDFForm_AttachWidget
 * adoption, which draws its appearance turned.
 */
export function createUnattachedWidget(
  runtime: PdfRuntimeModule,
  docPtr: Ptr,
  pageIndex: number,
  placement: PlacedWidget,
  objectNumber: number | undefined,
  ctx: AnnotationWriteContext,
): number {
  const { fn, mem } = runtime;
  const annotPtr = fn.EPDFPage_CreateAnnotRaw(
    docPtr,
    pageIndex,
    WIDGET_SUBTYPE_CODE,
    objectNumber ?? 0, // 0: the next free one
  );
  if (annotPtr === NULL_PTR && objectNumber !== undefined) {
    throw objectNumberUnavailable(objectNumber, 'taken');
  }
  if (annotPtr === NULL_PTR) {
    throw new EngineError(EngineErrorCode.Unknown, 'failed to create widget annotation');
  }
  try {
    writeAnnotString(fn, mem, annotPtr, 'NM', generateUuidV7());
    const { page: _page, rect, rotation, exportValue: _exportValue, actions, ...style } = placement;
    setAnnotRect(fn, mem, annotPtr, rect);
    if (rotation) setWidgetTurn(fn, annotPtr, rotation);
    if (Object.keys(style).length > 0) applyWidgetStyle(fn, mem, annotPtr, style, ctx);
    if (actions) writeWidgetActions(runtime, docPtr, annotPtr, actions);
    const widgetObjectNumber = fn.EPDFAnnot_GetObjectNumber(annotPtr);
    if (widgetObjectNumber <= 0) {
      throw new EngineError(EngineErrorCode.Unknown, 'widget annotation has no object number');
    }
    return widgetObjectNumber;
  } finally {
    fn.FPDFPage_CloseAnnot(annotPtr);
  }
}

/** A new widget's flags, as its source has them: a create writes none. */
export function writeWidgetFlags(
  runtime: PdfRuntimeModule,
  session: DocumentSession,
  widget: FormWidget,
  flags: WidgetFlags,
): void {
  if (!widget.ref) return;
  const annotPtr = openAnnotRaw(runtime, session, widget.ref);
  try {
    setAnnotFlags(runtime.fn, annotPtr, flags);
  } finally {
    runtime.fn.FPDFPage_CloseAnnot(annotPtr);
  }
}
