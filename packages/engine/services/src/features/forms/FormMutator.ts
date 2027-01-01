import type {
  FieldPosition,
  FieldScriptWrite,
  FormFieldDisplay,
  FormFieldDraft,
  FormField,
  FormFieldKind,
  FormFieldPatch,
  FormFieldRef,
  SignatureAppearanceBytes,
  FormFieldValue,
  FormRepairResult,
  FormResetResult,
  FormSetValueResult,
  FormWidget,
  ListPosition,
  MutationMeta,
  PdfCoordinates,
  WidgetFlags,
  WidgetPlacement,
} from '@embedpdf/engine-core/runtime';
import {
  addedToggleStates,
  addedWidgetChecked,
  assertTakesImage,
  assertTakesImageDraft,
  assignmentAfter,
  checkedPlaceholder,
  checkedPurpose,
  defaultEntryOfDraft,
  draftAssignment,
  EngineError,
  EngineErrorCode,
  fieldAfterReset,
  fieldAfterValue,
  fitWidgetToFamily,
  formatsEqual,
  formatWriteOf,
  formFieldAfter,
  formWidget,
  groupIdOfAssignment,
  imageFieldWidgetActions,
  isAtDefault,
  placedWidgetOf,
  pressWriteOf,
  reorderedList,
  scriptsOfFormat,
  takesImageWriteOf,
  toPageRef,
  valueEntriesEqual,
  type FormValueEntry,
  type ToggleFieldWidget,
} from '@embedpdf/engine-core/runtime';
import type { AnnotationActor, AnnotationRef, PlacedWidget } from '@embedpdf/engine-core/runtime';
import { NULL_PTR, type PdfRuntimeModule, type Ptr } from '@embedpdf/engine-runtime';

import type { DocumentSession } from '../../document-session/DocumentSession';
import { throwIfAborted } from '../../shared/abort';
import { withI32Array, withScratch, withScratchN } from '../../runtime/memory/scratch';
import { U64_BYTES, pokeU64 } from '../../runtime/memory/u64';
import { fontWriteContext, type FontRegistrar } from '../fonts';
import { createUnattachedWidget, writeWidgetFlags } from './internal/authorWidget';
import { flagMasks } from './internal/fieldFlagBits';
import { acquireFormModel } from './internal/formModelCache';
import { assertFieldNotLocked, fieldLocksOf, readFieldLocks } from './internal/signatureLocks';
import { formMutationMeta, redrawnByValue } from './internal/formMutationMeta';
import { bakeWidgetAppearance, clearWidgetMark } from '../signature/internal/appearance';
import {
  PageIndexLookup,
  readButtonPresses,
  readWidgetIcon,
  setWidgetIcon,
  writeWidgetPress,
} from './internal/buttonImage';
import { exactBuffer, pictureFormatOf } from '../annotations/internal/pictureFormat';
import { drawingFor } from '../annotations/internal/write/stampDrawing';
import {
  readSignaturesFromModel,
  withSignatureModel,
} from '../signature/internal/readSignatureModel';
import {
  readCalculationOrder,
  sameOrder,
  writeCalculationOrder,
  type OrderChange,
} from './internal/calculationOrder';
import {
  readForAnyoneEntry,
  stampFieldCreation,
  writeFieldForAnyone,
  writeFieldGroup,
  writeFieldPlaceholder,
  writeFieldPurpose,
} from './internal/fieldAttribution';
import { writeFieldScripts } from './internal/fieldScripts';
import { writeFieldEntry, writeSelectedIndices } from './internal/fieldValues';
import { withWideStringArray } from '../../runtime/memory/wideStringArray';
import { readFieldAt } from './internal/readFormSnapshot';
import {
  fieldObjectNumberOf,
  resolveFieldRef,
  type ResolvedField,
} from './internal/resolveFieldRef';
import { AnnotationMutator } from '../annotations/AnnotationMutator';
import { promoteInlineAnnotations } from '../annotations/internal/write/promoteInlineAnnotations';
import { readUtf16String, withUtf16String } from '../../runtime/memory/strings';

// Mirrors EPDF_FORMFIELD_FAMILY_* in public/epdf_form.h.
const FAMILY_CODE = {
  pushbutton: 1,
  checkbox: 2,
  radio: 3,
  text: 4,
  combobox: 5,
  listbox: 6,
  signature: 7,
} as const;

/** Widgets a single value write can touch; far above any real form. */
/** `EPDF_FORM_DISPLAY_*`: Acrobat's `Field.display` values. */
const DISPLAY_CODE = { visible: 0, hidden: 1, noPrint: 2, noView: 3 } as const;
const CHANGED_WIDGETS_CAPACITY = 256;

// Mirrors EPDF_FORM_REPAIR_* in public/epdf_form.h.
const REPAIR_BAKE_APPEARANCES = 0x1;

/** The kinds that hold a value: the ones `reset` puts back. */
const VALUE_FAMILIES: ReadonlySet<FormFieldKind> = new Set([
  'text',
  'checkbox',
  'radio',
  'combobox',
  'listbox',
]);

/**
 * Write side of the forms feature. Every method is a validate-then-apply
 * transaction over the native EPDFForm_* write API: a failed call leaves
 * the document untouched (on layers: nothing promoted), and each success
 * bumps the session's mutation sequence so version-keyed caches rebuild.
 */
/**
 * A form write's result as the mutator gives it: the fields, without the
 * widget rows, which the change that ran it reads (`withWidgetRows`).
 */
export type FieldWriteResult<T> = Omit<T, 'widgets'>;

export class FormMutator {
  constructor(
    private readonly runtime: PdfRuntimeModule,
    private readonly session: DocumentSession,
    /** The thread's registered fonts: what a widget's `fontFamily` may name, besides the standard and document fonts. */
    private readonly fonts?: FontRegistrar,
  ) {}

  /**
   * Set a field's value: what engine-core's rules (`fieldAfterValue`) leave
   * the field holding. The value and its drawing are all it writes, as every
   * PDF app does, so a signature made before it keeps its verdict; one that
   * leaves the field as it was writes nothing.
   */
  setValue(
    ref: FormFieldRef,
    value: FormFieldValue,
    signal: AbortSignal,
  ): FieldWriteResult<FormSetValueResult<PdfCoordinates>> {
    throwIfAborted(signal);
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);

