import { EngineError, EngineErrorCode, type SignatureKind } from '@embedpdf/engine-core/runtime';
import { NULL_PTR, type PdfRuntimeModule, type Ptr } from '@embedpdf/engine-runtime';

import {
  setAnnotFlags,
  setAnnotRect,
} from '../../annotations/internal/write/annotationWritePrimitives';

/** EPDF_FORMFIELD_FAMILY_SIGNATURE in public/epdf_form.h. */
const SIGNATURE_FAMILY = 7;
/** FPDF_ANNOT_WIDGET. */
const WIDGET_SUBTYPE = 20;
/** What the name of a made field starts with: `Signature1`, `Timestamp1`. */
const NAME_PREFIX: Record<SignatureKind, string> = {
  signature: 'Signature',
  timestamp: 'Timestamp',
};
/**
 * How many names are tried before the document's fields are counted, and beyond that count: an
 * empty group holds a name and is no field.
 */
const SPARE_NAMES = 64;

/**
 * Make the field a signing with no field of its own goes in, on `docPtr`: a signature field with
 * a name no other field has, and one widget of no size on the first page, set to print and
 * locked. That is how Acrobat and pyHanko make the field of a document timestamp: it shows
 * nowhere and nothing can move it.
 *
 * A name is taken by a field, or by a group of fields (`Signature1.date`), and each is refused.
 * One field takes one name at most, so a form with `fieldCount()` fields has a free one within
 * as many tries. Counting reads the whole form, so it is asked for only when that is needed.
 *
 * It is written straight to the document it is given, which is a signing candidate: the live
 * document gets the field when the signing completes, in the same revision as the signature.
 */
export function createSigningField(
  runtime: PdfRuntimeModule,
  docPtr: Ptr,
  kind: SignatureKind,
  fieldCount: () => number,
): { fieldObjectNumber: number; name: string } {
  const { fn, mem } = runtime;
  for (let number = 1; number <= SPARE_NAMES || number <= fieldCount() + SPARE_NAMES; number++) {
    const name = `${NAME_PREFIX[kind]}${number}`;
    const namePtr = mem.writeU16String(name);
    let fieldObjectNumber: number;
    try {
      // 0: the next free object number. A name another field has is refused.
      fieldObjectNumber = fn.EPDFForm_CreateField(docPtr, SIGNATURE_FAMILY, namePtr, 0);
    } finally {
      mem.free(namePtr);
    }
    if (fieldObjectNumber <= 0) continue;

    const annotPtr = fn.EPDFPage_CreateAnnotRaw(docPtr, 0, WIDGET_SUBTYPE, 0);
    if (annotPtr === NULL_PTR) {
      throw new EngineError(
        EngineErrorCode.SignatureRefused,
        'the document has no first page to put the signature field on',
      );
    }
    let widgetObjectNumber: number;
    try {
      setAnnotRect(fn, mem, annotPtr, { left: 0, top: 0, right: 0, bottom: 0 });
      setAnnotFlags(fn, annotPtr, { print: true, locked: true });
      widgetObjectNumber = fn.EPDFAnnot_GetObjectNumber(annotPtr);
    } finally {
      fn.FPDFPage_CloseAnnot(annotPtr);
    }
    if (
      widgetObjectNumber <= 0 ||
      !fn.EPDFForm_AttachWidget(docPtr, fieldObjectNumber, widgetObjectNumber, '', NULL_PTR, 0)
    ) {
      throw new EngineError(
        EngineErrorCode.Unknown,
        'the signature field could not be given its widget',
      );
    }
    removeAppearance(runtime, docPtr, widgetObjectNumber);
    return { fieldObjectNumber, name };
  }
  throw new EngineError(
    EngineErrorCode.SignatureRefused,
    `the engine could not make a field for the ${kind}: the document refused every name for it`,
  );
}

/** FPDF_ANNOT_APPEARANCEMODE_NORMAL. */
const NORMAL_APPEARANCE = 0;

/**
 * Take away the appearance a widget was given when its field adopted it. A widget of no size
 * draws nothing, and Acrobat and pyHanko give the widget of a document timestamp none.
 */
function removeAppearance(
  runtime: PdfRuntimeModule,
  docPtr: Ptr,
  widgetObjectNumber: number,
): void {
  const { fn } = runtime;
  const index = fn.EPDFPage_GetAnnotIndexByObjectNumberRaw(docPtr, 0, widgetObjectNumber);
  const annotPtr = index < 0 ? NULL_PTR : fn.EPDFPage_GetAnnotRaw(docPtr, 0, index);
  if (annotPtr === NULL_PTR) {
    throw new EngineError(
      EngineErrorCode.Unknown,
      'the widget of the signature field is not on its page',
    );
  }
  try {
    if (!fn.FPDFAnnot_SetAP(annotPtr, NORMAL_APPEARANCE, NULL_PTR)) {
      throw new EngineError(
        EngineErrorCode.Unknown,
        'the widget of the signature field kept its appearance',
      );
    }
  } finally {
    fn.FPDFPage_CloseAnnot(annotPtr);
  }
}
