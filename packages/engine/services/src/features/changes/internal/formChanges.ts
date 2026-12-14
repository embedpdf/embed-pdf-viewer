import {
  allowsCapability,
  allowsFieldWrite,
  allowsSomeFieldWrite,
  annotationKey,
  assertTakesImage,
  assignmentAfter,
  assignmentsEqual,
  authorizeCapability,
  authorizeFieldAssignment,
  authorizeFieldWrite,
  authorizeUnprotected,
  fieldNameTaken,
  fieldValueOf,
  EngineError,
  EngineErrorCode,
  draftAssignment,
  draftWritesScripts,
  fieldScriptOf,
  signatureAppearanceBytes,
  writesScripts,
  type ChangeItem,
  type FieldActionsPatch,
  type FieldScriptEvent,
  type ChangeItemType,
  type ChangeOp,
  type Coordinates,
  type FormImportOp,
  isSkippedItem,
  isWritableFormat,
  type FieldAssignment,
  type FormField,
  type FormImportDrop,
  type FormFieldFormat,
  type FormFieldPatch,
  type FormFieldRef,
  type FormFieldValue,
  type FormMutationMeta,
  type AnnotationRef,
  type FormWidget,
  type PageRef,
  type PdfCoordinates,
  type RecordedOp,
  type WidgetAnnotation,
  type WireAnnotationResources,
} from '@embedpdf/engine-core/runtime';
import { NULL_PTR } from '@embedpdf/engine-runtime';

import {
  assertNewNameFree,
  objectNumberOf,
  readAnnotation,
  reordered,
  writeUpdate as writeAnnotationUpdate,
} from './annotationChanges';
import {
  canonicalDict,
  exportAnnots,
  exportDict,
  exportField,
  importAnnots,
  importDict,
  importField,
} from './captures';
import { assertExpected, leftAlone, type ChangeContext, type Done } from './changeContext';
import {
  captureAfter,
  captureBefore,
  revertObjects,
  unchangedSince,
  type PendingCapture,
} from './objectCaptures';
import { IGNORED_ANNOTATION_KEYS } from './undoComparison';
import { withScratch } from '../../../runtime/memory/scratch';
import { readUtf16String } from '../../../runtime/memory/strings';
import { valuesEqual } from '../../../shared/valuesEqual';
import { AnnotationMutator } from '../../annotations/AnnotationMutator';
import { resolveAnnotIndexRaw } from '../../annotations/internal/identity/resolveAnnotIndexRaw';
import { applyReorder, planReorder, readPageStack } from '../../annotations/internal/stackingOrder';
import { promoteInlineAnnotations } from '../../annotations/internal/write/promoteInlineAnnotations';
import { FormCopier } from '../../forms/FormCopier';
import { FormImporter } from '../../forms/FormImporter';
import { FormMutator } from '../../forms/FormMutator';
import { FormRepeater } from '../../forms/FormRepeater';
import {
  orderBack,
  readCalculationOrder,
  sameOrder,
  writeCalculationOrder,
  type OrderChange,
} from '../../forms/internal/calculationOrder';
import { PageIndexLookup, readButtonPresses } from '../../forms/internal/buttonImage';
import { acquireFormModel } from '../../forms/internal/formModelCache';
import { formMutationMeta, redrawnByValue } from '../../forms/internal/formMutationMeta';
import { readFieldAt } from '../../forms/internal/readFormSnapshot';
import { resolveFieldRef } from '../../forms/internal/resolveFieldRef';
import { withWidgetRows } from '../../forms/internal/widgetRows';
import type {
  CalculationOrderStep,
  CapturedObject,
  FieldRemoveStep,
  FieldRestoreStep,
  AddedWidgetsStep,
  ObjectsRevertStep,
  RepeatedFieldsStep,
  ReverseStep,
  RevertFallback,
  StepRights,
  WidgetDeleteStep,
  WidgetRestoreStep,
} from '../ChangeRecord';
import { fieldLocksOf } from '../../forms/internal/signatureLocks';

type Op<T extends ChangeOp['type']> = Extract<
  ChangeOp<PdfCoordinates, WireAnnotationResources>,
  { type: T }
>;

/** What a value write may write in a widget: its appearance and its look. */
const WIDGET_KEYS = ['AP', 'MK'];

/** The kinds that hold a value: the ones a reset puts back. */
const VALUE_FAMILIES = new Set(['text', 'checkbox', 'radio', 'combobox', 'listbox']);

/** The ops that fill a form; the rest change its design. */
const FILLS: ReadonlySet<ChangeItemType> = new Set([
  'forms.setValue',
  'forms.setDisplay',
  'forms.setAppearanceText',
  'forms.reset',
  'forms.setSignatureAppearance',
  'forms.setButtonImage',
]);

// ---------------------------------------------------------------------------
// Ops
// ---------------------------------------------------------------------------

/** `forms.setValue`; its reverse puts back the value, and the widgets as they were. */
export function setValue(ctx: ChangeContext, op: Op<'forms.setValue'>, opIndex: number): Done {
  const before = readField(ctx, op.field);
  authorizeFill(ctx, before);
  assertExpected(opIndex, valueOf(before.field), op.expect);
  return writeValue(ctx, before, op.value);
}

/** `forms.setDisplay`: a script's visibility effect. */
export function setDisplay(ctx: ChangeContext, op: Op<'forms.setDisplay'>): Done {
  const before = readField(ctx, op.field);
  authorizeScriptOutput(ctx, before);
  return writeEffect(
    ctx,
    'forms.setDisplay',
    (mutator) => mutator.setDisplay(op.field, op.display, ctx.signal),
    before,
  );
}

/** `forms.setAppearanceText`: a script's formatted text, drawn without changing the value. */
export function setAppearanceText(ctx: ChangeContext, op: Op<'forms.setAppearanceText'>): Done {
  const before = readField(ctx, op.field);
  authorizeFill(ctx, before);
  return writeEffect(
    ctx,
    'forms.setAppearanceText',
    (mutator) => mutator.setAppearanceText(op.field, op.text, ctx.signal),
    before,
  );
}

/** `forms.reset`; its reverse puts back each field it changed. */
export function reset(ctx: ChangeContext, op: Op<'forms.reset'>): Done {
  authorizeSomeFill(ctx);
  const targets = op.fields
    ? op.fields.map((ref) => readField(ctx, ref))
    : allFields(ctx).filter(({ field }) => VALUE_FAMILIES.has(field.kind));
  // A reset fills in every field it puts back: each must be the caller's to fill.
  for (const target of targets) authorizeFieldWrite(ctx.authority, target.field.assignment, 'fill');
  const pending = captureBefore(ctx.runtime, ctx.session, targets.flatMap(objectsOf));
  const result = new FormMutator(ctx.runtime, ctx.session, ctx.fonts).reset(
    op.fields ? [...op.fields] : undefined,
    ctx.signal,
  );
  const objects = captureAfter(ctx.runtime, ctx.session, pending);
  const changed = new Set(result.fields.map((field) => numberOf(field.ref)));
  const item: ChangeItem<PdfCoordinates> = { type: 'forms.reset', ...rows(ctx, result) };
  // Every field was at its default already: nothing was written to undo.
  if (changed.size === 0) return { item, reverse: [] };
  return {
    item,
    reverse: [
      {
        kind: 'objects.revert',
        reports: 'forms.reset',
        objects,
        subject: { fields: [...changed] },
        fallback: {
          kind: 'value',
          fields: targets
            .filter(({ objectNumber }) => changed.has(objectNumber))
            .map(({ objectNumber, field }) => ({
              objectNumber,
              before: valueOf(field),
              left: valueOf(result.fields.find((f) => numberOf(f.ref) === objectNumber)!),
            })),
        },
      },
    ],
  };
}

/** `forms.create`; its reverse deletes the field, when nobody changed it since. */
export function createField(ctx: ChangeContext, op: Op<'forms.create'>): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  if (draftWritesScripts(op.draft)) authorizeCapability(ctx.authority, 'doc.forms.script');
  // A field is in no group until the draft names one, whatever the caller's own group is.
  authorizeFieldAssignment(ctx.authority, draftAssignment(op.draft));
  const { field, calculationOrder } = new FormMutator(
    ctx.runtime,
    ctx.session,
    ctx.fonts,
  ).createField(op.draft, ctx.signal, ctx.authority.identity, {
    ...(op.objectNumber !== undefined ? { objectNumber: op.objectNumber } : {}),
    ...(op.widgetObjectNumbers ? { widgetObjectNumbers: op.widgetObjectNumbers } : {}),
  });
  // Its undo deletes the field, which takes it out of the calculation order too.
  return {
    item: { type: 'forms.create', ...fieldResult(ctx, field), ...orderResult(calculationOrder) },
    reverse: [removeStepOf(ctx, field)],
  };
}

/**
 * `forms.copy`: new fields from fields of this document (see
 * `FormCopier.copy`). Its reverse deletes each field it made, the last made
 * first, when nobody changed it since; each takes its widgets and its place
 * in the calculation order with it.
 */
export function copyFields(ctx: ChangeContext, op: Op<'forms.copy'>): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const result = new FormCopier(ctx.runtime, ctx.session, ctx.fonts).copy(
    {
      fields: op.fields,
      ...(op.widgets ? { widgets: op.widgets } : {}),
      ...(op.page ? { page: op.page } : {}),
      ...(op.offset ? { offset: op.offset } : {}),
      values: op.values ?? true,
      ...(op.objectNumbers ? { objectNumbers: op.objectNumbers } : {}),
      actor: ctx.authority.identity,
      mayScript: allowsCapability(ctx.authority, 'doc.forms.script'),
      // A copy is the caller's own create: it keeps its source's assignment
      // when the caller may give it.
      assignmentOf: (assignment) => newFieldAssignment(ctx, assignment),
      limits: ctx.limits,
    },
    ctx.signal,
  );
  const reverse = result.fields.map((field) => removeStepOf(ctx, field));
  return { item: { type: 'forms.copy', ...result }, reverse: reverse.reverse() };
}

