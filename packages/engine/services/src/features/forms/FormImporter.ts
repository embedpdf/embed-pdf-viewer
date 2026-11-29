import {
  type AnnotationActor,
  assertFormBundleManifest,
  completeFormBundle,
  type BundleImportPages,
  type BundleLimits,
  EngineError,
  type FieldAssignment,
  fieldValueWriteOf,
  type FormField,
  type FormFieldRef,
  type FormImportResult,
  type FormValuesImportDrop,
  fieldNameTaken,
  isNoOpWrite,
  type PdfCoordinates,
  toPageRef,
  type WireFormBundle,
} from '@embedpdf/engine-core/runtime';
import {
  planFormImport,
  planFormValuesImport,
  type PlannedValueWrite,
} from '@embedpdf/engine-core/validation';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import { FormMutator } from './FormMutator';
import {
  assignmentHook,
  createPlannedFields,
  type PlannedImage,
} from './internal/createPlannedFields';
import { restoreFieldCreation } from './internal/fieldAttribution';
import { acquireFormModel } from './internal/formModelCache';
import { readFieldAt } from './internal/readFormSnapshot';
import { fieldLocksOf, readFieldLocks } from './internal/signatureLocks';
import type { DocumentSession } from '../../document-session/DocumentSession';
import { readUtf16String } from '../../runtime/memory/strings';
import { throwIfAborted } from '../../shared/abort';
import type { FontRegistrar } from '../fonts/FontRegistrar';
import { checkWireBundle } from '../transfer/checkWireBundle';

export interface FormImportRequest {
  /** In page space, as bundles are: each widget is measured on the page it goes to. */
  readonly bundle: WireFormBundle;
  readonly pages?: BundleImportPages;
  readonly attribution: 'restore' | 'stamp';
  /** Whether each field gets the value the bundle holds. */
  readonly values: boolean;
  /**
   * The session's identity: whom `'stamp'` makes each field's creator and
   * filler, and whose user `'restore'` records as `importedBy`.
   */
  readonly actor: AnnotationActor;
  readonly limits: BundleLimits;
  /** Whether scripts, submits and links are kept (`doc.forms.script`); without it they're left out. */
  readonly mayScript: boolean;
  /**
   * The group a field goes in, given the one it had in the bundle (`null`
   * for none): checked by the caller, which refuses one it may not set. Only
   * without `assignmentOf`; a field anyone fills in then stays one.
   */
  readonly groupOf?: (groupId: string | null) => string | null;
  /**
   * Who a field is for, given who it was for in the bundle: checked by the
   * caller, which refuses an assignment it may not give. Left out, `groupOf`
   * decides, and without either the field is as it was.
   */
  readonly assignmentOf?: (assignment: FieldAssignment) => FieldAssignment;
}

/** What a values import writes, decided before the first write. */
export interface FormValuesImportPlan {
  /** Each against the field as it is now; a write that changes nothing isn't among them. */
  readonly writes: readonly PlannedValueWrite<FormField<PdfCoordinates>>[];
  readonly dropped: readonly FormValuesImportDrop[];
}

/**
 * `doc.forms.import` and `doc.forms.importValues`: a bundle's fields, copied
 * into this document or filled in from it. The bundle is checked first: its
 * shape, counts and sizes against the limits, and each resource against its
 * id. Then the core plans (`planFormImport`, `planFormValuesImport`), so all
 * that is left out is decided before the first write, and the writes go
 * through the form's own: `createField` and `setValue`.
 */
export class FormImporter {
  constructor(
    private readonly runtime: PdfRuntimeModule,
    private readonly session: DocumentSession,
    /** This thread's font registry, for the widget rows. */
    private readonly fonts?: FontRegistrar,
  ) {}

