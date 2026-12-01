/**
 * What repeating a form field on more pages is: decided here, once. The
 * engine applies it and a viewer shows it before the engine answers, so
 * nothing here needs zod. The engine checks each new field against the
 * create schema before its first write (`planFormRepeat`, in
 * `@embedpdf/engine-core/validation`).
 *
 * What a page gets follows from what the field holds. A value is one
 * answer, so each page gets one more widget of the same field. A mark is
 * made on each page, so an image field becomes a new field on each. What is
 * repeated is the field as its first page shows it: every widget it has on
 * the page of its first widget. A place is measured as its page is shown, so
 * on a page turned another way a copy stands where the reader sees the
 * original, and reads the same way.
 */
import { copyNameOf, fieldNameTaken, type PlannedFieldCopy } from './formCopy';
import { fieldMatches } from './formExport';
import {
  fieldActionsOf,
  fieldDraftOf,
  fieldOfRows,
  widgetFlagsOf,
  widgetPlacementOf,
} from './formFieldCreates';
import type { FormImportDrop, WidgetFlags } from './formImport';
import type { WidgetAnnotation } from '../annotation/kinds/widget';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { WidgetPlacement } from '../forms/draft';
import type { FormField } from '../forms/field';
import type { FormSnapshot } from '../forms/snapshot';
import type { PageBox } from '../geometry/pageSpace';
import type { PdfRotation } from '../geometry/primitives';
import { annotationKey } from '../identity/annotationKey';
import type { AnnotationRef } from '../identity/AnnotationRef';
import { encodeFieldRefKey, type FormFieldRef } from '../identity/FormFieldRef';
import type { PageRef } from '../identity/PageRef';
import type { FormMutationMeta } from '../mutation/FormMutationResults';
import type { WriteOptions } from '../mutation/WriteOptions';
import type { Coordinates, PageCoordinates } from '../pageSpace/coordinates';

/** What a page gets: one more widget of the field, or a new field. */
export type FormRepeatAs = 'boxes' | 'fields';

/**
 * How to repeat. The `opId` names the change: its events share it as
 * `origin.tx.id`, and `doc.apply({ undoOf })` takes the copies away.
 */
export interface FormRepeatOptions extends WriteOptions {
  /** The pages the field goes on: every page of the document, or the ones named, each once. */
  readonly pages: 'all' | readonly PageRef[];
  /** What each page gets. Left out: by what the field holds ({@link formRepeatDefaultOf}). */
  readonly as?: FormRepeatAs;
  /**
   * The object numbers the copies take, from `doc.objectNumbers`. As boxes:
   * one for each new widget, page by page in the field's order, then one
   * more when the field's dictionary is its widget's too (the number that
   * widget moves to). As fields: for each page, the new field's own, then
   * one for each of its widgets. The next free ones when absent.
   */
  readonly objectNumbers?: readonly number[];
}

/** What a repeat answers. */
export interface FormRepeatResult<C extends Coordinates = PageCoordinates> {
  /** What each page got: what was asked for, else what the field holds. */
  as: FormRepeatAs;
  /** As boxes, the field as it is now; as fields, the new fields, page by page. Empty when no page got anything. */
  fields: FormField<C>[];
  /**
   * The rows of the new widgets, page by page. A field stored as one object
   * with its widget gets a widget object of its own as it takes a second
   * one: that widget's row, at its new ref, comes first.
   */
  widgets: WidgetAnnotation<C>[];
  /** What was left out, each thing once. */
  dropped: FormImportDrop[];
  /** The form's whole calculation order, when the repeat changed it. */
  calculationOrder?: FormFieldRef[];
  meta: FormMutationMeta;
}

/** A page as a place is measured on it: its size as stored, and how it is shown turned. */
export interface FormRepeatPage {
  readonly ref: PageRef;
  readonly size: { readonly width: number; readonly height: number };
  /** Degrees clockwise the page is shown turned. */
  readonly rotation: number;
}

/** One widget a repeat as boxes adds to the field. */
export interface PlannedRepeatWidget {
  /** The widget it repeats. */
  readonly source: AnnotationRef;
  /** Where it goes and how it looks, as `addWidget` takes it. */
  readonly placement: WidgetPlacement;
  /** Its flags, as its source has them. */
  readonly flags: WidgetFlags;
}