/**
 * `forms.repeat`: a field on more pages (see `FormRepeater`). Its reverse is
 * one step either way, so an undo costs what the repeat cost. As fields
 * ({@link repeatFieldsBack}) the fields it made are deleted together. As
 * boxes ({@link repeatWidgetsBack}) the new widgets leave their pages and
 * the field's dictionary goes back as it was: only that dictionary is
 * captured, so the record stays small however many pages there are.
 */
export function repeatField(ctx: ChangeContext, op: Op<'forms.repeat'>): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const repeater = new FormRepeater(ctx.runtime, ctx.session, ctx.fonts);
  const plan = repeater.plan(
    {
      field: op.field,
      pages: op.pages,
      ...(op.as ? { as: op.as } : {}),
      ...(op.objectNumbers ? { objectNumbers: op.objectNumbers } : {}),
      mayScript: allowsCapability(ctx.authority, 'doc.forms.script'),
      limits: ctx.limits,
    },
    ctx.signal,
  );
  const dropped = [...plan.dropped];
  if (plan.pages.length === 0) {
    const meta = formMutationMeta(ctx.session.writeStamp(), [], []);
    return {
      item: { type: 'forms.repeat', as: plan.as, fields: [], widgets: [], dropped, meta },
      reverse: [],
    };
  }
  if (plan.as === 'fields') {
    const made = repeater.createFields(
      plan,
      {
        ...(op.objectNumbers ? { objectNumbers: op.objectNumbers } : {}),
        actor: ctx.authority.identity,
        // A new field is the caller's own create: it keeps the field's
        // assignment when the caller may give it.
        assignmentOf: (assignment) => newFieldAssignment(ctx, assignment),
      },
      ctx.signal,
    );
    return {
      item: { type: 'forms.repeat', as: 'fields', ...made, dropped },
      reverse: [
        {
          kind: 'fields.repeat',
          direction: 'remove',
          left: made.fields,
          guards: made.fields.map((field) => widgetGuards(ctx, field.widgets as FormWidget[])),
          captures: [],
        },
      ],
    };
  }

  const before = readField(ctx, op.field);
  const { split: merged, mergedEntry } = splitAhead(ctx, before);
  const pending = captureBefore(ctx.runtime, ctx.session, [
    { objectNumber: before.objectNumber, deep: WIDGET_KEYS },
  ]);
  const { added, split } = repeater.addBoxes(plan, op.objectNumbers, ctx.signal);
  const step = addedWidgetsStep(ctx, 'forms.repeat', before.objectNumber, pending, added, {
    merged,
    mergedEntry,
    widget: split[0] ?? null,
  });
  return {
    item: repeatedBoxes(ctx, before.objectNumber, [...movedOf(step), ...added], dropped),
    reverse: [step],
  };
}

/**
 * A field stored as one object with its widget, before an add splits it:
 * its widget, and its entry on its page as it is (put back by the add's
 * undo). Nulls for any other field.
 */
function splitAhead(
  ctx: ChangeContext,
  before: ReadField,
): { split: FormWidget | null; mergedEntry: Uint8Array | null } {
  const merged = (before.field.widgets as FormWidget[]).find(
    (widget) => widget.objectNumber === before.objectNumber && widget.page,
  );
  if (!merged?.page) return { split: null, mergedEntry: null };
  const { pageIndex } = ctx.session.resolvePageRef(merged.page);
  const docPtr = ctx.session.requireDocPtr();
  const index = ctx.runtime.fn.EPDFPage_GetAnnotIndexByObjectNumberRaw(
    docPtr,
    pageIndex,
    merged.objectNumber,
  );
  if (index < 0) return { split: null, mergedEntry: null };
  return { split: merged, mergedEntry: exportAnnots(ctx.runtime, docPtr, pageIndex, [index]) };
}

/**
 * The step that takes away the widgets an op just added to the field at
 * `fieldObjectNumber`: the field's dictionary (`pending`, captured before
 * the op), and each widget it made as the op left it.
 */
function addedWidgetsStep(
  ctx: ChangeContext,
  reports: AddedWidgetsStep['reports'],
  fieldObjectNumber: number,
  pending: readonly PendingCapture[],
  added: readonly FormWidget[],
  split: {
    merged: FormWidget | null;
    mergedEntry: Uint8Array | null;
    widget: FormWidget | null;
  },
): AddedWidgetsStep {
  const step: AddedWidgetsStep = {
    kind: 'widgets.added',
    reports,
    direction: 'remove',
    fieldObjectNumber,
    added,
    split:
      split.merged && split.mergedEntry && split.widget
        ? { merged: split.merged, mergedEntry: split.mergedEntry, widget: split.widget }
        : null,
    objects: captureAfter(ctx.runtime, ctx.session, pending),
    guards: [],
    kids: [],
    states: [],
    values: [],
    widgets: [],
    captures: [],
  };
  // Each widget's on-state and value, which joining the field again takes (empty for a kind
  // without them).
  const { field } = readFieldByNumber(ctx, fieldObjectNumber);
  const toggleOf = new Map(
    field.widgets.map((w) => [
      w.objectNumber,
      'onState' in w ? { state: w.onState, value: w.exportValue } : null,
    ]),
  );
  const made = madeOf(step);
  return {
    ...step,
    guards: widgetGuards(ctx, made),
    kids: field.widgets.map((widget) => widget.objectNumber),
    states: made.map((widget) => toggleOf.get(widget.objectNumber)?.state ?? ''),
    values: made.map((widget) => toggleOf.get(widget.objectNumber)?.value ?? ''),
  };
}

/** The widgets a split moved: the field's own widget as it was, and the one it became. */
const movedOf = (step: AddedWidgetsStep): FormWidget[] =>
  step.split ? [step.split.merged, step.split.widget] : [];

/** Every widget an add made, in the order the field lists them: a split's first, then the added ones. */
const madeOf = (step: AddedWidgetsStep): FormWidget[] =>
  step.split ? [step.split.widget, ...step.added] : [...step.added];

/** Each widget as it is now, the guard a step compares with before it writes. */
function widgetGuards(ctx: ChangeContext, widgets: readonly FormWidget[]): CapturedObject[] {
  return captureAfter(
    ctx.runtime,
    ctx.session,
    widgets.map((widget) => ({ objectNumber: widget.objectNumber, deep: [], before: null })),
  );
}

/**
 * The widgets an add made, taken away again (its undo) or brought back (its
 * redo), when the field and each widget the add made still read as the step
 * before left them.
 *
 * - **Undo.** Each widget leaves the field, through the field's own list of
 *   widgets wherever the file keeps it (`EPDFForm_DetachWidget`), and then
 *   its page, through the page's list, captured as it goes. A field the add
 *   split goes back onto its page where its split widget is now. Then the
 *   field's dictionary goes back as it was.
 * - **Redo.** Each widget goes back onto its page at its place, the field's
 *   dictionary goes back as the undo found it without these widgets, and
 *   each widget joins the field again in its order (`EPDFForm_AttachWidget`)
 *   and is put back exactly as it was, look and all. A split field leaves
 *   its page again, its split widget taking its place there.
 *
 * A page that is gone took its widgets with it.
 */
