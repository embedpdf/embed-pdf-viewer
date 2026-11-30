import {
  EngineError,
  EngineErrorCode,
  fieldMatches,
  pageFormSnapshotOf,
  pdfWidgetPlacementOf,
  toPageRef,
  type AnnotationActor,
  type BundleLimits,
  type FieldAssignment,
  type FormField,
  type FormFieldRef,
  type FormRepeatAs,
  type FormRepeatPage,
  type FormRepeatPlan,
  type FormSnapshot,
  type FormWidget,
  type PageRef,
  type PdfCoordinates,
} from '@embedpdf/engine-core/runtime';
import { planFormRepeat } from '@embedpdf/engine-core/validation';
import type { PdfRuntimeModule } from '@embedpdf/engine-runtime';

import { FormMutator } from './FormMutator';
import { createPlannedFields, type CreatedFields } from './internal/createPlannedFields';
import { acquireFormModel } from './internal/formModelCache';
import { readFormFields } from './internal/readFormSnapshot';
import { fieldLocksOf } from './internal/signatureLocks';
import { readWidgetRows } from './internal/widgetRows';
import type { DocumentSession } from '../../document-session/DocumentSession';
import { throwIfAborted } from '../../shared/abort';
import type { FontRegistrar } from '../fonts/FontRegistrar';
import { rotationAt, visibleBoxReader } from '../pages/PagesReader';
import { assertCopyWithinLimit } from '../transfer/copyLimits';

export interface FormRepeatRequest {
  readonly field: FormFieldRef;
  /** Every page of the document, or the ones named. */
  readonly pages: 'all' | readonly PageRef[];
  /** What each page gets; by what the field holds when absent. */
  readonly as?: FormRepeatAs;
  /** The object numbers the copies take, as the op names them. */
  readonly objectNumbers?: readonly number[];
  /** Whether scripts, submits and links are kept (`doc.forms.script`); without it they're left out. */
  readonly mayScript: boolean;
  /** What the repeat may make: as many pages as a bundle has, and as many rows. */
  readonly limits: BundleLimits;
}

/**
 * `doc.forms.repeat`: a field shown at the same place on more pages, as one
 * change. The form is read once, its fields and the repeated field's own
 * widget rows, and measured from the top-left of each page,
 * `planFormRepeat` works out what each page gets and
 * what to leave out, and the copies are written in one pass: as boxes
 * through `FormMutator.addWidgets`, as fields as a copy's are
 * (`createPlannedFields`). So everything that is refused or left out is
 * decided before the first write, and the work grows with the pages.
 *
 * A repeat reaches at most `limits.pages` pages and makes at most
 * `limits.items` fields and widgets; more is refused with `PayloadTooLarge`
 * before anything is written.
 */
export class FormRepeater {
  constructor(
    private readonly runtime: PdfRuntimeModule,
    private readonly session: DocumentSession,
    /** This thread's font registry, for the widget rows. */
    private readonly fonts?: FontRegistrar,
  ) {}