export interface FormRepeatPlan {
  readonly as: FormRepeatAs;
  /** The field repeated, as the form has it. */
  readonly field: FormField;
  /** The pages that get something, in the order given. */
  readonly pages: readonly PageRef[];
  /** As boxes: the new widgets, page by page, in the field's order. */
  readonly widgets: readonly PlannedRepeatWidget[];
  /** As boxes: a radio group is told to switch its buttons of one value together. */
  readonly unison: boolean;
  /** As boxes: the field's dictionary is its widget's too, and the first new widget splits them. */
  readonly splits: boolean;
  /** As fields: the new fields, page by page. */
  readonly creates: readonly PlannedFieldCopy[];
  /** As fields: the calculation order among the creates, by their place in `creates`. */
  readonly calculationOrder: readonly number[];
  /** What is left out, each thing once. */
  readonly dropped: readonly FormImportDrop[];
  /** How many object numbers the repeat takes ({@link FormRepeatOptions.objectNumbers}). */
  readonly needs: number;
}

type Rows = Pick<FormSnapshot, 'widgets'>;

/** The field as its first page shows it: its widgets on the page of its first one, in its order. */
function templateOf(form: Rows, field: FormField): WidgetAnnotation[] {
  const wanted = new Set(
    field.widgets.flatMap((widget) => (widget.ref ? annotationKey(widget.ref) : [])),
  );
  const rowByKey = new Map<string, WidgetAnnotation>();
  for (const row of form.widgets) {
    const key = annotationKey(row.ref);
    if (wanted.has(key)) rowByKey.set(key, row);
  }
  const rows = field.widgets.flatMap((widget) => {
    const row = widget.ref ? rowByKey.get(annotationKey(widget.ref)) : undefined;
    return row ? [row] : [];
  });
  const first = rows[0];
  return first ? rows.filter((row) => row.page.objectNumber === first.page.objectNumber) : [];
}

/**
 * Whether a checkbox's or radio group's values are named by a list in the
 * field (`/Opt`): a widget's value is then the list's entry for its place
 * among the field's widgets, not its on-state. A new widget has no entry,
 * and the engine writes none, so the field takes no new widget.
 */
export const valuesNamedByList = <C extends Coordinates>(field: FormField<C>): boolean =>
  (field.kind === 'checkbox' || field.kind === 'radio') &&
  field.widgets.some((widget) => widget.exportValue !== widget.onState);

/**
 * Why a field can't be repeated `as` (by default what it holds), or `null`
 * when it can.
 */
export function formRepeatRefusalOf(
  form: Rows,
  field: FormField,
  as: FormRepeatAs = formRepeatDefaultOf(field),
): string | null {
  if (field.kind === 'signature') {
    return 'a signature field shows in one place: a signer signs once';
  }
  if (field.kind === 'unknown') return 'a field of a kind the engine does not model';
  if (as === 'boxes' && valuesNamedByList(field)) {
    return "the field's values are named by a list in the field (/Opt), which a new widget can't join: repeat it as fields";
  }
  return templateOf(form, field).length > 0 ? null : 'the field shows on no page';
}

/**
 * What a page gets when a repeat isn't told: a field per page for an image
 * field, whose mark is made on each page, and one more widget of the field
 * for every other kind, whose value is one answer.
 */
export const formRepeatDefaultOf = (field: FormField): FormRepeatAs =>
  field.kind === 'pushbutton' && field.takesImage ? 'fields' : 'boxes';

const quarterTurn = (degrees: number): PdfRotation =>
  (((degrees % 360) + 360) % 360) as PdfRotation;

/** A rect on `page` as stored, to where it shows once the page is turned as it is shown. */
function shownOn(page: FormRepeatPage, rect: PageBox): PageBox {
  const { x, y, width, height } = rect;
  const { width: pageWidth, height: pageHeight } = page.size;
  switch (quarterTurn(page.rotation)) {
    case 90:
      return { x: pageHeight - y - height, y: x, width: height, height: width };
    case 180:
      return { x: pageWidth - x - width, y: pageHeight - y - height, width, height };
    case 270:
      return { x: y, y: pageWidth - x - width, width: height, height: width };
    default:
      return { x, y, width, height };
  }
}

/** A rect as `page` shows it, to where it is on the page as stored. */
function storedOn(page: FormRepeatPage, rect: PageBox): PageBox {
  const { x, y, width, height } = rect;
  const { width: pageWidth, height: pageHeight } = page.size;
  switch (quarterTurn(page.rotation)) {
    case 90:
      return { x: y, y: pageHeight - x - width, width: height, height: width };
    case 180:
      return { x: pageWidth - x - width, y: pageHeight - y - height, width, height };
    case 270:
      return { x: pageWidth - y - height, y: x, width: height, height: width };
    default:
      return { x, y, width, height };
  }
}

/**
 * Where a widget that stands at `rect`, turned `rotation`, on `from` stands
 * on `to`: the same place from the top-left corner of the page as it is
 * shown, read the same way. Two pages of one size shown the same way give the
 * same rect and turn, exactly. A place past the edge of a smaller page is
 * moved in to stand on it, and cut to the page where it is larger than it.
 */