  /**
   * The design: each field `planFormImport` keeps, created with its widgets on
   * their mapped pages, their flags, and, with `values`, the value the
   * bundle holds; then the calculation order among them, appended to the
   * form's in bundle order; then who made and filled each, restored or
   * stamped.
   */
  import(request: FormImportRequest, signal: AbortSignal): FormImportResult<PdfCoordinates> {
    throwIfAborted(signal);
    checkWireBundle(this.runtime, 'form', request.bundle, request.limits, assertFormBundleManifest);
    // A bundle an earlier version wrote imports as today's, as a file read
    // gives it: a field without an assignment is its group's, or unassigned.
    const bundle = completeFormBundle(request.bundle);
    const names = this.fieldNames();
    const plan = planFormImport({
      bundle,
      ...(request.pages !== undefined ? { pages: request.pages } : {}),
      target: this.session.allRecords().map((record) => ({
        page: toPageRef(record.pageObjectNumber),
        position: record.pageIndex,
      })),
      nameTaken: (name) => fieldNameTaken(names, name),
      mayScript: request.mayScript,
      values: request.values,
    });

    const docPtr = this.session.requireDocPtr();
    const importedBy = request.actor.userId ?? null;
    const restores = request.attribution === 'restore';
    // A push button's image is its value: with values, each widget that
    // names one in the bundle places it.
    const creates = plan.creates.map((planned) => {
      if (!request.values || planned.draft.kind !== 'pushbutton') return planned;
      const images = planned.widgets.map((row): PlannedImage | null => {
        const id = bundle.widgets[row]?.resources.image;
        const bytes = id === undefined ? undefined : bundle.resources[id as never];
        return bytes ? { bytes } : null;
      });
      return images.some(Boolean) ? { ...planned, images } : planned;
    });
    const made = createPlannedFields(
      this.runtime,
      this.session,
      this.fonts,
      creates,
      plan.calculationOrder,
      {
        actor: request.actor,
        assignmentOf: assignmentHook(request),
        signal,
        // Who made each field, as the bundle has it. Who filled it in
        // travels nowhere: a fill records nobody.
        made: (objectNumber, at) => {
          if (!restores) return;
          const source = bundle.fields[plan.creates[at]!.field]!.data;
          restoreFieldCreation(this.runtime, docPtr, objectNumber, source, importedBy);
        },
      },
    );
    return {
      ...made,
      refMap: plan.creates.map((planned, at) => ({
        from: bundle.fields[planned.field]!.data.ref,
        to: made.fields[at]!.ref,
      })),
      dropped: [...plan.dropped],
    };
  }

  /**
   * What a values import of `bundle` writes, nothing written yet: each
   * field the bundle holds a value for, matched by full name, when it can
   * take the value (`fieldValueWriteOf`) and no signature locked it. A field
   * stored as a direct object can't be written, so it can't take the value
   * either.
   */
  planValues(
    bundle: WireFormBundle,
    limits: BundleLimits,
    signal: AbortSignal,
    /** Whether the session may fill the field in; one it may not is left out. */
    mayFill: (field: FormField<PdfCoordinates>) => boolean,
  ): FormValuesImportPlan {
    throwIfAborted(signal);
    checkWireBundle(this.runtime, 'form', bundle, limits, assertFormBundleManifest);
    const locks = readFieldLocks(this.runtime, this.session);
    const plan = planFormValuesImport({
      bundle,
      target: this.readFields(),
      refusal: (field, value) => {
        if (field.ref.kind !== 'objectNumber') return 'value-not-allowed';
        try {
          fieldValueWriteOf(field, value);
        } catch (error) {
          if (EngineError.is(error)) return 'value-not-allowed';
          throw error;
        }
        if (locks?.(field.name)) return 'locked';
        return mayFill(field) ? null : 'fill-not-allowed';
      },
    });
    return {
      writes: plan.writes.filter(
        ({ target, value }) => !isNoOpWrite(target, fieldValueWriteOf(target, value)),
      ),
      dropped: plan.dropped,
    };
  }

  /** One write of a values import: the value, as `setValue` writes it. */
  writeValue(
    write: PlannedValueWrite<FormField<PdfCoordinates>>,
    signal: AbortSignal,
  ): FormField<PdfCoordinates> {
    new FormMutator(this.runtime, this.session, this.fonts).setValue(
      write.target.ref,
      write.value,
      signal,
    );
    return this.readField(objectNumberOf(write.target.ref));
  }

  /** The full name of every field of the form. */
  private fieldNames(): Set<string> {
    const { fn, mem } = this.runtime;
    const model = acquireFormModel(this.runtime, this.session);
    const names = new Set<string>();
    for (let index = 0; index < fn.EPDFForm_CountFields(model); index++) {
      const name = readUtf16String(mem, (buf, cap) =>
        fn.EPDFForm_GetFieldName(model, index, buf, cap),
      );
      if (name) names.add(name);
    }
    return names;
  }

  /** Every field of the form, as it is now. */
  private readFields(): FormField<PdfCoordinates>[] {
    const model = acquireFormModel(this.runtime, this.session);
    const docPtr = this.session.requireDocPtr();
    const count = this.runtime.fn.EPDFForm_CountFields(model);
    return Array.from({ length: count }, (_, index) =>
      readFieldAt(this.runtime, model, index, docPtr, fieldLocksOf(this.runtime, this.session)),
    );
  }

  private readField(objectNumber: number): FormField<PdfCoordinates> {
    const model = acquireFormModel(this.runtime, this.session);
    const index = this.runtime.fn.EPDFForm_GetFieldIndexByObjNum(model, objectNumber);
    return readFieldAt(
      this.runtime,
      model,
      index,
      this.session.requireDocPtr(),
      fieldLocksOf(this.runtime, this.session),
    );
  }
}

function objectNumberOf(ref: FormFieldRef): number {
  if (ref.kind !== 'objectNumber') throw new Error('a written field has an object number');
  return ref.objectNumber;
}