export function addedWidgetsBack(ctx: ChangeContext, step: AddedWidgetsStep): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const removes = step.direction === 'remove';
  const undone = step.reports === 'forms.addWidget' ? 'forms.removeWidget' : 'forms.repeat';
  const leaves = removes ? undone : step.reports;
  if (
    !unchangedSince(ctx.runtime, ctx.session, step.objects) ||
    !unchangedSince(ctx.runtime, ctx.session, step.guards) ||
    !sameNumbers(widgetNumbersOf(ctx, step.fieldObjectNumber), step.kids)
  ) {
    return leftAlone(ctx, leaves);
  }
  const { fn, mem } = ctx.runtime;
  const docPtr = ctx.session.requireDocPtr();
  const pageIndexOf = (page: PageRef): number | null => {
    try {
      return ctx.session.resolvePageRef(page).pageIndex;
    } catch {
      return null;
    }
  };
  const indexOn = (pageIndex: number, objectNumber: number): number =>
    fn.EPDFPage_GetAnnotIndexByObjectNumberRaw(docPtr, pageIndex, objectNumber);
  const removeAt = (pageIndex: number, index: number, what: string): void => {
    if (!fn.EPDFPage_RemoveAnnotRaw(docPtr, pageIndex, index)) {
      throw new EngineError(EngineErrorCode.Unknown, `${what} could not leave its page`);
    }
  };
  /** Moves the entry of `objectNumber` on a page to `to`: where the one it stands in for was. */
  const moveTo = (pageIndex: number, objectNumber: number, to: number): void => {
    const at = indexOn(pageIndex, objectNumber);
    if (at < 0 || to < 0 || at === to) return;
    const moved = withScratch(mem, 4, (indexPtr) => {
      mem.poke(indexPtr, 'i32', at, 0);
      return fn.EPDFPage_MoveAnnotsRaw(docPtr, pageIndex, indexPtr, 1, to);
    });
    if (!moved) throw new EngineError(EngineErrorCode.Unknown, 'an annotation could not move');
  };
  const field = step.fieldObjectNumber;
  const { split } = step;
  const made = madeOf(step);
  const splitPage = split?.merged.page ? pageIndexOf(split.merged.page) : null;
  const captures: { page: PageRef; capture: Uint8Array }[] = [];
  let widgets: { objectNumber: number; capture: Uint8Array }[] = [];
  let widgetEntry: Uint8Array | undefined;
  let objects: CapturedObject[];

  if (removes) {
    // Each widget as it is, to put back exactly on a redo; then it leaves the field's list.
    widgets = made.map((widget) => ({
      objectNumber: widget.objectNumber,
      capture: exportDict(ctx.runtime, docPtr, widget.objectNumber, WIDGET_KEYS),
    }));
    for (const widget of made) {
      if (!fn.EPDFForm_DetachWidget(docPtr, field, widget.objectNumber)) {
        throw new EngineError(EngineErrorCode.Unknown, 'a widget could not leave its field');
      }
    }
    const byPage = new Map<number, FormWidget[]>();
    for (const widget of step.added) {
      if (!widget.page) continue;
      const list = byPage.get(widget.page.objectNumber) ?? [];
      list.push(widget);
      byPage.set(widget.page.objectNumber, list);
    }
    for (const [pageObjectNumber, onPage] of byPage) {
      const page = onPage[0]!.page!;
      if (pageIndexOf(page) === null) continue;
      // An annotation born inline is named by its place: it gets a number before entries move.
      promoteInlineAnnotations(ctx.runtime, ctx.session, pageObjectNumber);
      const pageIndex = pageIndexOf(page)!;
      const indexes = onPage
        .map((widget) => indexOn(pageIndex, widget.objectNumber))
        .filter((index) => index >= 0)
        .sort((left, right) => left - right);
      if (indexes.length === 0) continue;
      captures.push({ page, capture: exportAnnots(ctx.runtime, docPtr, pageIndex, indexes) });
      // The last first, so the places of the ones still to go hold.
      for (const index of [...indexes].reverse()) removeAt(pageIndex, index, 'a widget');
    }
    // The split widget leaves its page, and the field takes its place there: where it is now.
    if (split && splitPage !== null) {
      const index = indexOn(splitPage, split.widget.objectNumber);
      if (index >= 0) {
        widgetEntry = exportAnnots(ctx.runtime, docPtr, splitPage, [index]);
        removeAt(splitPage, index, 'the split widget');
      }
      importAnnots(ctx.runtime, docPtr, splitPage, split.mergedEntry);
      moveTo(splitPage, split.merged.objectNumber, index);
    }
    ctx.session.invalidateDerived();
    // The field's dictionary as it was; the redo starts from it as it is now, without these widgets.
    objects = revertObjects(ctx.runtime, ctx.session, step.objects);
  } else {
    // Every page is checked before the first widget goes back.
    const targets = step.captures.map(({ page, capture }) => ({
      pageIndex: pageIndexOf(page),
      capture,
    }));
    if (targets.some(({ pageIndex }) => pageIndex === null)) return leftAlone(ctx, leaves);
    if (split && (splitPage === null || !split.widgetEntry)) return leftAlone(ctx, leaves);
    // The field leaves its widget's place on the page, and the split widget takes it again.
    if (split && splitPage !== null && split.widgetEntry) {
      const index = indexOn(splitPage, split.merged.objectNumber);
      if (index >= 0) {
        // The field is no object the add made: its entry leaves the page, and it stays.
        removeAt(splitPage, index, 'the field');
        assertStays(ctx, split.merged.objectNumber);
      }
      importAnnots(ctx.runtime, docPtr, splitPage, split.widgetEntry);
      moveTo(splitPage, split.widget.objectNumber, index);
    }
    for (const { pageIndex, capture } of targets) {
      importAnnots(ctx.runtime, docPtr, pageIndex!, capture);
    }
    ctx.session.invalidateDerived();
    const reverted = revertObjects(ctx.runtime, ctx.session, step.objects);
    // Each widget joins the field's own list again, in its order, its value back in a list of
    // values the field has (/Opt), then reads as it did.
    made.forEach((widget, at) => {
      const value = step.values[at] ?? '';
      const valuePtr = value !== '' ? mem.writeU16String(value) : NULL_PTR;
      let joined: boolean;
      try {
        joined = fn.EPDFForm_AttachWidget(
          docPtr,
          field,
          widget.objectNumber,
          step.states[at] ?? '',
          valuePtr,
          0,
        );
      } finally {
        if (valuePtr !== NULL_PTR) mem.free(valuePtr);
      }
      if (!joined) {
        throw new EngineError(EngineErrorCode.Unknown, 'a widget could not join its field again');
      }
    });
    for (const { capture } of step.widgets) importDict(ctx.runtime, docPtr, capture);
    ctx.session.invalidateDerived();
    objects = reverted.map((object) => ({
      ...object,
      after: canonicalDict(ctx.runtime, docPtr, object.objectNumber, []),
    }));
  }
  const changed = [...movedOf(step), ...step.added];
  return {
    item:
      step.reports === 'forms.repeat'
        ? repeatedBoxes(ctx, field, changed, [], removes)
        : linkItem(ctx, leaves, field, changed),
    reverse: [
      {
        ...step,
        direction: removes ? 'restore' : 'remove',
        objects,
        guards: removes ? [] : widgetGuards(ctx, made),
        kids: widgetNumbersOf(ctx, field) ?? [],
        widgets: removes ? widgets : [],
        captures: removes ? captures : [],
        split: split
          ? {
              merged: split.merged,
              mergedEntry: split.mergedEntry,
              widget: split.widget,
              ...(removes && widgetEntry ? { widgetEntry } : {}),
            }
          : null,
      },
    ],
  };
}

/** The object numbers of a field's widgets, in its order; `null` for a field the form doesn't have. */
function widgetNumbersOf(ctx: ChangeContext, fieldObjectNumber: number): number[] | null {
  return (
    tryReadFieldByNumber(ctx, fieldObjectNumber)?.field.widgets.map(
      (widget) => widget.objectNumber,
    ) ?? null
  );
}

const sameNumbers = (now: readonly number[] | null, then: readonly number[]): boolean =>
  now !== null && now.length === then.length && now.every((number, at) => number === then[at]);

/**
 * Refuses, and so takes the whole change back, when the object at
 * `objectNumber` is gone: an entry that leaves a page takes the object with it
 * when the change made the object itself.
 */
function assertStays(ctx: ChangeContext, objectNumber: number): void {
  try {
    canonicalDict(ctx.runtime, ctx.session.requireDocPtr(), objectNumber, []);
  } catch {
    throw new EngineError(
      EngineErrorCode.Unknown,
      `object ${objectNumber} went with its entry on the page`,
    );
  }
}

/** A `forms.addWidget` or `forms.removeWidget` item: the field, and the rows of `widgets` a page shows. */
function linkItem(
  ctx: ChangeContext,
  type: ChangeItemType,
  fieldObjectNumber: number,
  widgets: readonly FormWidget[],
): ChangeItem<PdfCoordinates> {
  const { field } = readFieldByNumber(ctx, fieldObjectNumber);
  return {
    type,
    ...rows(ctx, {
      field,
      meta: formMutationMeta(ctx.session.writeStamp(), [field.ref], [...widgets]),
    }),
  } as ChangeItem<PdfCoordinates>;
}

/**
 * A repeat's fields taken away again (its undo) or brought back (its redo),
 * with the form read once for all of them. A remove deletes each field that
 * still reads as the step before left it, capturing it as it goes; a restore
 * brings back each whose name is free and whose pages are there. The undo's
 * item names the fields that went in `fields`, each as it was.
 */
export function repeatFieldsBack(ctx: ChangeContext, step: RepeatedFieldsStep): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const docPtr = ctx.session.requireDocPtr();
  if (step.direction === 'remove') {
    // A field, or a widget of it, someone changed since stays.
    const going = step.left.flatMap((left, at) => {
      const now = tryReadFieldByNumber(ctx, numberOf(left.ref));
      return now &&
        valuesEqual(now.field, left) &&
        unchangedSince(ctx.runtime, ctx.session, step.guards[at] ?? [])
        ? [now]
        : [];
    });
    if (going.length === 0) return leftAlone(ctx, 'forms.repeat');
    // Each field as its delete removes it, captured before the first one goes.
    const captures = going.map(({ objectNumber, field }) => ({
      objectNumber,
      name: field.name,
      pages: field.widgets.flatMap((widget) => (widget.page ? [widget.page] : [])),
      capture: exportField(ctx.runtime, docPtr, objectNumber),
    }));
    const { removedWidgets, calculationOrder } = new FormMutator(
      ctx.runtime,
      ctx.session,
    ).deleteFields(
      going.map(({ objectNumber }) => fieldRefOf(objectNumber)),
      ctx.signal,
    );
    const fields = going.map(({ field }) => field);
    return {
      item: {
        type: 'forms.repeat',
        as: 'fields',
        undone: true,
        fields,
        widgets: [],
        dropped: [],
        ...orderResult(calculationOrder),
        meta: formMutationMeta(
          ctx.session.writeStamp(),
          fields.map((field) => field.ref),
          removedWidgets,
          [],
        ),
      },
      // The redo brings the fields back first, then into the calculation order.
      reverse: [
        { kind: 'fields.repeat', direction: 'restore', left: [], guards: [], captures },
        ...(calculationOrder ? [orderStep(calculationOrder)] : []),
      ],
    };
  }

  // A name another field has, or one it sits under or above, is taken.
  const taken = fieldNamesOf(ctx);
  const back = step.captures.filter(({ name, pages }) => {
    if (fieldNameTaken(taken, name)) return false;
    try {
      for (const page of pages) ctx.session.resolvePageRef(page);
    } catch {
      return false;
    }
    taken.add(name);
    return true;
  });
  if (back.length === 0) return leftAlone(ctx, 'forms.repeat');
  for (const { capture } of back) importField(ctx.runtime, docPtr, capture);
  ctx.session.invalidateDerived();
  const fields = back.map(({ objectNumber }) => readFieldByNumber(ctx, objectNumber).field);
  return {
    item: {
      type: 'forms.repeat',
      as: 'fields',
      ...rows(ctx, {
        fields,
        meta: formMutationMeta(
          ctx.session.writeStamp(),
          fields.map((field) => field.ref),
          fields.flatMap((field) => field.widgets as FormWidget[]),
        ),
      }),
      dropped: [],
    },
    reverse: [
      {
        kind: 'fields.repeat',
        direction: 'remove',
        left: fields,
        guards: fields.map((field) => widgetGuards(ctx, field.widgets as FormWidget[])),
        captures: [],
      },
    ],
  };
}