    const docPtr = this.session.requireDocPtr();
    const before = readFieldAt(
      this.runtime,
      model,
      resolved.fieldIndex,
      docPtr,
      fieldLocksOf(this.runtime, this.session),
    );
    const after = fieldAfterValue({ field: before, widgets: [] }, value).field;
    const changed = this.writeFieldAfter(resolved.fieldObjectNumber, before, after);
    return this.readBack(resolved.fieldObjectNumber, changed ?? []);
  }

  /**
   * Show, hide or keep from printing every widget of a field, as a script's
   * `Field.display` does: only the four flags it names change.
   */
  setDisplay(
    ref: FormFieldRef,
    display: FormFieldDisplay,
    signal: AbortSignal,
  ): FieldWriteResult<FormSetValueResult<PdfCoordinates>> {
    throwIfAborted(signal);
    const resolved = resolveFieldRef(
      this.runtime,
      acquireFormModel(this.runtime, this.session),
      ref,
    );
    this.assertWritable(resolved);
    const docPtr = this.session.requireDocPtr();
    const changed = this.withChangedWidgets((buf, cap, countPtr) =>
      this.runtime.fn.EPDFForm_SetFieldDisplay(
        docPtr,
        resolved.fieldObjectNumber,
        DISPLAY_CODE[display],
        buf,
        cap,
        countPtr,
      ),
    );
    if (changed === null) {
      throw new EngineError(EngineErrorCode.Unknown, 'the field could not be shown or hidden');
    }
    // Flags draw nothing: no picture changes.
    return this.readBack(resolved.fieldObjectNumber, changed, false);
  }

  /**
   * Draw a text field's or dropdown's widgets with `text` (a format script's
   * result) without changing its value. A widget that can't be drawn (its
   * field has no default appearance) keeps its look, as in a value write.
   */
  setAppearanceText(
    ref: FormFieldRef,
    text: string,
    signal: AbortSignal,
  ): FieldWriteResult<FormSetValueResult<PdfCoordinates>> {
    throwIfAborted(signal);
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);
    const docPtr = this.session.requireDocPtr();
    const field = readFieldAt(
      this.runtime,
      model,
      resolved.fieldIndex,
      docPtr,
      fieldLocksOf(this.runtime, this.session),
    );
    if (field.kind !== 'text' && field.kind !== 'combobox') {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `appearance text does not apply to a ${field.kind} field`,
      );
    }
    const changed = withUtf16String(this.runtime.mem, text, (textPtr) =>
      this.withChangedWidgets((buf, cap, countPtr) =>
        this.runtime.fn.EPDFForm_SetFieldAppearanceText(
          docPtr,
          resolved.fieldObjectNumber,
          textPtr,
          buf,
          cap,
          countPtr,
        ),
      ),
    );
    // Which widgets were drawn before one couldn't be isn't told: each counts as drawn.
    const drawn = changed ?? field.widgets.map((widget) => widget.objectNumber);
    return this.readBack(resolved.fieldObjectNumber, drawn, true);
  }

  /**
   * The meta of a value write that changed no page list: the cloud layer
   * computes its own cache delta server-side.
   */
  private emptyMeta(): MutationMeta {
    return { affectedPages: [], cacheDelta: null, ...this.session.writeStamp() };
  }

  /**
   * Put fields back to their default value: the ones named, or, with
   * `refs` absent, every field of the form. Fields that hold no value are
   * skipped; so, in a whole-form reset, are fields stored inline or locked
   * by a signature (named, they are refused). Every field is checked before
   * the first write. Returns the fields that changed.
   */
  reset(
    refs: FormFieldRef[] | undefined,
    signal: AbortSignal,
  ): FieldWriteResult<FormResetResult<PdfCoordinates>> {
    throwIfAborted(signal);
    const model = acquireFormModel(this.runtime, this.session);
    const targets =
      refs === undefined ? this.wholeFormTargets(model) : this.namedTargets(model, refs);
    throwIfAborted(signal);

    // Each field as engine-core's rules (`fieldAfterReset`) put it back; one
    // already at its default is left alone.
    const written = targets
      .filter((field) => !isAtDefault(field))
      .flatMap((before) => {
        const after = fieldAfterReset({ field: before, widgets: [] }).field;
        const changed = this.writeFieldAfter(fieldObjectNumberOf(before), before, after);
        return changed ? [{ before, changed }] : [];
      });
    if (written.length > 0) this.session.invalidateDerived();

    const fields: FormField<PdfCoordinates>[] = [];
    const changedWidgets: FormWidget[] = [];
    const redrawnWidgets: FormWidget[] = [];
    for (const { before, changed } of written) {
      const after = this.readBackField(fieldObjectNumberOf(before));
      if (changed.length === 0 && valueEntriesEqual(before.valueEntry, after.valueEntry)) continue;
      fields.push(after);
      const changedSet = new Set(changed);
      const fieldWidgets = after.widgets
        .filter((widget) => changedSet.has(widget.objectNumber))
        .map((widget) => formWidget(widget.objectNumber, widget.page));
      changedWidgets.push(...fieldWidgets);
      redrawnWidgets.push(...redrawnByValue(after.kind, fieldWidgets));
    }
    return {
      fields,
      meta: formMutationMeta(
        this.session.writeStamp(),
        fields.map((field) => field.ref),
        changedWidgets,
        redrawnWidgets,
      ),
    };
  }

  /** Every field a whole-form reset puts back: those with a value, written directly, unlocked. */
  private wholeFormTargets(model: Ptr): FormField<PdfCoordinates>[] {
    const docPtr = this.session.requireDocPtr();
    const locks = readFieldLocks(this.runtime, this.session);
    const targets: FormField<PdfCoordinates>[] = [];
    const count = this.runtime.fn.EPDFForm_CountFields(model);
    for (let index = 0; index < count; index++) {
      const field = readFieldAt(
        this.runtime,
        model,
        index,
        docPtr,
        fieldLocksOf(this.runtime, this.session),
      );
      if (!VALUE_FAMILIES.has(field.kind) || field.ref.kind !== 'objectNumber') continue;
      if (locks?.(field.name)) continue;
      targets.push(field);
    }
    return targets;
  }

  /** The named fields with a value, each once; one that can't be written is refused. */
  private namedTargets(model: Ptr, refs: FormFieldRef[]): FormField<PdfCoordinates>[] {
    const docPtr = this.session.requireDocPtr();
    const seen = new Set<number>();
    const targets: FormField<PdfCoordinates>[] = [];
    for (const ref of refs) {
      const resolved = resolveFieldRef(this.runtime, model, ref);
      const field = readFieldAt(
        this.runtime,
        model,
        resolved.fieldIndex,
        docPtr,
        fieldLocksOf(this.runtime, this.session),
      );
      if (!VALUE_FAMILIES.has(field.kind) || seen.has(resolved.fieldObjectNumber)) continue;
      this.assertWritable(resolved);
      seen.add(resolved.fieldObjectNumber);
      targets.push(field);
    }
    return targets;
  }

  repair(bakeAppearances: boolean, signal: AbortSignal): FormRepairResult {
    throwIfAborted(signal);
    const { fn, mem } = this.runtime;
    const flags = bakeAppearances ? REPAIR_BAKE_APPEARANCES : 0;

    const report = withScratch(mem, 24, (reportPtr) => {
      const ok = fn.EPDFForm_Repair(this.session.requireDocPtr(), flags, reportPtr);
      if (!ok) {
        throw new EngineError(EngineErrorCode.Unknown, 'form repair failed');
      }
      return {
        acroformCreated: Number(mem.peek(reportPtr, 'i32', 0)) !== 0,
        fieldsLinked: Number(mem.peek(reportPtr, 'i32', 4)),
        widgetsLinked: Number(mem.peek(reportPtr, 'i32', 8)),
        fieldsUnrepairable: Number(mem.peek(reportPtr, 'i32', 12)),
        appearancesBaked: Number(mem.peek(reportPtr, 'i32', 16)),
        needsAppearancesCleared: Number(mem.peek(reportPtr, 'i32', 20)) !== 0,
      };
    });

    this.session.invalidateDerived();
    return { ...report, meta: this.emptyMeta() };
  }

  /**
   * Create a field and (optionally) its widgets as one change: native
   * field creation, widget birth through the annotation plane, adoption,
   * then field-plane setters, stamped as `actor` created it. Everything a
   * caller can get wrong is checked before the first write; any failure
   * after it aborts the job's layer transaction, so a rejected draft creates
   * nothing.
   */
  createField(
    draft: FormFieldDraft<PdfCoordinates>,
    signal: AbortSignal,
    actor: AnnotationActor,
    numbers: {
      /** The field's object number; the next free one when absent. */
      readonly objectNumber?: number;
      /** Its widgets', in `draft.widgets` order; the next free ones when absent. */
      readonly widgetObjectNumbers?: readonly number[];
    } = {},
  ): { field: FormField<PdfCoordinates>; calculationOrder: OrderChange | null } {
    const { objectNumber, calculationOrder } = this.writeField(draft, signal, actor, numbers);
    return { field: this.readBackField(objectNumber), calculationOrder };
  }

  /**
   * {@link createField} without reading the field back: its object number
   * and its widgets, in `draft.widgets` order. For a caller that makes many
   * fields and reads them once at the end, since each read after a write
   * builds the form's model again.
   */
  writeField(
    draft: FormFieldDraft<PdfCoordinates>,
    signal: AbortSignal,
    actor: AnnotationActor,
    numbers: {
      readonly objectNumber?: number;
      readonly widgetObjectNumbers?: readonly number[];
    } = {},
  ): { objectNumber: number; widgets: FormWidget[]; calculationOrder: OrderChange | null } {
    throwIfAborted(signal);
    const { fn } = this.runtime;
    const docPtr = this.session.requireDocPtr();

    const placements = (draft.widgets ?? []).map((placement) =>
      placedWidgetOf(fitWidgetToFamily(draft.kind, placement)),
    );
    const pageIndexes = placements.map((placement) => this.preflightPlacement(placement));
    // A new field names no values in a list: each checkbox's or radio button's on-state is its value.
    const onStates = placements.map((placement) => exportValueOf(draft.kind, placement));
    // The default is checked against the draft before anything is written,
    // and so are who fills it in, the purpose, the placeholder, the format
    // and whether it takes an image.
    defaultEntryOfDraft(draft);
    const assignment = draftAssignment(draft);
    const purpose = checkedPurpose(draft.purpose);
    const placeholder = checkedPlaceholder(draft.placeholder);
    const format = formatWriteOf(draft, draft.kind) ?? null;
    const takesImage = takesImageWriteOf(draft, draft.kind);
    assertTakesImageDraft(takesImage, placements);
    if ('maxLength' in draft && draft.maxLength !== undefined) {
      if (!Number.isInteger(draft.maxLength) || draft.maxLength <= 0) {
        throw new EngineError(
          EngineErrorCode.InvalidArg,
          `maxLength must be a positive integer, got ${draft.maxLength}`,
          { details: { field: 'maxLength' } },
        );
      }
    }
    const { objectNumber, widgetObjectNumbers } = numbers;
    if (widgetObjectNumbers && widgetObjectNumbers.length !== placements.length) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `forms.create needs one widget object number per widget: ${widgetObjectNumbers.length} for ${placements.length}`,
        { details: { field: 'widgetObjectNumbers' } },
      );
    }
    if (objectNumber !== undefined) this.session.claimObjectNumber(objectNumber);
    for (const number of widgetObjectNumbers ?? []) this.session.claimObjectNumber(number);
    throwIfAborted(signal);

    // A failure from here on aborts the job's layer transaction, which takes
    // back the field, its widgets and any parent's /Kids together.
    const fieldObjectNumber = this.createFieldNode(draft, objectNumber);
    this.configureNewField(draft, fieldObjectNumber);
    // A format is the field's format and keystroke scripts, composed from its pattern.
    if (format) {
      writeFieldScripts(
        this.runtime,
        docPtr,
        fieldObjectNumber,
        undefined,
        scriptsOfFormat(format),
      );
    }
    stampFieldCreation(this.runtime, docPtr, fieldObjectNumber, actor);
    // An unassigned field holds neither entry.
    if (assignment.kind === 'group') {
      writeFieldGroup(this.runtime, docPtr, fieldObjectNumber, assignment.groupId);
    }
    if (assignment.kind === 'anyone') {
      writeFieldForAnyone(this.runtime, docPtr, fieldObjectNumber, true);
    }
    if (purpose !== null) writeFieldPurpose(this.runtime, docPtr, fieldObjectNumber, purpose);
    if (placeholder !== null) {
      writeFieldPlaceholder(this.runtime, docPtr, fieldObjectNumber, placeholder);
    }
    const widgets = placements.map((placement, at) => {
      const widgetObjectNumber = createUnattachedWidget(
        this.runtime,
        docPtr,
        pageIndexes[at]!,
        // An image field is the import-icon script on each widget's press.
        takesImage
          ? { ...placement, actions: imageFieldWidgetActions(placement.actions) }
          : placement,
        widgetObjectNumbers?.[at],
        fontWriteContext(this.runtime, this.session, this.fonts),
      );
      // A new field is never merged, so no split number is needed.
      if (
        !fn.EPDFForm_AttachWidget(
          docPtr,
          fieldObjectNumber,
          widgetObjectNumber,
          onStates[at]!,
          NULL_PTR, // the value is the on-state name
          0,
        )
      ) {
        throw new EngineError(EngineErrorCode.Unknown, 'widget adoption failed');
      }
      return formWidget(widgetObjectNumber, placement.page);
    });
    const calculationOrder = this.followCalculateScript(
      fieldObjectNumber,
      draft.actions?.calculate,
    );
    this.session.invalidateDerived();
    return { objectNumber: fieldObjectNumber, widgets, calculationOrder };
  }

  /** EPDFForm_DeleteField: unlink the field and detach its kid widgets. */
  private nativeDeleteField(fieldObjectNumber: number): boolean {
    const { fn, mem } = this.runtime;
    return withScratchN(mem, [256 * 4, U64_BYTES], ([buf, countPtr]) => {
      // `unsigned long*`: 8 bytes on native, 4 on wasm32 — zero the whole slot.
      pokeU64(mem, countPtr, 0);
      return fn.EPDFForm_DeleteField(
        this.session.requireDocPtr(),
        fieldObjectNumber,
        buf,
        256,
        countPtr,
      );
    });
  }

  /** Check a widget placement before anything is written; returns its page index. */
  private preflightPlacement(placement: PlacedWidget): number {
    const record = this.session.resolvePageRef(placement.page);
    const { left, bottom, right, top } = placement.rect;
    if (![left, bottom, right, top].every(Number.isFinite)) {
      throw new EngineError(EngineErrorCode.InvalidArg, 'widget rect must be finite numbers', {
        details: { field: 'rect' },
      });
    }
    return record.pageIndex;
  }

  /**
   * The native field node, linked into the tree, at `objectNumber` (checked
   * by the session) or the next free number.
   */
  private createFieldNode(draft: FormFieldDraft<PdfCoordinates>, objectNumber?: number): number {
    const { fn, mem } = this.runtime;
    const namePtr = mem.writeU16String(draft.name);
    let fieldObjectNumber: number;
    try {
      fieldObjectNumber = fn.EPDFForm_CreateField(
        this.session.requireDocPtr(),
        FAMILY_CODE[draft.kind],
        namePtr,
        objectNumber ?? 0, // 0: the next free one
      );
    } finally {
      mem.free(namePtr);
    }
    if (fieldObjectNumber <= 0) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `cannot create field "${draft.name}" (name conflict or invalid)`,
      );
    }
    return fieldObjectNumber;
  }

  /** The draft's field-plane settings, on a field just created. */
  private configureNewField(
    draft: FormFieldDraft<PdfCoordinates>,
    fieldObjectNumber: number,
  ): void {
    const { fn } = this.runtime;
    const docPtr = this.session.requireDocPtr();

    const { setBits, clearBits } = flagMasks(
      draft as unknown as Record<string, boolean | undefined>,
    );
    if (setBits !== 0 || clearBits !== 0) {
      fn.EPDFForm_SetFieldFlags(docPtr, fieldObjectNumber, setBits, clearBits);
    }
    if ('options' in draft && draft.options) {
      this.applyOptions(fieldObjectNumber, draft.options);
    }
    this.writeDefault(fieldObjectNumber, { kind: 'none' }, defaultEntryOfDraft(draft));
    if ('maxLength' in draft && draft.maxLength !== undefined) {
      if (!fn.EPDFForm_SetFieldMaxLen(docPtr, fieldObjectNumber, draft.maxLength)) {
        throw new EngineError(EngineErrorCode.InvalidArg, 'maxLength rejected');
      }
    }
    if (draft.alternateName !== undefined) {
      this.applyWideSetter(
        fn.EPDFForm_SetFieldAlternateName,
        fieldObjectNumber,
        draft.alternateName,
        'alternate name rejected',
      );
    }
    if (draft.mappingName !== undefined) {
      this.applyWideSetter(
        fn.EPDFForm_SetFieldMappingName,
        fieldObjectNumber,
        draft.mappingName,
        'mapping name rejected',
      );
    }
    if (draft.actions) {
      writeFieldScripts(this.runtime, docPtr, fieldObjectNumber, undefined, draft.actions);
    }
  }

  /**
   * Draw a mark (a PNG, a JPEG or a one-page PDF) into every widget of an
   * unsigned signature field: the visual "sign" of a viewer without a
   * signer. `null` takes the mark out again: each widget that has one draws
   * the field's box, in its style. The field's value stays empty and nothing
   * is sealed; a signed field is refused (its appearance is part of what the
   * signature covers).
   */
  setSignatureAppearance(
    ref: FormFieldRef,
    mark: SignatureAppearanceBytes | null,
    signal: AbortSignal,
  ): { field: FormField<PdfCoordinates> } {
    throwIfAborted(signal);
    const docPtr = this.session.requireDocPtr();
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);
    const before = readFieldAt(
      this.runtime,
      model,
      resolved.fieldIndex,
      docPtr,
      fieldLocksOf(this.runtime, this.session),
    );
    if (before.kind !== 'signature') {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `'${before.name}' is a ${before.kind} field, not a signature field`,
      );
    }
    const signed = withSignatureModel(this.runtime, docPtr, (signatures) =>
      readSignaturesFromModel(this.runtime, signatures).some(
        (s) =>
          s.signed &&
          s.field.kind === 'objectNumber' &&
          s.field.objectNumber === resolved.fieldObjectNumber,
      ),
    );
    if (signed) {
      throw new EngineError(
        EngineErrorCode.ProtectedDocument,
        `'${before.name}' is signed; its appearance is sealed with the signature`,
      );
    }
    if (before.widgets.length === 0) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `'${before.name}' has no widget to draw into`,
      );
    }
    const drawings = this.session.drawingIndex();
    for (const widget of before.widgets) {
      if (mark === null) clearWidgetMark(this.runtime, docPtr, widget);
      else bakeWidgetAppearance(this.runtime, docPtr, drawings, widget, mark);
    }
    this.session.invalidateDerived();
    return { field: this.readBackField(resolved.fieldObjectNumber) };
  }

  /**
   * Put an image (a PNG, a JPEG or a one-page PDF) in every widget of a
   * push button, or take it out (`null`): an image field, as Acrobat writes
   * one. The image is a drawing of the document (`drawingFor`), found
   * again when the document holds it already, and each widget names it as
   * its icon (`/MK /I`) and draws its look from it, as its `layout` says;
   * the layout is left as it is. `null` takes the icon out of each widget
   * that has one, which draws its box again. A field locked by a signature
   * is refused (`assertWritable`).
   */
  setButtonImage(
    ref: FormFieldRef,
    image: Uint8Array | null,
    signal: AbortSignal,
  ): { field: FormField<PdfCoordinates> } {
    throwIfAborted(signal);
    const { fn, mem } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);
    const before = readFieldAt(
      this.runtime,
      model,
      resolved.fieldIndex,
      docPtr,
      fieldLocksOf(this.runtime, this.session),
    );
    if (before.kind !== 'pushbutton') {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `'${before.name}' is a ${before.kind} field, not a push button`,
      );
    }
    const widgets = before.widgets.filter((widget) => widget.ref !== null);
    if (image !== null && widgets.length === 0) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `'${before.name}' has no widget to show an image in`,
      );
    }
    let drawing = 0;
    if (image !== null) {
      const bytes = exactBuffer(image);
      const format = pictureFormatOf(fn, mem, bytes, "a push button's image", false, 'image');
      drawing = drawingFor(fn, mem, docPtr, this.session.drawingIndex(), bytes, format);
    }
    throwIfAborted(signal);
    for (const widget of widgets) {
      setWidgetIcon(this.runtime, this.session, widget.ref!, drawing);
    }
    this.session.invalidateDerived();
    return { field: this.readBackField(resolved.fieldObjectNumber) };
  }

  updateField(
    ref: FormFieldRef,
    patch: FormFieldPatch,
    signal: AbortSignal,
  ): { field: FormField<PdfCoordinates>; calculationOrder: OrderChange | null } {
    throwIfAborted(signal);
    const { fn } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);
    const before = readFieldAt(
      this.runtime,
      model,
      resolved.fieldIndex,
      this.session.requireDocPtr(),
      fieldLocksOf(this.runtime, this.session),
    );
    assertPatchFitsFamily(patch, before.kind);
    // Who fills the field in: `assignment`, or the `groupId` shorthand, from any assignment.
    const assignment = assignmentAfter(patch, before);
    const groupId = groupIdOfAssignment(assignment);
    const forAnyone = assignment.kind === 'anyone';
    // The entry as stored, read before any write: one another tool left beside
    // a group reads as `false`, and goes once the field is taken out of it.
    const storedForAnyone = readForAnyoneEntry(this.runtime, model, resolved.fieldIndex);
    const purpose = patch.purpose === undefined ? undefined : checkedPurpose(patch.purpose);
    const placeholder =
      patch.placeholder === undefined ? undefined : checkedPlaceholder(patch.placeholder);
    const format = formatWriteOf(patch, before.kind);
    // Each widget's press, read before any write: `true` is refused while one
    // of them runs another action, or can't be reached.
    const takesImage = takesImageWriteOf(patch, before.kind);
    const presses = takesImage === undefined ? [] : this.pressesOf(before);
    if (takesImage) {
      const placed = presses.filter((press) => press !== null);
      assertTakesImage(placed, presses.length - placed.length);
    }
    // Checked against the field as the patch leaves it, before anything is written.
    if ('defaultValue' in patch && patch.defaultValue !== undefined) {
      formFieldAfter({ field: before, widgets: [] }, patch);
    }
    const fieldObjectNumber = resolved.fieldObjectNumber;

    if (patch.name !== undefined) {
      this.applyWideSetter(
        fn.EPDFForm_SetFieldName,
        fieldObjectNumber,
        patch.name,
        `cannot rename to "${patch.name}" (sibling conflict or invalid)`,
      );
    }
    const { setBits, clearBits } = flagMasks(
      patch as unknown as Record<string, boolean | undefined>,
    );
    if (setBits !== 0 || clearBits !== 0) {
      if (!fn.EPDFForm_SetFieldFlags(docPtr, fieldObjectNumber, setBits, clearBits)) {
        throw new EngineError(EngineErrorCode.InvalidArg, 'flag update rejected');
      }
    }
    if ('maxLength' in patch && patch.maxLength !== undefined) {
      if (!fn.EPDFForm_SetFieldMaxLen(docPtr, fieldObjectNumber, patch.maxLength ?? 0)) {
        throw new EngineError(
          EngineErrorCode.InvalidArg,
          'maxLength rejected (current value exceeds it)',
        );
      }
    }
    if (patch.alternateName !== undefined) {
      this.applyWideSetter(
        fn.EPDFForm_SetFieldAlternateName,
        fieldObjectNumber,
        patch.alternateName ?? '',
        'alternate name rejected',
      );
    }
    if (patch.mappingName !== undefined) {
      this.applyWideSetter(
        fn.EPDFForm_SetFieldMappingName,
        fieldObjectNumber,
        patch.mappingName ?? '',
        'mapping name rejected',
      );
    }
    if (groupId !== before.groupId) {
      writeFieldGroup(this.runtime, docPtr, fieldObjectNumber, groupId);
    }
    if (forAnyone !== storedForAnyone)
      writeFieldForAnyone(this.runtime, docPtr, fieldObjectNumber, forAnyone);
    if (purpose !== undefined && purpose !== before.purpose) {
      writeFieldPurpose(this.runtime, docPtr, fieldObjectNumber, purpose);
    }
    if (placeholder !== undefined && placeholder !== before.placeholder) {
      writeFieldPlaceholder(this.runtime, docPtr, fieldObjectNumber, placeholder);
    }
    // A format replaces the field's format and keystroke scripts, and `null`
    // removes both. The format the field already has is no change, so its
    // scripts stay as they are, an older wording of the same format too.
    if (format !== undefined && !formatsEqual(format, 'format' in before ? before.format : null)) {
      writeFieldScripts(
        this.runtime,
        docPtr,
        fieldObjectNumber,
        before.actions,
        scriptsOfFormat(format),
      );
    }
    // New options and a new default, and the selection that goes with them,
    // as engine-core's rules (`formFieldAfter`) work them out.
    const newOptions = 'options' in patch && patch.options !== undefined;
    const newDefault = 'defaultValue' in patch && patch.defaultValue !== undefined;
    if (newOptions || newDefault) {
      const after = formFieldAfter({ field: before, widgets: [] }, patch).field;
      if ('options' in patch && patch.options) this.applyOptions(fieldObjectNumber, patch.options);
      this.writeDefault(fieldObjectNumber, before.defaultValueEntry, after.defaultValueEntry);
      if (newOptions) this.writeFieldAfter(fieldObjectNumber, before, after, true);
    }
    if (patch.actions) {
      writeFieldScripts(this.runtime, docPtr, fieldObjectNumber, before.actions, patch.actions);
    }
    // An image field is the import-icon script on each widget's press: `true`
    // writes it where the press is free, `false` takes it off where the press
    // is exactly it. A widget that has what the write asks is left alone.
    if (takesImage !== undefined) {
      before.widgets.forEach((widget, at) => {
        const press = presses[at];
        if (!press || !widget.ref) return;
        const write = pressWriteOf(press, takesImage);
        if (write.kind !== 'keep') writeWidgetPress(this.runtime, this.session, widget.ref, write);
      });
    }
    const calculationOrder = this.followCalculateScript(
      fieldObjectNumber,
      patch.actions?.calculate,
    );

    this.session.invalidateDerived();
    return { field: this.readBackField(fieldObjectNumber), calculationOrder };
  }

  /** Each widget's press as it reads now, in the field's widget order; `null` for one that can't be opened. */
  private pressesOf(field: FormField<PdfCoordinates>): ReturnType<typeof readButtonPresses> {
    const docPtr = this.session.requireDocPtr();
    return readButtonPresses(
      this.runtime,
      docPtr,
      field.widgets,
      new PageIndexLookup(this.runtime, docPtr),
    );
  }

  /**
   * Move fields in the calculation order: they go together, in the order
   * given, to `position`. Every field named must be in the order.
   */
  reorderCalculations(
    fields: readonly FormFieldRef[],
    position: FieldPosition,
    signal: AbortSignal,
  ): OrderChange & { moved: number[] } {
    throwIfAborted(signal);
    const model = acquireFormModel(this.runtime, this.session);
    const numberOf = (ref: FormFieldRef) =>
      resolveFieldRef(this.runtime, model, ref).fieldObjectNumber;
    const before = readCalculationOrder(this.runtime, model);
    const moved = fields.map(numberOf);
    const at: ListPosition<number> =
      position === 'start' || position === 'end'
        ? position
        : 'before' in position
          ? { before: numberOf(position.before) }
          : { after: numberOf(position.after) };
    const after = reorderedList(before, moved, at, String);
    throwIfAborted(signal);
    if (!sameOrder(before, after)) {
      writeCalculationOrder(this.runtime, this.session.requireDocPtr(), after);
      this.session.invalidateDerived();
    }
    return { before, after, moved };
  }

  /**
   * Keep the calculation order in step with a field's calculate script, as
   * a write left it: a script puts the field at the end when it isn't in the
   * order, removing the script takes the field out. Returns the order before
   * and after, when it changed.
   */
  private followCalculateScript(
    fieldObjectNumber: number,
    calculate: FieldScriptWrite | null | undefined,
  ): OrderChange | null {
    if (calculate === undefined) return null;
    const before = readCalculationOrder(this.runtime, acquireFormModel(this.runtime, this.session));
    const listed = before.includes(fieldObjectNumber);
    const after =
      calculate === null
        ? before.filter((objectNumber) => objectNumber !== fieldObjectNumber)
        : listed
          ? before
          : [...before, fieldObjectNumber];
    if (sameOrder(before, after)) return null;
    writeCalculationOrder(this.runtime, this.session.requireDocPtr(), after);
    return { before, after };
  }

  /**
   * Delete a terminal field and its widgets in one mutation. The native
   * write detaches kid widgets and unlinks the field from /Fields or its
   * parent's /Kids; the cascade then removes every placed widget from its
   * page through the annotation feature, which owns /Annots bookkeeping. A
   * merged field/widget has no
   * kid to detach: its own dictionary leaves its page in the same cascade.
   */
  deleteField(
    ref: FormFieldRef,
    signal: AbortSignal,
  ): {
    deleted: FormFieldRef;
    removedWidgets: FormWidget[];
    calculationOrder: OrderChange | null;
  } {
    throwIfAborted(signal);
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);
    const before = readFieldAt(
      this.runtime,
      model,
      resolved.fieldIndex,
      this.session.requireDocPtr(),
      fieldLocksOf(this.runtime, this.session),
    );
    const removedWidgets = before.widgets.map((w) => formWidget(w.objectNumber, w.page));

    // Apply boundary. EPDFForm_DeleteField validates before it writes, so a
    // refusal leaves the document untouched; nothing after it may throw for
    // caller input or cancellation.
    throwIfAborted(signal);
    // A deleted field's calculate script runs no more: it leaves the order
    // first, while the order can still name it.
    const calculationOrder = this.followCalculateScript(resolved.fieldObjectNumber, null);
    if (!this.nativeDeleteField(resolved.fieldObjectNumber)) {
      throw new EngineError(EngineErrorCode.InvalidArg, 'field cannot be deleted');
    }
    // Rebuild the form model before the cascade's attachment guard reads it.
    this.session.invalidateDerived();

    const annotations = new AnnotationMutator(this.runtime, this.session);
    for (const widget of removedWidgets) {
      if (!widget.ref) continue; // direct or unplaced: no /Annots entry to remove
      annotations.deleteReleasedWidget(widget.ref, resolved.fieldObjectNumber);
    }
    // The cascade edited /Annots after the bump above; bump again so the
    // form model rebuilds.
    this.session.invalidateDerived();
    return { deleted: before.ref, removedWidgets, calculationOrder };
  }

  /**
   * Delete several terminal fields and their widgets as one write, each as
   * {@link deleteField} deletes one. Every field is read and checked before
   * the first write, the calculation order is written once, and each widget
   * leaves its page by its own entry in the page's annotations, so the form
   * is read once however many fields go.
   */
  deleteFields(
    refs: readonly FormFieldRef[],
    signal: AbortSignal,
  ): { removedWidgets: FormWidget[]; calculationOrder: OrderChange | null } {
    throwIfAborted(signal);
    const { fn } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const model = acquireFormModel(this.runtime, this.session);
    const locks = fieldLocksOf(this.runtime, this.session);
    const targets = refs.map((ref) => {
      const resolved = resolveFieldRef(this.runtime, model, ref);
      this.assertWritable(resolved);
      const before = readFieldAt(this.runtime, model, resolved.fieldIndex, docPtr, locks);
      return {
        objectNumber: resolved.fieldObjectNumber,
        widgets: before.widgets.map((w) => formWidget(w.objectNumber, w.page)),
      };
    });
    const going = new Set(targets.map((target) => target.objectNumber));
    const orderBefore = readCalculationOrder(this.runtime, model);
    const orderAfter = orderBefore.filter((objectNumber) => !going.has(objectNumber));
    const calculationOrder = sameOrder(orderBefore, orderAfter)
      ? null
      : { before: orderBefore, after: orderAfter };

    // Apply boundary: nothing after it may throw for caller input or cancellation.
    throwIfAborted(signal);
    // A deleted field's calculate script runs no more: the fields leave the
    // order first, while the order can still name them.
    if (calculationOrder) writeCalculationOrder(this.runtime, docPtr, orderAfter);
    for (const { objectNumber } of targets) {
      if (!this.nativeDeleteField(objectNumber)) {
        throw new EngineError(EngineErrorCode.InvalidArg, 'field cannot be deleted');
      }
    }
    // The fields are out of the tree; their widgets leave their pages, a page at a time.
    const removedWidgets = targets.flatMap((target) => target.widgets);
    const byPage = new Map<number, number[]>();
    for (const widget of removedWidgets) {
      if (!widget.ref || !widget.page) continue; // direct or unplaced: no /Annots entry to remove
      const numbers = byPage.get(widget.page.objectNumber) ?? [];
      numbers.push(widget.objectNumber);
      byPage.set(widget.page.objectNumber, numbers);
    }
    for (const [pageObjectNumber, numbers] of byPage) {
      // Promotion keeps every position; the raw remove also deletes the indirect object.
      promoteInlineAnnotations(this.runtime, this.session, pageObjectNumber);
      const { pageIndex } = this.session.resolvePageRef(toPageRef(pageObjectNumber));
      const indexes = numbers
        .map((number) => fn.EPDFPage_GetAnnotIndexByObjectNumberRaw(docPtr, pageIndex, number))
        .filter((index) => index >= 0)
        .sort((left, right) => right - left);
      // The highest position first, so the positions still to go hold.
      for (const index of indexes) {
        if (!fn.EPDFPage_RemoveAnnotRaw(docPtr, pageIndex, index)) {
          throw new EngineError(
            EngineErrorCode.Unknown,
            `a widget could not leave page ${pageObjectNumber}`,
          );
        }
      }
    }
    this.session.invalidateDerived();
    return { removedWidgets, calculationOrder };
  }

  /**
   * Show a field in one more place: create the widget where the placement
   * says, styled by it, and add it to the field, as one change. A failure
   * after the first write rolls the page and the form back. A push button's
   * new place gets the field's image, as a text field's shows its value;
   * its layout is the placement's, so a caption box holds the image
   * without showing it. An image field's new place gets the import-icon
   * script as its press too (`imageFieldWidgetActions`), so the field stays one.
   */
  addWidget(
    ref: FormFieldRef,
    placement: WidgetPlacement<PdfCoordinates>,
    signal: AbortSignal,
    numbers: {
      /** The new widget's object number; the next free one when absent. */
      readonly objectNumber?: number;
      /** Where a merged field's widget moves; the next free one when absent. */
      readonly splitObjectNumber?: number;
    } = {},
  ): { field: FormField<PdfCoordinates>; widget: FormWidget } {
    const { objectNumber, splitObjectNumber } = numbers;
    const { field, widgets } = this.addWidgets(ref, [{ placement }], signal, {
      ...(objectNumber !== undefined ? { objectNumbers: [objectNumber] } : {}),
      ...(splitObjectNumber !== undefined ? { splitObjectNumber } : {}),
    });
    return { field, widget: widgets[0]! };
  }

  /**
   * Show a field in more places, as one change: each widget as
   * {@link addWidget} makes one, in the order given, with the flags its
   * place names. The field is read once before the first write and once
   * after the last, so the work grows with the places and not with their
   * square. Every placement is checked before the first write.
   * `radiosInUnison` tells a radio group to switch its buttons of one value
   * together. A new checkbox or radio button gets the value its placement
   * names and an on-state name by {@link addedToggleStates}: the one its
   * place gives (`onState`, as a repeat keeps its source's), else that of the
   * field's widgets of its value.
   */
  addWidgets(
    ref: FormFieldRef,
    places: readonly {
      readonly placement: WidgetPlacement<PdfCoordinates>;
      readonly flags?: WidgetFlags;
      /** A new checkbox's or radio button's on-state name. */
      readonly onState?: string;
    }[],
    signal: AbortSignal,
    numbers: {
      /** The new widgets' object numbers, in the order of `places`; the next free ones when absent. */
      readonly objectNumbers?: readonly number[];
      /** Where a merged field's widget moves; the next free one when absent. */
      readonly splitObjectNumber?: number;
      readonly radiosInUnison?: boolean;
    } = {},
  ): { field: FormField<PdfCoordinates>; widgets: FormWidget[] } {
    throwIfAborted(signal);
    const { fn, mem } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);
    const before = readFieldAt(
      this.runtime,
      model,
      resolved.fieldIndex,
      docPtr,
      fieldLocksOf(this.runtime, this.session),
    );
    const takesImage = before.kind === 'pushbutton' && before.takesImage;
    const fitted = places.map(({ placement }) => {
      const placed = placedWidgetOf(fitWidgetToFamily(before.kind, placement));
      return takesImage ? { ...placed, actions: imageFieldWidgetActions(placed.actions) } : placed;
    });
    const pageIndexes = fitted.map((placement) => this.preflightPlacement(placement));
    // A checkbox's or radio button's value, and its on-state name; '' for other kinds.
    const values = fitted.map((placement) => exportValueOf(before.kind, placement));
    const toggle = before.kind === 'checkbox' || before.kind === 'radio';
    const onStates = toggle
      ? addedToggleStates(
          before,
          values,
          places.map((place) => place.onState),
        )
      : values;
    const { objectNumbers } = numbers;
    if (objectNumbers && objectNumbers.length !== places.length) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `one widget object number per widget: ${objectNumbers.length} for ${places.length}`,
        { details: { field: 'objectNumbers' } },
      );
    }
    // Read before a merged field splits below: the drawing is its own object
    // and keeps its number.
    const image = before.kind === 'pushbutton' && before.hasImage ? this.imageOf(before) : 0;
    // A merged field/widget splits: its widget half becomes a new widget, at
    // a new number in the same place in that page's /Annots.
    const mergedPage =
      before.widgets.find((w) => w.objectNumber === resolved.fieldObjectNumber)?.page ?? null;
    for (const number of objectNumbers ?? []) this.session.claimObjectNumber(number);
    // The split number is used only when the field is merged.
    const splitObjectNumber = mergedPage ? numbers.splitObjectNumber : undefined;
    if (splitObjectNumber !== undefined) this.session.claimObjectNumber(splitObjectNumber);
    throwIfAborted(signal);

    // A failure from here on aborts the job's layer transaction.
    if (mergedPage) promoteInlineAnnotations(this.runtime, this.session, mergedPage.objectNumber);
    if (numbers.radiosInUnison) {
      const { setBits, clearBits } = flagMasks({ radiosInUnison: true });
      fn.EPDFForm_SetFieldFlags(docPtr, resolved.fieldObjectNumber, setBits, clearBits);
    }
    const fonts = fontWriteContext(this.runtime, this.session, this.fonts);
    const widgets = fitted.map((placement, at) => {
      const widgetObjectNumber = createUnattachedWidget(
        this.runtime,
        docPtr,
        pageIndexes[at]!,
        placement,
        objectNumbers?.[at],
        fonts,
      );
      // The value goes in the field's list of values (/Opt) when it has one.
      const valuePtr = toggle ? mem.writeU16String(values[at]!) : NULL_PTR;
      let joined: boolean;
      try {
        joined = fn.EPDFForm_AttachWidget(
          docPtr,
          resolved.fieldObjectNumber,
          widgetObjectNumber,
          onStates[at]!,
          valuePtr,
          // Only the first widget splits a merged field. 0: the next free one.
          (at === 0 ? splitObjectNumber : undefined) ?? 0,
        );
      } finally {
        if (valuePtr !== NULL_PTR) mem.free(valuePtr);
      }
      if (!joined) {
        throw new EngineError(EngineErrorCode.InvalidArg, 'the widget could not join the field');
      }
      const widget = formWidget(widgetObjectNumber, placement.page);
      if (image !== 0) setWidgetIcon(this.runtime, this.session, widget.ref!, image);
      const flags = places[at]!.flags;
      if (flags) writeWidgetFlags(this.runtime, this.session, widget, flags);
      return widget;
    });
    // The field shows one value in every place: a new checkbox or radio
    // button is on where the ones of its value are.
    const added = values.map((value) => addedWidgetChecked(before, value, numbers.radiosInUnison));
    if (added.some(Boolean)) {
      const states = [...(before.widgets as ToggleFieldWidget[]).map((w) => w.checked), ...added];
      const written = this.withChangedWidgets((buf, cap, countPtr) =>
        withI32Array(
          this.runtime.mem,
          states.map((checked) => (checked ? 1 : 0)),
          (checkedPtr, count) =>
            fn.EPDFForm_SetFieldWidgetsChecked(
              docPtr,
              resolved.fieldObjectNumber,
              checkedPtr,
              count,
              buf,
              cap,
              countPtr,
            ),
        ),
      );
      if (written === null) {
        throw new EngineError(
          EngineErrorCode.Unknown,
          "the new widgets could not take the field's value",
        );
      }
    }
    this.session.invalidateDerived();
    const field = this.readBackField(resolved.fieldObjectNumber);
    // Each new checkbox or radio button reads back the value it was given; a write the form
    // reads otherwise is taken back with the job. Other kinds have no value to read.
    if (toggle) {
      const valueOf = new Map(
        field.widgets.map((w) => [w.objectNumber, 'exportValue' in w ? w.exportValue : null]),
      );
      for (const [at, widget] of widgets.entries()) {
        const value = valueOf.get(widget.objectNumber);
        if (value != null && value !== values[at]) {
          throw new EngineError(
            EngineErrorCode.Unknown,
            `a new widget of '${before.name}' reads '${value}', not '${values[at]}'`,
          );
        }
      }
    }
    return { field, widgets };
  }

  /** The drawing a push button's image is (`/MK /I`): the first of its places' that has one, or 0. */
  private imageOf(field: FormField<PdfCoordinates>): number {
    for (const widget of field.widgets) {
      if (widget.ref === null) continue;
      const drawing = readWidgetIcon(this.runtime, this.session, widget.ref);
      if (drawing !== 0) return drawing;
    }
    return 0;
  }

  detachWidget(
    ref: FormFieldRef,
    widget: AnnotationRef,
    signal: AbortSignal,
  ): { field: FormField<PdfCoordinates>; widget: FormWidget } {
    throwIfAborted(signal);
    const { fn } = this.runtime;
    const model = acquireFormModel(this.runtime, this.session);
    const resolved = resolveFieldRef(this.runtime, model, ref);
    this.assertWritable(resolved);
    // A merged field/widget is refused: the widget is the field's own
    // dictionary, and separating the two gives one of them a new object
    // number, so a ref the caller holds would stop naming what it named.
    const widgetNumber = widgetObjectNumber(widget);
    if (widgetNumber === resolved.fieldObjectNumber) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `widget ${widgetNumber} is the field's own dictionary (a merged field/widget) and cannot be removed from it - delete the field with doc.forms.delete`,
      );
    }
    if (
      !fn.EPDFForm_DetachWidget(
        this.session.requireDocPtr(),
        resolved.fieldObjectNumber,
        widgetNumber,
      )
    ) {
      throw new EngineError(EngineErrorCode.InvalidArg, 'widget is not attached to this field');
    }
    this.session.invalidateDerived();
    return {
      field: this.readBackField(resolved.fieldObjectNumber),
      widget: formWidget(widgetObjectNumber(widget), widget.page),
    };
  }

  private applyOptions(
    fieldObjectNumber: number,
    options: ReadonlyArray<{ label: string; value: string }>,
  ): void {
    const { fn } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const ok = withWideStringArray(
      this.runtime,
      options.map((o) => o.label),
      (labelsPtr) =>
        withWideStringArray(
          this.runtime,
          options.map((o) => o.value),
          (exportsPtr, count) =>
            fn.EPDFForm_SetFieldOptions(docPtr, fieldObjectNumber, labelsPtr, exportsPtr, count),
        ),
    );
    if (!ok) {
      throw new EngineError(EngineErrorCode.InvalidArg, 'options rejected');
    }
  }

  private applyWideSetter(
    setter: (docPtr: Ptr, fieldObjectNumber: number, valuePtr: Ptr) => boolean,
    fieldObjectNumber: number,
    value: string,
    errorMessage: string,
  ): void {
    const { mem } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const valuePtr = mem.writeU16String(value);
    try {
      if (!setter(docPtr, fieldObjectNumber, valuePtr)) {
        throw new EngineError(EngineErrorCode.InvalidArg, errorMessage);
      }
    } finally {
      mem.free(valuePtr);
    }
  }

  /** Write a field's default (`/DV`) when it changes. */
  private writeDefault(
    fieldObjectNumber: number,
    before: FormValueEntry,
    after: FormValueEntry,
  ): void {
    if (valueEntriesEqual(before, after)) return;
    const docPtr = this.session.requireDocPtr();
    if (!writeFieldEntry(this.runtime, docPtr, fieldObjectNumber, after, 'default')) {
      throw new EngineError(EngineErrorCode.InvalidArg, 'default value rejected');
    }
  }

  private readBackField(fieldObjectNumber: number): FormField<PdfCoordinates> {
    const fresh = acquireFormModel(this.runtime, this.session);
    const fieldIndex = this.runtime.fn.EPDFForm_GetFieldIndexByObjNum(fresh, fieldObjectNumber);
    if (fieldIndex < 0) {
      throw new EngineError(EngineErrorCode.Unknown, 'form field vanished after write');
    }
    return readFieldAt(
      this.runtime,
      fresh,
      fieldIndex,
      this.session.requireDocPtr(),
      fieldLocksOf(this.runtime, this.session),
    );
  }

  private assertWritable(resolved: ResolvedField): void {
    if (resolved.fieldObjectNumber === 0) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        'form field is stored as a direct object and cannot be written',
      );
    }
    this.assertNotLockedBySignature(resolved);
  }

  /** A field an earlier signature locked refuses every write (see `readFieldLocks`). */
  private assertNotLockedBySignature(resolved: ResolvedField): void {
    const locks = readFieldLocks(this.runtime, this.session);
    if (!locks) return;
    const model = acquireFormModel(this.runtime, this.session);
    const name =
      readUtf16String(this.runtime.mem, (buf, cap) =>
        this.runtime.fn.EPDFForm_GetFieldName(model, resolved.fieldIndex, buf, cap),
      ) ?? '';
    assertFieldNotLocked(name, locks);
  }

  /** Run the native value write. Returns the changed widget objnums. */
  /**
   * Write what `after` holds that `before` doesn't, as engine-core worked it
   * out: `/V`; a checkbox's or radio group's widgets on or off; a choice
   * field's selected options (`/I`); and a text or choice field's new
   * pictures (also with `redraw`, for new options). Returns the widgets whose
   * pictures changed, or `null` when the field already held it all and
   * nothing was written.
   */
  private writeFieldAfter(
    fieldObjectNumber: number,
    before: FormField<PdfCoordinates>,
    after: FormField<PdfCoordinates>,
    redraw = false,
  ): number[] | null {
    const { fn, mem } = this.runtime;
    const docPtr = this.session.requireDocPtr();
    const toggles = after.kind === 'checkbox' || after.kind === 'radio' ? after.widgets : null;
    const valueChanges = !valueEntriesEqual(before.valueEntry, after.valueEntry);
    const statesChange =
      toggles?.some(
        (widget, at) => widget.checked !== (before.widgets[at] as ToggleFieldWidget)?.checked,
      ) ?? false;
    if (!valueChanges && !statesChange && !redraw) return null;

    const refused = () =>
      new EngineError(EngineErrorCode.InvalidArg, `'${after.name}' could not take the value`);
    if (
      valueChanges &&
      !writeFieldEntry(this.runtime, docPtr, fieldObjectNumber, after.valueEntry, 'value')
    ) {
      throw refused();
    }
    if (after.kind === 'combobox' || after.kind === 'listbox') {
      const selected = after.options.flatMap((option, at) => (option.selected ? [at] : []));
      if (!writeSelectedIndices(this.runtime, docPtr, fieldObjectNumber, selected)) {
        throw refused();
      }
    }
    if (toggles?.length === 0) return [];
    const changed = this.withChangedWidgets((buf, cap, countPtr) =>
      toggles
        ? withI32Array(
            mem,
            toggles.map((widget) => (widget.checked ? 1 : 0)),
            (checkedPtr, count) =>
              fn.EPDFForm_SetFieldWidgetsChecked(
                docPtr,
                fieldObjectNumber,
                checkedPtr,
                count,
                buf,
                cap,
                countPtr,
              ),
          )
        : fn.EPDFForm_RedrawFieldWidgets(docPtr, fieldObjectNumber, buf, cap, countPtr),
    );
    if (changed === null) throw refused();
    return changed;
  }

  /** Run a native write with the changed-widgets out buffer wired up. */
  private withChangedWidgets(
    call: (buf: Ptr, cap: number, countPtr: Ptr) => boolean,
  ): number[] | null {
    const { mem } = this.runtime;
    return withScratchN(mem, [CHANGED_WIDGETS_CAPACITY * 4, U64_BYTES], ([buf, countPtr]) => {
      // `unsigned long*`: 8 bytes on native, 4 on wasm32 — zero the whole slot.
      pokeU64(mem, countPtr, 0);
      if (!call(buf, CHANGED_WIDGETS_CAPACITY, countPtr)) {
        return null;
      }
      const total = Number(mem.peek(countPtr, 'i32'));
      const reported = Math.min(total, CHANGED_WIDGETS_CAPACITY);
      const changed: number[] = [];
      for (let i = 0; i < reported; i++) {
        changed.push(Number(mem.peek(buf, 'i32', i * 4)));
      }
      return changed;
    });
  }

  /** Bump the session version, rebuild the model, and read the field back. */
  private readBack(
    fieldObjectNumber: number,
    changedObjNums: number[],
    /** Whether the write drew the widgets again; a value write: by the field's kind. */
    redraws?: boolean,
  ): FieldWriteResult<FormSetValueResult<PdfCoordinates>> {
    this.session.invalidateDerived();
    const fresh = acquireFormModel(this.runtime, this.session);
    const fieldIndex = this.runtime.fn.EPDFForm_GetFieldIndexByObjNum(fresh, fieldObjectNumber);
    if (fieldIndex < 0) {
      throw new EngineError(EngineErrorCode.Unknown, 'form field vanished after write');
    }
    const field: FormField<PdfCoordinates> = readFieldAt(
      this.runtime,
      fresh,
      fieldIndex,
      this.session.requireDocPtr(),
      fieldLocksOf(this.runtime, this.session),
    );
    const changedSet = new Set(changedObjNums);
    const changedWidgets: FormWidget[] = field.widgets
      .filter((w) => changedSet.has(w.objectNumber))
      .map((w) => formWidget(w.objectNumber, w.page));
    return {
      field,
      meta: formMutationMeta(
        this.session.writeStamp(),
        [field.ref],
        changedWidgets,
        redraws === undefined
          ? redrawnByValue(field.kind, changedWidgets)
          : redraws
            ? changedWidgets
            : [],
      ),
    };
  }
}

