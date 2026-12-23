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
 * How many names are tried. Each try looks through the form, which anyone may have made: without
 * a limit, a large one could keep the engine busy for as long as it likes.
 */
const MAX_NAMES = 1000;

/**
 * Make the field a signing with no field of its own goes in, on `docPtr`: a signature field with
 * a name no other field has, and one widget of no size on the first page, set to print and
 * locked. That is how Acrobat and pyHanko make the field of a document timestamp: it shows
 * nowhere and nothing can move it.
 *
 * The field and its widget are one object. A validator that judges what was added to a certified
 * document may look for the signature on the annotation in the page's `/Annots`. DSS, which the
 * European Commission publishes, does: given a widget apart from its field, it warns of changes
 * the certification doesn't allow.
 *
 * A name is taken by a field of any kind, or by a group of fields (`Signature1.date`).
 *
 * It is written straight to the document it is given, which is a signing candidate: the live
 * document gets the field when the signing completes, in the same revision as the signature.
 */
export function createSigningField(
  runtime: PdfRuntimeModule,
  docPtr: Ptr,
  kind: SignatureKind,
): { fieldObjectNumber: number; name: string } {
  const objectNumber = createHiddenWidget(runtime, docPtr);
  const name = makeSignatureField(runtime, docPtr, objectNumber, kind);
  removeAppearance(runtime, docPtr, objectNumber);
  return { fieldObjectNumber: objectNumber, name };
}

/** A widget of no size on the first page, not a field's yet. Returns its object number. */
function createHiddenWidget(runtime: PdfRuntimeModule, docPtr: Ptr): number {
  const { fn, mem } = runtime;
  const annotPtr = fn.EPDFPage_CreateAnnotRaw(docPtr, 0, WIDGET_SUBTYPE, 0);
  if (annotPtr === NULL_PTR) {
    throw new EngineError(
      EngineErrorCode.SignatureRefused,
      'the document has no first page to put the signature field on',
    );
  }
  try {
    setAnnotRect(fn, mem, annotPtr, { left: 0, top: 0, right: 0, bottom: 0 });
    setAnnotFlags(fn, annotPtr, { print: true, locked: true });
    return fn.EPDFAnnot_GetObjectNumber(annotPtr);
  } finally {
    fn.FPDFPage_CloseAnnot(annotPtr);
  }
}

/** Turn the widget `objectNumber` into a signature field, under the first free name. */
function makeSignatureField(
  runtime: PdfRuntimeModule,
  docPtr: Ptr,
  objectNumber: number,
  kind: SignatureKind,
): string {
  const { fn, mem } = runtime;
  for (let number = 1; number <= MAX_NAMES; number++) {
    const name = `${NAME_PREFIX[kind]}${number}`;
    const namePtr = mem.writeU16String(name);
    try {
      // A name another field has is refused, and nothing is written.
      if (fn.EPDFForm_CreateMergedField(docPtr, SIGNATURE_FAMILY, namePtr, objectNumber, '')) {
        return name;
      }
    } finally {
      mem.free(namePtr);
    }
  }
  throw new EngineError(
    EngineErrorCode.SignatureRefused,
    `the engine could not make a field for the ${kind}: the document refused ${MAX_NAMES} names for it`,
  );
}

/** FPDF_ANNOT_APPEARANCEMODE_NORMAL. */
const NORMAL_APPEARANCE = 0;

/**
 * Take away the appearance the widget was given when it became a field. A widget of no size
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