/** The full name of every field of the form, read by name alone. */
function fieldNamesOf(ctx: ChangeContext): Set<string> {
  const { fn, mem } = ctx.runtime;
  const model = acquireFormModel(ctx.runtime, ctx.session);
  const names = new Set<string>();
  const count = fn.EPDFForm_CountFields(model);
  for (let index = 0; index < count; index++) {
    const name = readUtf16String(mem, (buf, cap) =>
      fn.EPDFForm_GetFieldName(model, index, buf, cap),
    );
    if (name) names.add(name);
  }
  return names;
}

/**
 * What a repeat as boxes answers, and its undo (`undone`) and redo: the
 * field as it is now, and of `widgets` (the ones the repeat added or moved)
 * the rows of those a page shows. After an undo that is none of the added
 * ones: the meta names them all, and one without a row is gone.
 */
function repeatedBoxes(
  ctx: ChangeContext,
  fieldObjectNumber: number,
  widgets: readonly FormWidget[],
  dropped: FormImportDrop[] = [],
  undone = false,
): ChangeItem<PdfCoordinates> {
  const { field } = readFieldByNumber(ctx, fieldObjectNumber);
  return {
    type: 'forms.repeat',
    as: 'boxes',
    ...rows(ctx, {
      fields: [field],
      meta: formMutationMeta(ctx.session.writeStamp(), [field.ref], [...widgets]),
    }),
    dropped,
    ...(undone ? { undone: true } : {}),
  };
}

/**
 * `forms.update`. Its reverse puts the field and its widgets back as they
 * were; when someone changed them since (filled the field in, say), it puts
 * back each property still holding what the update set.
 */
export function updateField(ctx: ChangeContext, op: Op<'forms.update'>, opIndex: number): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  if (writesScripts(op.patch.actions)) authorizeCapability(ctx.authority, 'doc.forms.script');
  const before = readField(ctx, op.field);
  // A new assignment takes its right (none for `unassigned`: form design,
  // checked above); the one the field has takes none.
  const assignment = assignmentAfter(op.patch, before.field);
  if (!assignmentsEqual(assignment, before.field.assignment)) {
    authorizeFieldAssignment(ctx.authority, assignment);
  }
  assertExpected(opIndex, propertiesOf(before.field), op.expect);
  return writeUpdate(ctx, before, op.patch);
}

/** `forms.delete`; its reverse brings back the field, its widgets and the parents it pruned. */
export function deleteField(ctx: ChangeContext, op: Op<'forms.delete'>, opIndex: number): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const before = readField(ctx, op.field);
  assertExpected(opIndex, before.field, op.expect);
  return writeDelete(ctx, before);
}

/**
 * `forms.addWidget`. Its reverse is one step ({@link addedWidgetsBack}): the
 * new widget leaves its page, a field it split takes its widget's place
 * again, and the field's dictionary goes back as it was.
 */
export function addWidget(ctx: ChangeContext, op: Op<'forms.addWidget'>): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  if (writesScripts(op.placement.actions)) authorizeCapability(ctx.authority, 'doc.forms.script');
  const before = readField(ctx, op.field);
  const { split: merged, mergedEntry } = splitAhead(ctx, before);
  const pending = captureBefore(ctx.runtime, ctx.session, [
    { objectNumber: before.objectNumber, deep: WIDGET_KEYS },
  ]);
  const { field, widget } = new FormMutator(ctx.runtime, ctx.session, ctx.fonts).addWidget(
    op.field,
    op.placement,
    ctx.signal,
    {
      ...(op.objectNumber !== undefined ? { objectNumber: op.objectNumber } : {}),
      ...(op.splitObjectNumber !== undefined ? { splitObjectNumber: op.splitObjectNumber } : {}),
    },
  );
  // The new widget, and a merged field's widget half at its new number: both are new to the
  // field, and both are the answer's widgets, so a reader knows where the split one went.
  const known = new Set(before.field.widgets.map((w) => w.objectNumber));
  const added = (field.widgets as FormWidget[]).filter((w) => !known.has(w.objectNumber));
  const split = added.find((w) => w.objectNumber !== widget.objectNumber) ?? null;
  const step = addedWidgetsStep(
    ctx,
    'forms.addWidget',
    before.objectNumber,
    pending,
    added.filter((w) => w.objectNumber === widget.objectNumber),
    { merged, mergedEntry, widget: split },
  );
  return {
    item: {
      type: 'forms.addWidget',
      ...rows(ctx, {
        field,
        meta: formMutationMeta(ctx.session.writeStamp(), [field.ref], added),
      }),
    },
    reverse: [step],
  };
}

/** `forms.removeWidget`; its reverse attaches the widget again, as it was. */
export function removeWidget(ctx: ChangeContext, op: Op<'forms.removeWidget'>): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const before = readField(ctx, op.field);
  const widget = op.widget.kind === 'objectNumber' ? op.widget.objectNumber : 0;
  const pending = captureBefore(ctx.runtime, ctx.session, [
    { objectNumber: before.objectNumber, deep: [] },
    { objectNumber: widget, deep: [] },
  ]);
  const result = new FormMutator(ctx.runtime, ctx.session, ctx.fonts).detachWidget(
    op.field,
    op.widget,
    ctx.signal,
  );
  const objects = captureAfter(ctx.runtime, ctx.session, pending);
  return {
    item: {
      type: 'forms.removeWidget',
      ...rows(ctx, {
        field: result.field,
        meta: formMutationMeta(ctx.session.writeStamp(), [result.field.ref], [result.widget]),
      }),
    },
    reverse: [revertStep('forms.addWidget', objects, [before.objectNumber])],
  };
}

/**
 * `forms.deleteWidget`: the widget leaves its page, and its field when it has
 * one. Its reverse brings it back at its place and into its field.
 */
export function deleteWidget(
  ctx: ChangeContext,
  op: Op<'forms.deleteWidget'>,
  opIndex: number,
): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const current = readAnnotation(ctx, op.widget);
  if (current.subtype !== 'widget') {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `${current.subtype} is not a widget: delete it with page.annotations.delete`,
      { details: { field: 'widget' } },
    );
  }
  assertExpected(opIndex, current, op.expect);
  return writeWidgetDelete(ctx, current);
}

/**
 * Brings back a widget a delete removed (see `WidgetRestoreStep`): onto its
 * page at its place, then into its field, whose dictionary goes back as it
 * was before the widget left it.
 */
export function restoreWidget(ctx: ChangeContext, step: WidgetRestoreStep): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  let pageIndex: number;
  try {
    pageIndex = ctx.session.resolvePageRef(step.page).pageIndex;
  } catch {
    return leftAlone(ctx, 'forms.restoreWidget');
  }
  if (tryWidgetRow(ctx, step.widget)) return leftAlone(ctx, 'forms.restoreWidget');
  // The widget is gone, so only its field shows whether the delete still holds.
  const fieldObjects = step.detached.filter(
    (object) => object.objectNumber === step.fieldObjectNumber,
  );
  if (!unchangedSince(ctx.runtime, ctx.session, fieldObjects)) {
    return leftAlone(ctx, 'forms.restoreWidget');
  }
  importAnnots(ctx.runtime, ctx.session.requireDocPtr(), pageIndex, step.capture);
  ctx.session.invalidateDerived();
  if (step.detached.length > 0) revertObjects(ctx.runtime, ctx.session, step.detached);
  const row = widgetRow(ctx, step.widget);
  const field =
    step.fieldObjectNumber === null ? null : readFieldByNumber(ctx, step.fieldObjectNumber).field;
  return {
    item: {
      type: 'forms.restoreWidget',
      field,
      widgets: [row],
      meta: formMutationMeta(ctx.session.writeStamp(), field ? [field.ref] : [], [
        widgetOf(ctx, step.widget),
      ]),
    },
    reverse: [{ kind: 'widget.delete', widget: step.widget, left: row }],
  };
}

/** Deletes a widget a restore brought back, when it is as the restore left it. */
export function deleteRestoredWidget(ctx: ChangeContext, step: WidgetDeleteStep): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const current = tryWidgetRow(ctx, step.widget);
  if (!current || !valuesEqual(current, step.left, IGNORED_ANNOTATION_KEYS)) {
    return leftAlone(ctx, 'forms.deleteWidget');
  }
  return writeWidgetDelete(ctx, current);
}

/**
 * `forms.updateWidget`: a widget's place and look, written as an annotation
 * update writes them. Its reverse puts the widget back as it was, or by value
 * what still shows the update.
 */
export function updateWidget(
  ctx: ChangeContext,
  op: Op<'forms.updateWidget'>,
  opIndex: number,
): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  if (writesScripts(op.patch.actions)) authorizeCapability(ctx.authority, 'doc.forms.script');
  const current = readAnnotation(ctx, op.widget);
  if (current.subtype !== 'widget') {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `${current.subtype} is not a widget: change it with doc.annotations.update`,
      { details: { field: 'widget' } },
    );
  }
  assertExpected(opIndex, current, op.expect);
  assertNewNameFree(ctx, current, op.patch.nm);
  return writeAnnotationUpdate(
    ctx,
    op.widget,
    { ...op.patch, subtype: 'widget' },
    'forms.updateWidget',
  );
}

