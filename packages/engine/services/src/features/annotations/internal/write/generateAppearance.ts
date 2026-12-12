import { PdfAnnotationSubtypeCode, type BlendMode } from '@embedpdf/engine-core/runtime';
import type { PdfFunctions, PdfRuntimeMemory, Ptr } from '@embedpdf/engine-runtime';

import { blendModeToCode } from '../blendMode';
import { readQuadPoints } from '../read/annotationReadPrimitives';
import { setRectFromQuadPoints } from './writeTextMarkupAnnotation';
import { clearTextMarkupBlendMode, writeTextMarkupAppearance } from './writeTextMarkupAppearance';

/**
 * Bake an annotation's `/AP` normal appearance from its dictionary with
 * PDFium's generator. Only the annotation and the document are touched, so
 * a raw handle serves. `false` for a kind with no generator (widgets): the
 * annotation ships without one and viewers draw it themselves.
 */
export function generateAppearance(
  fn: PdfFunctions,
  mem: PdfRuntimeMemory,
  annotPtr: Ptr,
  blendMode?: BlendMode,
): boolean {
  const markup = writeTextMarkupAppearance(fn, mem, annotPtr, blendMode);
  if (markup !== null) return markup;
  clearTextMarkupBlendMode(fn, annotPtr);
  const subtypeCode = fn.FPDFAnnot_GetSubtype(annotPtr);
  if (
    subtypeCode === PdfAnnotationSubtypeCode.HIGHLIGHT ||
    subtypeCode === PdfAnnotationSubtypeCode.STRIKEOUT
  ) {
    const quadPoints = readQuadPoints(fn, mem, annotPtr);
    if (quadPoints.length > 0) setRectFromQuadPoints(fn, mem, annotPtr, quadPoints);
  }
  return blendMode === undefined
    ? fn.EPDFAnnot_GenerateAppearance(annotPtr)
    : fn.EPDFAnnot_GenerateAppearanceWithBlend(annotPtr, blendModeToCode(blendMode));
}