export function formRepeatPlaceOf(
  place: { readonly rect: PageBox; readonly rotation: number },
  from: FormRepeatPage,
  to: FormRepeatPage,
): { rect: PageBox; rotation: PdfRotation } {
  const sameFrame =
    quarterTurn(from.rotation) === quarterTurn(to.rotation) &&
    from.size.width === to.size.width &&
    from.size.height === to.size.height;
  const rect = sameFrame ? place.rect : storedOn(to, shownOn(from, place.rect));
  const width = Math.min(rect.width, to.size.width);
  const height = Math.min(rect.height, to.size.height);
  return {
    rect: {
      // Moved the least it takes to stand on the page.
      x: Math.min(Math.max(rect.x, 0), Math.max(to.size.width - width, 0)),
      y: Math.min(Math.max(rect.y, 0), Math.max(to.size.height - height, 0)),
      width,
      height,
    },
    rotation: quarterTurn(place.rotation + from.rotation - to.rotation),
  };
}

/** Whether the field's dictionary is its only widget's too, which adding a widget splits. */
const isMerged = (field: FormField): boolean =>
  field.ref.kind === 'objectNumber' &&
  field.widgets.some(
    (widget) => widget.objectNumber === (field.ref as { objectNumber: number }).objectNumber,
  );

/** How much a repeat may make: as many pages as a bundle has, and as many new widgets and fields as it has items. */
export interface FormRepeatLimits {
  readonly pages: number;
  readonly items: number;
}

/** `PayloadTooLarge` when `value` is past the limit named `limit`, as a bundle past it is refused. */
function assertWithin(
  limits: FormRepeatLimits | undefined,
  limit: keyof FormRepeatLimits,
  value: number,
): void {
  const max = limits?.[limit];
  if (max === undefined || value <= max) return;
  throw new EngineError(
    EngineErrorCode.PayloadTooLarge,
    `repeat: past the ${limit} limit: ${value} > ${max}`,
    { details: { limit, max, value } },
  );
}

/** What a repeat would reach, before anything of it is planned. */
export interface FormRepeatScope {
  readonly as: FormRepeatAs;
  /** The field repeated, as the form has it. */
  readonly field: FormField;
  /** What is repeated: the field's widgets on the page of its first one, in its order. */
  readonly template: readonly WidgetAnnotation[];
  /** The page the field is repeated from. */
  readonly from: FormRepeatPage;
  /** The pages that get something, each once, in the order given. */
  readonly targets: readonly FormRepeatPage[];
  /** How many new widgets and fields the repeat makes. */
  readonly count: number;
}

/**
 * What repeating `field` on `pages` would reach, and nothing more: the
 * refusals and the limits of {@link planFormRepeats}, and the pages that get
 * something, counted without building any of it. A viewer asks it before it
 * sends a repeat; the engine plans from it.
 */
export function formRepeatScopeOf(input: {
  readonly form: Pick<FormSnapshot, 'fields' | 'widgets'>;
  readonly field: FormFieldRef;
  readonly pages: readonly FormRepeatPage[];
  readonly pageOf: (page: PageRef) => FormRepeatPage | null;
  readonly as?: FormRepeatAs;
  readonly limits?: FormRepeatLimits;
}): FormRepeatScope {
  const { form, limits } = input;
  const field = form.fields.find((candidate) => fieldMatches(candidate, input.field));
  if (!field) {
    throw new EngineError(
      EngineErrorCode.NotFound,
      `repeat: no form field ${encodeFieldRefKey(input.field)}`,
    );
  }
  const as = input.as ?? formRepeatDefaultOf(field);
  const refusal = formRepeatRefusalOf(form, field, as);
  if (refusal) {
    throw new EngineError(EngineErrorCode.InvalidArg, `repeat: ${refusal}`, {
      details: { field: 'field' },
    });
  }
  const template = templateOf(form, field);
  const home = template[0]!.page;
  const from = input.pageOf(home);
  if (!from) {
    throw new EngineError(EngineErrorCode.NotFound, `repeat: no page ${home.objectNumber}`);
  }

  // As boxes a page the field shows on has it already; as fields only its own page does.
  const shown = new Set(
    as === 'boxes'
      ? field.widgets.flatMap((widget) => widget.page?.objectNumber ?? [])
      : [home.objectNumber],
  );
  const targets: FormRepeatPage[] = [];
  for (const page of input.pages) {
    if (shown.has(page.ref.objectNumber)) continue;
    shown.add(page.ref.objectNumber);
    targets.push(page);
  }
  const count = targets.length * (as === 'boxes' ? template.length : 1 + template.length);
  assertWithin(limits, 'pages', targets.length);
  assertWithin(limits, 'items', count);
  return { as, field, template, from, targets, count };
}