/**
 * `forms.reorderWidgets`: the widgets' stacking order on their page, which is
 * also their tab order where the page's `/Tabs` follows it. Its reverse puts
 * them back beside their old neighbours.
 */
/** `forms.reorderCalculations`; its reverse puts each field back beside its old neighbours. */
export function reorderCalculations(ctx: ChangeContext, op: Op<'forms.reorderCalculations'>): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const { before, after, moved } = new FormMutator(
    ctx.runtime,
    ctx.session,
    ctx.fonts,
  ).reorderCalculations(op.fields, op.position, ctx.signal);
  return {
    item: calculationsItem(ctx, after, moved),
    reverse: [orderStep({ before, after })],
  };
}

/**
 * Takes back what a change did to the calculation order (see `orderBack`).
 * Left alone when nothing of it is still as the change left it.
 */
export function restoreCalculationOrder(ctx: ChangeContext, step: CalculationOrderStep): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const now = readCalculationOrder(ctx.runtime, acquireFormModel(ctx.runtime, ctx.session));
  const order = orderBack(
    now,
    step,
    (objectNumber) => tryReadFieldByNumber(ctx, objectNumber) !== null,
  );
  if (sameOrder(now, order)) return leftAlone(ctx, 'forms.reorderCalculations');
  writeCalculationOrder(ctx.runtime, ctx.session.requireDocPtr(), order);
  ctx.session.invalidateDerived();
  const moved = [...new Set([...now, ...order])].filter(
    (objectNumber) => now.indexOf(objectNumber) !== order.indexOf(objectNumber),
  );
  return {
    item: calculationsItem(ctx, order, moved),
    reverse: [orderStep({ before: now, after: order })],
  };
}

/** A calculation-order change's item: the whole new order, and the fields that moved. */
function calculationsItem(
  ctx: ChangeContext,
  order: readonly number[],
  moved: readonly number[],
): ChangeItem<PdfCoordinates> {
  return {
    type: 'forms.reorderCalculations',
    calculationOrder: order.map(fieldRefOf),
    meta: formMutationMeta(ctx.session.writeStamp(), moved.map(fieldRefOf), []),
  };
}

export function reorderWidgets(ctx: ChangeContext, op: Op<'forms.reorderWidgets'>): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const stack = readPageStack(ctx.runtime, ctx.session, op.page);
  const plan = planReorder(stack, 'widgets', op.widgets, op.position);
  applyReorder(ctx.runtime, ctx.session, plan);
  return reordered(ctx, plan, op.widgets);
}

/**
 * `forms.setSignatureAppearance`: a mark drawn in, or taken out (`null`). Its
 * reverse puts the widgets back as they were: the box for a mark drawn in,
 * the mark for one taken out.
 */
export function setSignatureAppearance(
  ctx: ChangeContext,
  op: Op<'forms.setSignatureAppearance'>,
): Done {
  const before = readField(ctx, op.field);
  authorizeFieldWrite(ctx.authority, before.field.assignment, 'sign');
  return recordRevert(ctx, before, 'forms.setSignatureAppearance', () =>
    new FormMutator(ctx.runtime, ctx.session, ctx.fonts).setSignatureAppearance(
      op.field,
      signatureAppearanceBytes(op.appearance),
      ctx.signal,
    ),
  );
}

/**
 * `forms.setButtonImage`: a push button's image put in, or taken out
 * (`null`). It is filling the field in, so it takes the fill right for the
 * field's group. Its reverse puts the widgets back as they were: their icons
 * and their looks.
 */
export function setButtonImage(ctx: ChangeContext, op: Op<'forms.setButtonImage'>): Done {
  const before = readField(ctx, op.field);
  authorizeFieldWrite(ctx.authority, before.field.assignment, 'fill');
  return recordRevert(ctx, before, 'forms.setButtonImage', () =>
    new FormMutator(ctx.runtime, ctx.session, ctx.fonts).setButtonImage(
      op.field,
      imageBytesOf(op.image),
      ctx.signal,
    ),
  );
}

/** A push button's image where it is written: its bytes, or `null` for none. */
function imageBytesOf(image: Op<'forms.setButtonImage'>['image']): Uint8Array | null {
  if (image === null) return null;
  if (ArrayBuffer.isView(image)) return image;
  throw new EngineError(
    EngineErrorCode.InvalidArg,
    "a push button's image reaches a write as bytes, never as a Blob",
  );
}

/**
 * `forms.import`: a bundle's fields, copied in (see `FormImporter.import`).
 * Its reverse deletes each field it made, the last made first, when nobody
 * changed it since; each takes its widgets and its place in the
 * calculation order with it.
 */
export function importForm(ctx: ChangeContext, op: FormImportOp): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  const rights = importRights(ctx, op);
  const result = new FormImporter(ctx.runtime, ctx.session, ctx.fonts).import(
    {
      bundle: op.bundle,
      ...(op.pages !== undefined ? { pages: op.pages } : {}),
      attribution: op.attribution,
      values: op.values ?? true,
      actor: op.actor ?? {},
      limits: op.limits,
      mayScript: (op.mayScript ?? false) && allowsCapability(ctx.authority, 'doc.forms.script'),
      // A restoring import keeps each field's assignment under the import's
      // rights; a copy is the caller's own create.
      assignmentOf: (assignment) => (rights ? assignment : newFieldAssignment(ctx, assignment)),
    },
    ctx.signal,
  );
  const reverse = result.fields.map((field) => removeStepOf(ctx, field, rights));
  return { item: { type: 'forms.import', ...result }, reverse: reverse.reverse() };
}

/**
 * `forms.importValues`: a bundle's values, filled into the fields of the
 * same name (see `FormImporter.planValues`). Each field's reverse puts back
 * its value, as a `setValue`'s does. A fill records nobody, so the import
 * restores no one and takes no `doc.forms.import`, whatever `attribution`
 * says.
 */
export function importFormValues(ctx: ChangeContext, op: FormImportOp): Done {
  authorizeSomeFill(ctx);
  const importer = new FormImporter(ctx.runtime, ctx.session, ctx.fonts);
  const plan = importer.planValues(op.bundle, op.limits, ctx.signal, (field) =>
    allowsFieldWrite(ctx.authority, field.assignment, 'fill'),
  );
  const fields: FormField<PdfCoordinates>[] = [];
  const reverse: ReverseStep[] = [];
  for (const write of plan.writes) {
    const before = { objectNumber: numberOf(write.target.ref), field: write.target };
    const pending = captureBefore(ctx.runtime, ctx.session, objectsOf(before));
    const field = importer.writeValue(write, ctx.signal);
    const objects = captureAfter(ctx.runtime, ctx.session, pending);
    fields.push(field);
    reverse.push({
      ...revertStep('forms.setValue', objects, [before.objectNumber]),
      fallback: {
        kind: 'value',
        fields: [
          {
            objectNumber: before.objectNumber,
            before: valueOf(write.target),
            left: valueOf(field),
          },
        ],
      },
    });
  }
  return {
    item: {
      type: 'forms.importValues',
      ...rows(ctx, {
        fields,
        dropped: [...plan.dropped],
        meta: formMutationMeta(
          ctx.session.writeStamp(),
          fields.map((field) => field.ref),
          fields.flatMap((field) => field.widgets as FormWidget[]),
        ),
      }),
    },
    reverse: reverse.reverse(),
  };
}

/**
 * A restoring import's rights, checked: `doc.forms.import`, which its undo
 * and redo take too (see `StepRights`). A stamping import takes none.
 */
function importRights(ctx: ChangeContext, op: FormImportOp): StepRights | undefined {
  if (op.attribution !== 'restore') return undefined;
  authorizeCapability(ctx.authority, 'doc.forms.import');
  return 'import';
}

// ---------------------------------------------------------------------------
// Who may fill in which field
// ---------------------------------------------------------------------------

/**
 * Check that the caller may fill in `target`: its group is theirs to fill;
 * or a script calculates it and the change also fills in a field of their
 * own, so the script's output travels with its input.
 */
function authorizeFill(ctx: ChangeContext, target: ReadField): void {
  if (allowsFieldWrite(ctx.authority, target.field.assignment, 'fill')) return;
  if (isCalculated(ctx, target) && ctx.fillsOwnField()) {
    authorizeUnprotected(ctx.authority, 'doc.forms.fill');
    return;
  }
  authorizeFieldWrite(ctx.authority, target.field.assignment, 'fill');
}

/**
 * Check a script's visibility output on `target` (`forms.setDisplay`): the
 * caller may fill the field in, or the change fills in a field of their own.
 */
function authorizeScriptOutput(ctx: ChangeContext, target: ReadField): void {
  if (allowsFieldWrite(ctx.authority, target.field.assignment, 'fill')) return;
  if (ctx.fillsOwnField()) {
    authorizeUnprotected(ctx.authority, 'doc.forms.fill');
    return;
  }
  authorizeFieldWrite(ctx.authority, target.field.assignment, 'fill');
}

/** Check that the caller may fill in some field, before the write knows which. */
function authorizeSomeFill(ctx: ChangeContext): void {
  if (!allowsSomeFieldWrite(ctx.authority, 'fill')) {
    authorizeCapability(ctx.authority, 'doc.forms.fill');
  }
}

/**
 * Check an undo or redo of a fill: each field it puts back, as the fill
 * would be (a signature's look is signing, the rest filling in).
 */
function authorizeRevertedFills(
  ctx: ChangeContext,
  step: ObjectsRevertStep & { subject: { fields: readonly number[] } },
): void {
  const action = step.reports === 'forms.setSignatureAppearance' ? 'sign' : 'fill';
  authorizeUnprotected(ctx.authority, action === 'sign' ? 'doc.sign' : 'doc.forms.fill');
  for (const objectNumber of step.subject.fields) {
    const target = tryReadFieldByNumber(ctx, objectNumber);
    if (!target) continue;
    if (action === 'sign') authorizeFieldWrite(ctx.authority, target.field.assignment, 'sign');
    else authorizeFill(ctx, target);
  }
}