  /** What the repeat makes, in page space. Nothing is written. */
  plan(request: FormRepeatRequest, signal: AbortSignal): FormRepeatPlan {
    throwIfAborted(signal);
    const docPtr = this.session.requireDocPtr();
    const boxOf = visibleBoxReader(this.runtime, this.session);
    // A page the document doesn't have refuses the repeat here, before the form is read.
    const pageOf = (ref: PageRef): FormRepeatPage => {
      const record = this.session.resolvePageRef(ref);
      const page = toPageRef(record.pageObjectNumber);
      const box = boxOf(page);
      return {
        ref: page,
        size: { width: box.right - box.left, height: box.top - box.bottom },
        rotation: rotationAt(this.runtime, docPtr, record.pageIndex),
      };
    };
    const pages =
      request.pages === 'all'
        ? this.session
            .allRecords()
            .sort((a, b) => a.pageIndex - b.pageIndex)
            .map((record) => toPageRef(record.pageObjectNumber))
        : request.pages;
    const targets = pages.map(pageOf);
    const form = pageFormSnapshotOf(this.read(request.field), boxOf);
    const plan = planFormRepeat({
      form,
      field: request.field,
      pages: targets,
      pageOf,
      ...(request.as ? { as: request.as } : {}),
      mayScript: request.mayScript,
    });
    assertCopyWithinLimit(request.limits, 'pages', plan.pages.length, 'repeat');
    assertCopyWithinLimit(request.limits, 'items', plan.needs, 'repeat');
    const { objectNumbers } = request;
    if (objectNumbers && objectNumbers.length !== plan.needs) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `repeat: objectNumbers names ${objectNumbers.length} objects of ${plan.needs}`,
        { details: { field: 'objectNumbers' } },
      );
    }
    return plan;
  }

  /**
   * The form as `planFormRepeat` reads it: every field, for the names that are
   * taken, and of the widget rows only the repeated field's own. A form's
   * other rows are never read, so a repeat costs the same in a large form.
   */
  private read(ref: FormFieldRef): FormSnapshot<PdfCoordinates> {
    const fields = readFormFields(
      this.runtime,
      acquireFormModel(this.runtime, this.session),
      this.session.requireDocPtr(),
      fieldLocksOf(this.runtime, this.session),
    );
    const field = fields.fields.find((candidate) => fieldMatches(candidate, ref));
    return {
      ...fields,
      widgets: field
        ? readWidgetRows(this.runtime, this.session, field.widgets as FormWidget[], this.fonts)
        : [],
    };
  }

  /**
   * A plan's new widgets, added to its field: the field as it is after, the
   * widgets added, page by page, and for a merged field the widget it was,
   * at its new number (`split`).
   */
  addBoxes(
    plan: FormRepeatPlan,
    objectNumbers: readonly number[] | undefined,
    signal: AbortSignal,
  ): { field: FormField<PdfCoordinates>; added: FormWidget[]; split: FormWidget[] } {
    const boxOf = visibleBoxReader(this.runtime, this.session);
    const count = plan.widgets.length;
    const splitNumber = plan.splits ? objectNumbers?.[count] : undefined;
    const known = new Set(plan.field.widgets.map((widget) => widget.objectNumber));
    const { field, widgets: added } = new FormMutator(
      this.runtime,
      this.session,
      this.fonts,
    ).addWidgets(
      plan.field.ref,
      plan.widgets.map(({ placement, flags }) => ({
        placement: pdfWidgetPlacementOf(placement, boxOf),
        flags,
      })),
      signal,
      {
        ...(objectNumbers ? { objectNumbers: objectNumbers.slice(0, count) } : {}),
        ...(splitNumber !== undefined ? { splitObjectNumber: splitNumber } : {}),
        radiosInUnison: plan.unison,
      },
    );
    for (const widget of added) known.add(widget.objectNumber);
    // What the field has now that is neither: a merged field's widget half, at its new number.
    return {
      field,
      added,
      split: (field.widgets as FormWidget[]).filter((widget) => !known.has(widget.objectNumber)),
    };
  }

  /** A plan's new fields, created as a copy's are: each for whom `assignmentOf` says. */
  createFields(
    plan: FormRepeatPlan,
    write: {
      readonly objectNumbers?: readonly number[];
      readonly actor: AnnotationActor;
      readonly assignmentOf: (assignment: FieldAssignment) => FieldAssignment;
    },
    signal: AbortSignal,
  ): CreatedFields {
    let taken = 0;
    return createPlannedFields(
      this.runtime,
      this.session,
      this.fonts,
      plan.creates.map((create) => {
        const count = 1 + create.widgets.length;
        const numbers = write.objectNumbers?.slice(taken, taken + count);
        taken += count;
        return { ...create, ...(numbers ? { objectNumbers: numbers } : {}) };
      }),
      plan.calculationOrder,
      { actor: write.actor, assignmentOf: write.assignmentOf, signal },
    );
  }
}