/** The patch members every kind has. */
const PATCH_BASE_MEMBERS = [
  'kind',
  'name',
  'readOnly',
  'required',
  'noExport',
  'alternateName',
  'mappingName',
  'groupId',
  'assignment',
  'purpose',
  'placeholder',
  'actions',
];

/** The members each kind's patch adds; a kind not listed takes the base only. */
const PATCH_FAMILY_MEMBERS: Partial<Record<FormFieldKind, readonly string[]>> = {
  text: ['defaultValue', 'maxLength', 'multiline', 'password', 'comb', 'format'],
  radio: ['radiosInUnison', 'noToggleToOff'],
  combobox: ['edit', 'defaultValue', 'options', 'format'],
  listbox: ['multiSelect', 'options', 'defaultValue'],
  pushbutton: ['takesImage'],
};

/**
 * A patch names no kind (the ref says it) or the field's own, and sets
 * only members that kind has.
 */
function assertPatchFitsFamily(patch: FormFieldPatch, family: FormFieldKind): void {
  if (patch.kind !== undefined && patch.kind !== family) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `patch family '${patch.kind}' does not match field family '${family}'`,
      { details: { field: 'kind' } },
    );
  }
  const allowed = new Set([...PATCH_BASE_MEMBERS, ...(PATCH_FAMILY_MEMBERS[family] ?? [])]);
  for (const [member, value] of Object.entries(patch)) {
    if (value !== undefined && !allowed.has(member)) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `'${member}' does not apply to a ${family} field`,
        { details: { field: member } },
      );
    }
  }
  // A list's default is option values; a text field's or a dropdown's, one string.
  const defaultValue = 'defaultValue' in patch ? patch.defaultValue : undefined;
  if (defaultValue !== undefined && defaultValue !== null) {
    if (Array.isArray(defaultValue) !== (family === 'listbox')) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        family === 'listbox'
          ? `a list's defaultValue is a list of option values`
          : `a ${family} field's defaultValue is one string`,
        { details: { field: 'defaultValue' } },
      );
    }
  }
}