/**
 * Who a new field is for, as its source was: checked as a create giving it
 * that assignment would be. Another group than the caller's own takes
 * `fields:set-group` for it, and `anyone` `fields:set-group:all`.
 */
function newFieldAssignment(ctx: ChangeContext, assignment: FieldAssignment): FieldAssignment {
  authorizeFieldAssignment(ctx.authority, assignment);
  return assignment;
}

/** Whether a script calculates the field: it has a calculate script and is in the calculation order. */
function isCalculated(ctx: ChangeContext, target: ReadField): boolean {
  if (!target.field.actions?.calculate) return false;
  const order = readCalculationOrder(ctx.runtime, acquireFormModel(ctx.runtime, ctx.session));
  return order.includes(target.objectNumber);
}

/** Whether `ops` fill in a field the caller may fill: its value, or its displayed text. */
export function opsFillOwnField<C extends Coordinates>(
  ctx: ChangeContext,
  ops: readonly RecordedOp<C, WireAnnotationResources>[],
): boolean {
  return ops.some((op) => {
    if (op.type !== 'forms.setValue' && op.type !== 'forms.setAppearanceText') return false;
    const target = tryReadField(ctx, op.field);
    return target !== null && allowsFieldWrite(ctx.authority, target.field.assignment, 'fill');
  });
}

/** Whether an undo's `steps` put back a fill of a field the caller may fill. */
export function stepsFillOwnField(ctx: ChangeContext, steps: readonly ReverseStep[]): boolean {
  return steps.some(
    (step) =>
      step.kind === 'objects.revert' &&
      (step.reports === 'forms.setValue' || step.reports === 'forms.setAppearanceText') &&
      'fields' in step.subject &&
      step.subject.fields.some((objectNumber) => {
        const target = tryReadFieldByNumber(ctx, objectNumber);
        return target !== null && allowsFieldWrite(ctx.authority, target.field.assignment, 'fill');
      }),
  );
}

// ---------------------------------------------------------------------------
// Steps
// ---------------------------------------------------------------------------

/**
 * Undoes a form write: the dictionaries back as they were, when each still
 * reads as the write left it. When one doesn't, a value write puts back each
 * field still showing the value it set; any other write is left alone.
 */
export function revertForm(
  ctx: ChangeContext,
  step: ObjectsRevertStep & { subject: { fields: readonly number[] } },
): Done {
  if (FILLS.has(step.reports)) authorizeRevertedFills(ctx, step);
  else authorizeCapability(ctx.authority, 'doc.forms.modify');
  if (step.rights) authorizeCapability(ctx.authority, 'doc.forms.import');
  if (unchangedSince(ctx.runtime, ctx.session, step.objects)) {
    const redo = revertObjects(ctx.runtime, ctx.session, step.objects);
    const fields = step.subject.fields.map(
      (objectNumber) => readFieldByNumber(ctx, objectNumber).field,
    );
    return {
      item: formItem(ctx, step.reports, fields),
      reverse: [{ ...step, objects: redo, ...swapFallback(step.fallback) }],
    };
  }
  if (step.fallback?.kind === 'properties') return revertProperties(ctx, step.fallback);
  if (step.fallback?.kind !== 'value') return leftAlone(ctx, step.reports);
  const written: Done[] = [];
  const skipped: string[] = [];
  for (const { objectNumber, before, left } of step.fallback.fields) {
    const current = tryReadFieldByNumber(ctx, objectNumber);
    if (current && valuesEqual(valueOf(current.field), left)) {
      written.push(writeValue(ctx, current, before));
    } else if (current) {
      skipped.push(current.field.name);
    }
  }
  if (written.length === 0) return leftAlone(ctx, step.reports);
  if (step.reports === 'forms.setValue' && written.length === 1) return written[0]!;
  const fields = written.map(({ item }) => (item as { field: FormField<PdfCoordinates> }).field);
  return {
    item: { ...resetResult(ctx, fields), ...(skipped.length > 0 ? { skipped } : {}) },
    reverse: written.flatMap((done) => done.reverse),
  };
}

/**
 * The second chance of a field update's undo: each property that still holds
 * what the update set goes back, through an ordinary update. A rename goes
 * back only while no sibling has taken the old name, the scripts only when
 * all of them can ({@link scriptsCanGoBack}), and an image field only while
 * every widget's press is free for its script ({@link canTakeImage}). Who
 * fills the field in is one property, `assignment`: a field another update
 * gave to someone since stays theirs.
 */
function revertProperties(
  ctx: ChangeContext,
  fallback: Extract<RevertFallback, { kind: 'properties' }>,
): Done {
  const current = tryReadFieldByNumber(ctx, fallback.objectNumber);
  if (!current) return leftAlone(ctx, 'forms.update');
  const now = propertiesOf(current.field) as Record<string, unknown>;
  const left = fallback.left as Record<string, unknown>;
  const restore = fallback.restore as Record<string, unknown>;
  const keys = Object.keys(left);
  const holds = keys.filter(
    (key) =>
      valuesEqual(now[key], left[key]) &&
      (key !== 'name' || nameIsFree(ctx, current.field.name, String(restore.name))) &&
      (key !== 'actions' || scriptsCanGoBack(left.actions, restore.actions)) &&
      (key !== 'takesImage' || restore.takesImage !== true || canTakeImage(ctx, current)),
  );
  if (holds.length === 0) return leftAlone(ctx, 'forms.update');
  const done = writeUpdate(ctx, current, pick(restore, holds) as FormFieldPatch);
  const skipped = keys.filter((key) => !holds.includes(key));
  const item = done.item;
  if (skipped.length === 0 || isSkippedItem(item) || item.type !== 'forms.update') return done;
  return { ...done, item: { ...item, skipped } };
}

/**
 * Whether the scripts an update replaced can all go back by value: `restore`
 * names every event `left` does. An event it leaves out held actions no
 * script write can make (a script that goes on to a GoTo, say). Putting only
 * the others back would undo half of the update and call it done, so the
 * scripts stay as the update left them.
 */
function scriptsCanGoBack(left: unknown, restore: unknown): boolean {
  const before = (restore ?? {}) as FieldActionsPatch;
  return Object.keys((left ?? {}) as FieldActionsPatch).every(
    (event) => before[event as FieldScriptEvent] !== undefined,
  );
}

/**
 * Whether a push button can be made an image field again: no widget's press
 * runs another action since, and each can be reached. An update that says
 * so is refused otherwise, and its undo would fail where it should leave
 * the property alone.
 */
function canTakeImage(ctx: ChangeContext, target: ReadField): boolean {
  const docPtr = ctx.session.requireDocPtr();
  const presses = readButtonPresses(
    ctx.runtime,
    docPtr,
    target.field.widgets,
    new PageIndexLookup(ctx.runtime, docPtr),
  );
  const placed = presses.filter((press) => press !== null);
  try {
    assertTakesImage(placed, presses.length - placed.length);
    return true;
  } catch (error) {
    if (EngineError.is(error) && error.code === EngineErrorCode.InvalidArg) return false;
    throw error;
  }
}

/** Whether the field `fullName` could be renamed to `segment`: no sibling holds that name. */
function nameIsFree(ctx: ChangeContext, fullName: string, segment: string): boolean {
  const parent = fullName.slice(0, fullName.lastIndexOf('.') + 1);
  return tryReadField(ctx, { kind: 'fqn', name: parent + segment }) === null;
}

/** The step that deletes `field` again, a field a write just made: it and its widgets as they are now. */
function removeStepOf(
  ctx: ChangeContext,
  field: FormField<PdfCoordinates>,
  rights?: StepRights,
): FieldRemoveStep {
  return {
    kind: 'field.remove',
    objectNumber: numberOf(field.ref),
    left: field,
    widgets: widgetGuards(ctx, field.widgets as FormWidget[]),
    ...(rights ? { rights } : {}),
  };
}

/**
 * Deletes a field a create or an import made, when nobody changed it, or
 * any of its widgets, since.
 */
export function removeField(ctx: ChangeContext, step: FieldRemoveStep): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  if (step.rights) authorizeCapability(ctx.authority, 'doc.forms.import');
  const current = tryReadFieldByNumber(ctx, step.objectNumber);
  if (
    !current ||
    !valuesEqual(current.field, step.left) ||
    !unchangedSince(ctx.runtime, ctx.session, step.widgets ?? [])
  ) {
    return leftAlone(ctx, 'forms.delete');
  }
  return writeDelete(ctx, current, step.rights);
}

/**
 * Brings back a field a delete removed. Left alone when another field took its
 * name, or a page its widgets were on is gone.
 */
export function restoreField(ctx: ChangeContext, step: FieldRestoreStep): Done {
  authorizeCapability(ctx.authority, 'doc.forms.modify');
  if (step.rights) authorizeCapability(ctx.authority, 'doc.forms.import');
  // A name another field has, or one it sits under or above, is taken.
  if (fieldNameTaken(fieldNamesOf(ctx), step.name)) return leftAlone(ctx, 'forms.restore');
  for (const page of step.pages) {
    try {
      ctx.session.resolvePageRef(page);
    } catch {
      return leftAlone(ctx, 'forms.restore');
    }
  }
  importField(ctx.runtime, ctx.session.requireDocPtr(), step.capture);
  ctx.session.invalidateDerived();
  const { field } = readFieldByNumber(ctx, step.objectNumber);
  return {
    item: { type: 'forms.restore', ...fieldResult(ctx, field) },
    reverse: [removeStepOf(ctx, field, step.rights)],
  };
}