/**
 * What repeating `field`, a field of `form` (in page space), on `pages`
 * makes: each page once, in the order given. `pageOf` gives a page by its
 * ref, for the page the field is repeated from. With `limits`, a repeat that
 * would reach more pages or make more widgets and fields than they allow is
 * refused with `PayloadTooLarge` before anything is planned
 * ({@link formRepeatScopeOf}).
 *
 * - **As boxes**, a page the field already shows on is left as it is, so
 *   repeating again reaches only the pages that are new. Each new widget has
 *   the look, the flags, the actions and, for a checkbox or a radio button,
 *   the value of the one it repeats. A radio group's buttons on other pages
 *   go on and off with the ones they repeat, which the group is told to do
 *   (`radiosInUnison`).
 * - **As fields**, each page but the field's own gets a new field with those
 *   widgets, as a copy makes one: the field's settings and scripts under the
 *   next free name, and no value.
 *
 * Each script, submit or link is left out when `mayScript` is false, and so
 * is each action a write can't make; `dropped` lists each once. `NotFound`
 * for a field the form doesn't have, or a page `pageOf` doesn't; `InvalidArg`
 * for a field that can't be repeated ({@link formRepeatRefusalOf}).
 */
export function planFormRepeats(input: {
  readonly form: Pick<FormSnapshot, 'fields' | 'widgets' | 'calculationOrder'>;
  readonly field: FormFieldRef;
  readonly pages: readonly FormRepeatPage[];
  readonly pageOf: (page: PageRef) => FormRepeatPage | null;
  readonly as?: FormRepeatAs;
  readonly mayScript: boolean;
  readonly limits?: FormRepeatLimits;
}): FormRepeatPlan {
  const { form, mayScript } = input;
  const { as, field, template, from, targets } = formRepeatScopeOf(input);
  const base = { as, field, pages: targets.map((page) => page.ref) };
  const nothing = { widgets: [], unison: false, splits: false, creates: [], calculationOrder: [] };
  if (targets.length === 0) return { ...base, ...nothing, dropped: [], needs: 0 };

  const dropped: FormImportDrop[] = [];
  // Each widget's look, read once: every page gets the same.
  const source = as === 'fields' ? fieldOfRows(field, template) : field;
  const looks = template.map((row) => {
    const {
      rect: _rect,
      box: _box,
      rotation: _rotation,
      ...look
    } = widgetPlacementOf(source, row, (same) => same, mayScript, dropped);
    return { row, look, place: { rect: row.rect, rotation: row.rotation ?? 0 } };
  });
  const placementsOn = (page: FormRepeatPage): WidgetPlacement[] =>
    looks.map(({ look, place }) => {
      const { rect, rotation } = formRepeatPlaceOf(place, from, page);
      return { ...look, page: page.ref, rect, ...(rotation ? { rotation } : {}) };
    });

  if (as === 'boxes') {
    const widgets = targets.flatMap((page) =>
      placementsOn(page).map((placement, at) => ({
        source: looks[at]!.row.ref,
        placement,
        flags: widgetFlagsOf(looks[at]!.row),
      })),
    );
    const splits = isMerged(field);
    return {
      ...base,
      ...nothing,
      widgets,
      unison: field.kind === 'radio' && !field.radiosInUnison,
      splits,
      dropped,
      needs: widgets.length + (splits ? 1 : 0),
    };
  }

  const names = new Set(form.fields.map((candidate) => candidate.name));
  const actions = fieldActionsOf(source, mayScript, dropped);
  const flags = looks.map(({ row }) => widgetFlagsOf(row));
  const copied = looks.map(({ row }) => row.ref);
  // Each name is the next free one after the last, which is the next free one after the field's.
  let name = source.name;
  const creates = targets.map((page): PlannedFieldCopy => {
    name = copyNameOf(name, (candidate) => fieldNameTaken(names, candidate));
    names.add(name);
    return {
      source: 0,
      draft: fieldDraftOf(source, name, actions, placementsOn(page), 'repeat: the field'),
      widgets: copied,
      flags,
    };
  });
  const calculates = form.calculationOrder.some((ref) => ref !== null && fieldMatches(field, ref));
  return {
    ...base,
    ...nothing,
    creates,
    calculationOrder: calculates
      ? creates.flatMap((create, at) => (create.draft.actions?.calculate ? [at] : []))
      : [],
    dropped,
    needs: creates.length * (1 + template.length),
  };
}