/**
 * The export value a new widget of a `kind` field gets. A radio button needs
 * one other than `'Off'`; a checkbox's is `'Yes'` when left out; other kinds
 * take none (`''`).
 */
function exportValueOf(family: FormFieldKind, placement: PlacedWidget): string {
  const { exportValue } = placement;
  if (family !== 'checkbox' && family !== 'radio') {
    if (exportValue !== undefined) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `'exportValue' applies to checkbox and radio widgets, not a ${family} field's`,
        { details: { field: 'exportValue' } },
      );
    }
    return '';
  }
  const value = exportValue ?? (family === 'checkbox' ? 'Yes' : undefined);
  if (!value || value === 'Off') {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      family === 'radio'
        ? 'every radio button needs an exportValue other than "Off"'
        : `a checkbox's exportValue can't be "Off"`,
      { details: { field: 'exportValue' } },
    );
  }
  return value;
}

/** A list's default: option values, each once, and one unless it's multi-select. */
/** Widgets are addressed by object number: a name or index address cannot join a field. */
function widgetObjectNumber(widget: AnnotationRef): number {
  if (widget.kind !== 'objectNumber') {
    throw new EngineError(EngineErrorCode.InvalidArg, 'widget must be addressed by object number');
  }
  return widget.objectNumber;
}