// ---------------------------------------------------------------------------
// Writes, each recording its reverse
// ---------------------------------------------------------------------------

/**
 * A widget's delete: out of its field (the field's dictionary and the
 * widget's captured around it), then off its page (the widget captured as it
 * is there), recording the restore.
 */
function writeWidgetDelete(ctx: ChangeContext, widget: WidgetAnnotation<PdfCoordinates>): Done {
  const ref = widget.ref;
  // Captures go by object number: a widget born inline gets one first.
  promoteInlineAnnotations(ctx.runtime, ctx.session, ref.page.objectNumber);
  const widgetNumber = objectNumberOf(ctx, ref);
  const owner = widget.field ? readField(ctx, widget.field) : null;
  if (owner && owner.objectNumber === widgetNumber) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `widget ${widgetNumber} is its field's own dictionary (a merged field/widget) - delete the field with doc.forms.delete`,
      { details: { field: 'widget' } },
    );
  }

  let detached: CapturedObject[] = [];
  if (owner) {
    const pending = captureBefore(ctx.runtime, ctx.session, [
      { objectNumber: owner.objectNumber, deep: [] },
      { objectNumber: widgetNumber, deep: [] },
    ]);
    new FormMutator(ctx.runtime, ctx.session, ctx.fonts).detachWidget(
      { kind: 'objectNumber', objectNumber: owner.objectNumber },
      ref,
      ctx.signal,
    );
    detached = captureAfter(ctx.runtime, ctx.session, pending);
  }

  const { pageIndex, index } = resolveAnnotIndexRaw(ctx.runtime, ctx.session, ref);
  const capture = exportAnnots(ctx.runtime, ctx.session.requireDocPtr(), pageIndex, [index]);
  new AnnotationMutator(ctx.runtime, ctx.session, ctx.fonts).deleteReleasedWidget(ref, 0);
  ctx.session.invalidateDerived();

  const field = owner ? readFieldByNumber(ctx, owner.objectNumber).field : null;
  return {
    item: {
      type: 'forms.deleteWidget',
      widget: ref,
      page: ref.page,
      field,
      meta: formMutationMeta(ctx.session.writeStamp(), field ? [field.ref] : [], [
        { ref, objectNumber: widgetNumber, page: ref.page },
      ]),
    },
    reverse: [
      {
        kind: 'widget.restore',
        page: ref.page,
        widget: ref,
        capture,
        fieldObjectNumber: owner?.objectNumber ?? null,
        detached,
      },
    ],
  };
}

/** A value write to the field `before` reads, recording what it writes. */
function writeValue(ctx: ChangeContext, before: ReadField, value: FormFieldValue): Done {
  const ref: FormFieldRef = { kind: 'objectNumber', objectNumber: before.objectNumber };
  const pending = captureBefore(ctx.runtime, ctx.session, objectsOf(before));
  const result = new FormMutator(ctx.runtime, ctx.session, ctx.fonts).setValue(
    ref,
    value,
    ctx.signal,
  );
  const objects = captureAfter(ctx.runtime, ctx.session, pending);
  const item: ChangeItem<PdfCoordinates> = { type: 'forms.setValue', ...rows(ctx, result) };
  // The value it already held: nothing was written to undo.
  if (
    result.meta.changedWidgets.length === 0 &&
    valuesEqual(valueOf(before.field), valueOf(result.field))
  ) {
    return { item, reverse: [] };
  }
  return {
    item,
    reverse: [
      {
        ...revertStep('forms.setValue', objects, [before.objectNumber]),
        fallback: {
          kind: 'value',
          fields: [
            {
              objectNumber: before.objectNumber,
              before: valueOf(before.field),
              left: valueOf(result.field),
            },
          ],
        },
      },
    ],
  };
}

/** A script's display or formatted text on one field, as one write. */
function writeEffect(
  ctx: ChangeContext,
  type: 'forms.setDisplay' | 'forms.setAppearanceText',
  write: (mutator: FormMutator) => { meta: FormMutationMeta },
  before: ReadField,
): Done {
  let wrote = false;
  const done = recordRevert(ctx, before, type, () => {
    wrote =
      write(new FormMutator(ctx.runtime, ctx.session, ctx.fonts)).meta.changedWidgets.length > 0;
    return { field: readFieldByNumber(ctx, before.objectNumber).field };
  });
  // Widgets that already showed so were left as they were: nothing to undo.
  return wrote ? done : { item: done.item, reverse: [] };
}

/**
 * An update of the field `before` reads, recording the dictionaries it writes
 * and the properties it changes: their old values, and the values it left.
 */
function writeUpdate(ctx: ChangeContext, before: ReadField, patch: FormFieldPatch): Done {
  const ref: FormFieldRef = { kind: 'objectNumber', objectNumber: before.objectNumber };
  let order = null as OrderChange | null;
  const done = recordRevert(
    ctx,
    before,
    'forms.update',
    () => {
      const updated = new FormMutator(ctx.runtime, ctx.session, ctx.fonts).updateField(
        ref,
        patch,
        ctx.signal,
      );
      order = updated.calculationOrder;
      return updated;
    },
    (after) => {
      const was = propertiesOf(before.field) as Record<string, unknown>;
      const is = propertiesOf(after) as Record<string, unknown>;
      const named = Object.keys(patch).map(propertyWritten);
      const changed = [...new Set(named)].filter(
        (key) => key !== 'kind' && !valuesEqual(was[key], is[key]),
      );
      return {
        kind: 'properties',
        objectNumber: before.objectNumber,
        restore: pick(was, changed) as FormFieldPatch,
        left: pick(is, changed) as FormFieldPatch,
      };
    },
  );
  return withOrderChange(ctx, done, order);
}

/**
 * The property a patch member changes, as an update's undo puts it back. A
 * format is the field's format and keystroke scripts, so what a format write
 * changed is its `actions`: its undo puts those back by the rule of any
 * script write, so a script someone wrote since is never removed, and a
 * format no write can name (`other`) comes back as the scripts it was. A
 * group is the shorthand for an assignment, which goes back whole.
 */
function propertyWritten(member: string): string {
  if (member === 'format') return 'actions';
  if (member === 'groupId') return 'assignment';
  return member;
}

/**
 * `done` with what its write did to the calculation order, when it changed
 * it: the new order on its item, and the step that takes the change back
 * after the others.
 */
function withOrderChange(ctx: ChangeContext, done: Done, order: OrderChange | null): Done {
  if (!order || isSkippedItem(done.item)) return done;
  return {
    item: { ...done.item, ...orderResult(order) } as ChangeItem<PdfCoordinates>,
    reverse: [...done.reverse, orderStep(order)],
  };
}

/** The new calculation order a write's result carries, when the write changed it. */
function orderResult(order: OrderChange | null): { calculationOrder?: FormFieldRef[] } {
  return order ? { calculationOrder: order.after.map(fieldRefOf) } : {};
}

function orderStep({ before, after }: OrderChange): CalculationOrderStep {
  return { kind: 'calculations.restore', before, after };
}

function fieldRefOf(objectNumber: number): FormFieldRef {
  return { kind: 'objectNumber', objectNumber };
}

/**
 * Runs `write` on the field `before` reads, recording the dictionaries it
 * writes, and, from the field as `write` left it, the fallback its undo puts
 * back by value.
 */
function recordRevert(
  ctx: ChangeContext,
  before: ReadField,
  type: ChangeItemType,
  write: () => { field: FormField<PdfCoordinates> },
  fallbackOf?: (after: FormField<PdfCoordinates>) => RevertFallback,
): Done {
  const pending = captureBefore(ctx.runtime, ctx.session, objectsOf(before));
  const { field } = write();
  const objects = captureAfter(ctx.runtime, ctx.session, pending);
  const step = revertStep(type, objects, [before.objectNumber]);
  return {
    item: formItem(ctx, type, [field]),
    reverse: [fallbackOf ? { ...step, fallback: fallbackOf(field) } : step],
  };
}

/**
 * A delete of the field `before` reads, capturing it first. Its restore
 * takes `rights` too.
 */
function writeDelete(ctx: ChangeContext, before: ReadField, rights?: StepRights): Done {
  const capture = exportField(ctx.runtime, ctx.session.requireDocPtr(), before.objectNumber);
  const ref: FormFieldRef = { kind: 'objectNumber', objectNumber: before.objectNumber };
  const { deleted, removedWidgets, calculationOrder } = new FormMutator(
    ctx.runtime,
    ctx.session,
  ).deleteField(ref, ctx.signal);
  // Its undo brings the field back first, then into the calculation order.
  return withOrderChange(
    ctx,
    {
      item: {
        type: 'forms.delete',
        meta: formMutationMeta(ctx.session.writeStamp(), [deleted], removedWidgets),
      },
      reverse: [
        {
          kind: 'field.restore',
          objectNumber: before.objectNumber,
          name: before.field.name,
          pages: before.field.widgets.flatMap((widget) => (widget.page ? [widget.page] : [])),
          capture,
          ...(rights ? { rights } : {}),
        },
      ],
    },
    calculationOrder,
  );
}

/** The object numbers of the form's fields. */
export function fieldNumbersOf(ctx: ChangeContext): Set<number> {
  return new Set(allFields(ctx).map(({ objectNumber }) => objectNumber));
}

/**
 * Deletes each of the fields `objectNumbers` whose widgets are all on `pages`:
 * the fields pages an insert copied in brought, when those pages go again.
 * Returns the steps that bring them back, which run once the pages are back.
 */
export function deleteFieldsOn(
  ctx: ChangeContext,
  objectNumbers: readonly number[],
  pages: ReadonlySet<number>,
): ReverseStep[] {
  const reverse: ReverseStep[] = [];
  for (const objectNumber of objectNumbers) {
    const field = tryReadFieldByNumber(ctx, objectNumber);
    if (
      !field ||
      !field.field.widgets.every((widget) => widget.page && pages.has(widget.page.objectNumber))
    ) {
      continue;
    }
    reverse.push(...writeDelete(ctx, field).reverse);
  }
  return reverse;
}

function revertStep(
  reports: ChangeItemType,
  objects: readonly CapturedObject[],
  fields: readonly number[],
): ObjectsRevertStep {
  return { kind: 'objects.revert', reports, objects, subject: { fields } };
}

/** A revert's fallback the other way round: what its redo puts back. */
function swapFallback(fallback: RevertFallback | undefined): Pick<ObjectsRevertStep, 'fallback'> {
  switch (fallback?.kind) {
    case 'value':
      return {
        fallback: {
          kind: 'value',
          fields: fallback.fields.map(({ objectNumber, before, left }) => ({
            objectNumber,
            before: left,
            left: before,
          })),
        },
      };
    case 'properties':
      return { fallback: { ...fallback, restore: fallback.left, left: fallback.restore } };
    default:
      return {};
  }
}

// ---------------------------------------------------------------------------
// Reads and items
// ---------------------------------------------------------------------------

interface ReadField {
  readonly objectNumber: number;
  readonly field: FormField<PdfCoordinates>;
}

function readField(ctx: ChangeContext, ref: FormFieldRef): ReadField {
  const model = acquireFormModel(ctx.runtime, ctx.session);
  const resolved = resolveFieldRef(ctx.runtime, model, ref);
  const field = readFieldAt(
    ctx.runtime,
    model,
    resolved.fieldIndex,
    ctx.session.requireDocPtr(),
    fieldLocksOf(ctx.runtime, ctx.session),
  );
  return { objectNumber: resolved.fieldObjectNumber, field };
}

/** A widget's row as the form reads it now. */
function widgetRow(ctx: ChangeContext, ref: AnnotationRef): WidgetAnnotation<PdfCoordinates> {
  const row = readAnnotation(ctx, ref);
  if (row.subtype !== 'widget') throw new Error(`${annotationKey(ref)} reads as no widget`);
  return row;
}

/** The same, or null when the widget isn't on its page. */
function tryWidgetRow(
  ctx: ChangeContext,
  ref: AnnotationRef,
): WidgetAnnotation<PdfCoordinates> | null {
  try {
    const row = readAnnotation(ctx, ref);
    return row.subtype === 'widget' ? row : null;
  } catch (error) {
    if (EngineError.is(error)) return null;
    throw error;
  }
}

/** A widget as a form result names it. */
function widgetOf(ctx: ChangeContext, ref: AnnotationRef): FormWidget {
  return { ref, objectNumber: objectNumberOf(ctx, ref), page: ref.page };
}

function readFieldByNumber(ctx: ChangeContext, objectNumber: number): ReadField {
  return readField(ctx, { kind: 'objectNumber', objectNumber });
}

function tryReadField(ctx: ChangeContext, ref: FormFieldRef): ReadField | null {
  try {
    return readField(ctx, ref);
  } catch {
    return null;
  }
}

function tryReadFieldByNumber(ctx: ChangeContext, objectNumber: number): ReadField | null {
  return tryReadField(ctx, { kind: 'objectNumber', objectNumber });
}

/** Every field of the form. */
function allFields(ctx: ChangeContext): ReadField[] {
  const model = acquireFormModel(ctx.runtime, ctx.session);
  const count = ctx.runtime.fn.EPDFForm_CountFields(model);
  const fields: ReadField[] = [];
  for (let index = 0; index < count; index++) {
    const field = readFieldAt(
      ctx.runtime,
      model,
      index,
      ctx.session.requireDocPtr(),
      fieldLocksOf(ctx.runtime, ctx.session),
    );
    if (field.ref.kind === 'objectNumber')
      fields.push({ objectNumber: field.ref.objectNumber, field });
  }
  return fields;
}

/** The dictionaries a field write may change: the field and each widget, with their appearances. */
function objectsOf({ objectNumber, field }: ReadField) {
  return [
    { objectNumber, deep: WIDGET_KEYS },
    ...field.widgets.map((widget) => ({ objectNumber: widget.objectNumber, deep: WIDGET_KEYS })),
  ];
}

function numberOf(ref: FormFieldRef): number {
  return ref.kind === 'objectNumber' ? ref.objectNumber : 0;
}

/**
 * The properties a field has, in the shape `forms.update` takes them: its own
 * name segment (not the full name), a default that isn't there as null,
 * options as label and value. A field update's `expect` and its undo compare
 * these.
 */
function propertiesOf(field: FormField<PdfCoordinates>): FormFieldPatch {
  const base = {
    name: field.name.slice(field.name.lastIndexOf('.') + 1),
    readOnly: field.readOnly,
    required: field.required,
    noExport: field.noExport,
    alternateName: field.alternateName,
    mappingName: field.mappingName,
    // What an op may expect; an undo puts `assignment` back, which says the group too.
    groupId: field.groupId,
    assignment: field.assignment,
    purpose: field.purpose,
    placeholder: field.placeholder,
    actions: scriptsOf(field),
  };
  // A format a write can't make (`other`) is left out, as a script a write
  // can't make is: putting the properties back never removes it.
  const format = (value: FormFieldFormat | null) =>
    value === null || isWritableFormat(value) ? { format: value } : {};
  const hasDefault = field.defaultValueEntry.kind !== 'none';
  const options = (list: readonly { label: string; value: string }[]) =>
    list.map(({ label, value }) => ({ label, value }));
  switch (field.kind) {
    case 'text':
      return {
        ...base,
        defaultValue: hasDefault ? field.defaultValue : null,
        maxLength: field.maxLength,
        multiline: field.multiline,
        password: field.password,
        comb: field.comb,
        ...format(field.format),
      };
    case 'radio':
      return {
        ...base,
        radiosInUnison: field.radiosInUnison,
        noToggleToOff: field.noToggleToOff,
      };
    case 'combobox':
      return {
        ...base,
        edit: field.edit,
        defaultValue: hasDefault ? field.defaultValue : null,
        options: options(field.options),
        ...format(field.format),
      };
    case 'listbox':
      return {
        ...base,
        multiSelect: field.multiSelect,
        defaultValue: hasDefault ? field.defaultValue : null,
        options: options(field.options),
      };
    case 'pushbutton':
      return { ...base, takesImage: field.takesImage };
    default:
      return base;
  }
}

/**
 * A field's scripts as a patch writes them: `null` for an event without
 * one. An event whose actions a write can't make (not JavaScript all
 * through) is left out, so putting the patch back never removes it.
 */
function scriptsOf(field: FormField<PdfCoordinates>): FieldActionsPatch {
  const scripts: FieldActionsPatch = {};
  for (const event of ['keystroke', 'format', 'validate', 'calculate'] as FieldScriptEvent[]) {
    const tree = field.actions?.[event];
    if (!tree) {
      scripts[event] = null;
      continue;
    }
    const script = fieldScriptOf(tree);
    if (script) scripts[event] = script;
  }
  return scripts;
}

function pick(values: Record<string, unknown>, keys: readonly string[]): Record<string, unknown> {
  return Object.fromEntries(keys.map((key) => [key, values[key]]));
}

/** The value a field holds, in the shape a value write takes. */
function valueOf(field: FormField<PdfCoordinates>): FormFieldValue {
  return fieldValueOf(field) ?? { value: null };
}

function fieldResult(
  ctx: ChangeContext,
  field: FormField<PdfCoordinates>,
  redrawn: FormWidget[] = field.widgets as FormWidget[],
) {
  return rows(ctx, {
    field,
    meta: formMutationMeta(
      ctx.session.writeStamp(),
      [field.ref],
      field.widgets as FormWidget[],
      redrawn,
    ),
  });
}

/**
 * The widgets of `field` a write of `type` draws again: a value write
 * redraws a text or choice field's, and only switches a checkbox's or radio
 * group's state; showing or hiding draws nothing.
 */
function redrawnBy(type: ChangeItemType, field: FormField<PdfCoordinates>): FormWidget[] {
  const widgets = field.widgets as FormWidget[];
  if (type === 'forms.setDisplay') return [];
  if (type === 'forms.setValue' || type === 'forms.reset') {
    return redrawnByValue(field.kind, widgets);
  }
  return widgets;
}

/** `result` with the rows of the widgets it changed, read now. */
function rows<T extends { meta: FormMutationMeta }>(ctx: ChangeContext, result: T) {
  return withWidgetRows(ctx.runtime, ctx.session, result, ctx.fonts);
}

/** A reset's item: the fields it wrote, read back. */
function resetResult(
  ctx: ChangeContext,
  fields: readonly FormField<PdfCoordinates>[],
): Extract<ChangeItem<PdfCoordinates>, { type: 'forms.reset' }> {
  return {
    type: 'forms.reset',
    ...rows(ctx, {
      fields: [...fields],
      meta: formMutationMeta(
        ctx.session.writeStamp(),
        fields.map((field) => field.ref),
        fields.flatMap((field) => field.widgets as FormWidget[]),
        fields.flatMap((field) => redrawnBy('forms.reset', field)),
      ),
    }),
  };
}

/** The item a form write reports, with the fields read back. */
function formItem(
  ctx: ChangeContext,
  type: ChangeItemType,
  fields: readonly FormField<PdfCoordinates>[],
): ChangeItem<PdfCoordinates> {
  if (type === 'forms.reset') return resetResult(ctx, fields);
  const field = fields[0]!;
  return { type, ...fieldResult(ctx, field, redrawnBy(type, field)) } as ChangeItem<PdfCoordinates>;
}
