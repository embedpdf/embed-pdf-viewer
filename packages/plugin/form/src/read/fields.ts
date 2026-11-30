/**
 * Reads over the mirrored field tree: fields, values, the joins between a
 * field and its widgets' rows, the field of the selected widget, what counts
 * as filled in (`isEmpty`), and the required-field check.
 */
import { memo, memoByKey } from '@embedpdf/core';
import {
  pageRefsEqual,
  type FormField,
  type FormFieldValue,
  type FormKind,
  type WidgetAnnotation,
} from '@embedpdf/engine-core/runtime';

import type {
  FormCapability,
  FormFilter,
  FormPlainValue,
  FormValidation,
  WidgetAddress,
} from '../contract';
import {
  asksForValue,
  canonicalKey,
  fieldByKey,
  fieldByRef,
  fieldForWidget,
  fieldKeyOf,
  holdsMark,
  isImageField,
  widgetRowOf,
  type FieldIndex,
} from '../model';
import type { FormContext, FormServices } from '../services';

const NO_FIELDS: readonly FormField[] = Object.freeze([]);
const NO_SELECTED_FIELDS: readonly FormField[] = Object.freeze([]);

const NOTHING_SELECTED: readonly { readonly subtype: string; readonly ref: WidgetAddress }[] =
  Object.freeze([]);

/** A widget address as the annotation object number the field index is keyed by. */
export const widgetObjectOf = (widget: WidgetAddress): number =>
  'kind' in widget
    ? widget.kind === 'objectNumber'
      ? widget.objectNumber
      : 0
    : widget.objectNumber;

/** A field's value in the write vocabulary, or null for a valueless or unsupported entry. */
export function valueOf(field: FormField): FormFieldValue | null {
  const entry = field.valueEntry;
  if (entry.kind === 'none' || entry.kind === 'unsupported') return null;
  switch (field.kind) {
    case 'text':
      return { value: field.value };
    case 'checkbox':
      return { checked: field.checked };
    case 'radio':
      return { value: field.value === 'Off' ? null : field.value };
    case 'combobox':
      return { value: field.value === '' ? null : field.value };
    case 'listbox':
      return { selectedValues: [...field.selectedValues] };
    default:
      return null;
  }
}

/** A field's value as plain data: what `exportValues()` gives and `importValues()` takes. */
export function plainValueOf(field: FormField): FormPlainValue | undefined {
  const value = valueOf(field);
  if (!value) return undefined;
  if ('checked' in value) return value.checked;
  if ('selectedValues' in value) return value.selectedValues;
  return value.value;
}

/**
 * The write a plain value makes for a field of this kind, or null when the
 * kind can't take it (a list given `true`, a value for a push button).
 */
export function writeOfPlainValue(field: FormField, value: FormPlainValue): FormFieldValue | null {
  switch (field.kind) {
    case 'checkbox':
      if (typeof value === 'boolean') return { checked: value };
      return typeof value === 'string' || value === null ? { value } : null;
    case 'text':
    case 'radio':
    case 'combobox':
      return typeof value === 'string' || value === null ? { value } : null;
    case 'listbox':
      if (value === null) return { selectedValues: [] };
      if (typeof value === 'string') return { selectedValues: [value] };
      return Array.isArray(value) ? { selectedValues: [...value] } : null;
    default:
      return null;
  }
}

/**
 * Whether a field holds nothing a required check would accept: the one rule for what is filled
 * in. A signature field is filled in once it is signed, or once a mark is drawn in one of its
 * boxes (`marked`, the form's `holdsMark`): a mark drawn without signing is what a form that is
 * never signed asks for. An image field (`isImageField`) is empty while it holds no image; any
 * other push button holds no value at all, so it never is, whatever picture it shows.
 */
export function isEmpty(field: FormField, marked: boolean): boolean {
  switch (field.kind) {
    case 'text':
    case 'combobox':
      return field.value === '';
    case 'checkbox':
      return !field.checked;
    case 'radio':
      return field.value === 'Off' || field.value === '';
    case 'listbox':
      return field.selectedValues.length === 0;
    case 'signature':
      return field.valueEntry.kind === 'none' && !marked;
    case 'pushbutton':
      return isImageField(field) && !field.hasImage;
    default:
      return false;
  }
}

/** {@link isEmpty} for a field of the form, whose boxes say whether a mark is drawn in them. */
export const isEmptyIn = (index: FieldIndex, field: FormField): boolean =>
  isEmpty(field, holdsMark(index, field));

export function createFieldReads(
  ctx: FormContext,
  { fields, rights, siblings }: Pick<FormServices, 'fields' | 'rights' | 'siblings'>,
) {
  const all = (): readonly FormField[] => fields.view().snapshot?.fields ?? NO_FIELDS;

  const list = (filter?: FormFilter): readonly FormField[] => {
    if (!filter) return all();
    const page = filter.page === undefined ? undefined : ctx.getPage(filter.page)?.ref;
    // A page that isn't in the document has no fields.
    if (filter.page !== undefined && !page) return NO_FIELDS;
    return all().filter(
      (field) =>
        (!filter.kind || field.kind === filter.kind) &&
        (filter.name === undefined || field.name === filter.name) &&
        (!page || field.widgets.some((widget) => widget.page && pageRefsEqual(widget.page, page))),
    );
  };

  // One value object per field while its value stays the same, so a reader
  // that compares by reference re-renders only when this field's value
  // changes: a fill shows before the engine answers, and the answer brings the
  // same value in a new field.
  const valueByKey = memoByKey(
    (key: string) => {
      const field = fieldByKey(fields.view(), key);
      return [field ? JSON.stringify(valueOf(field)) : null];
    },
    (_key, value): FormFieldValue | null =>
      value === null ? null : (JSON.parse(value) as FormFieldValue | null),
    { maxEntries: 1024 },
  );

  // One array per field while its widgets' rows stay the same objects.
  const widgetsByKey = memoByKey(
    (key: string) => {
      const index = fields.view();
      const field = fieldByKey(index, key);
      return (field?.widgets ?? []).map((widget) => widgetRowOf(index, widget.objectNumber));
    },
    (_key, ...rows): readonly WidgetAnnotation[] =>
      Object.freeze(rows.filter((row): row is WidgetAnnotation => row !== null)),
    { maxEntries: 1024 },
  );

  const exportValues = memo(
    () => [fields.view()],
    (index): Readonly<Record<string, FormPlainValue>> => {
      const values: Record<string, FormPlainValue> = {};
      for (const field of index.snapshot?.fields ?? []) {
        const value = plainValueOf(field);
        if (value !== undefined) values[field.name] = value;
      }
      return values;
    },
  );

  /** Where a field first shows: its page's index, then top to bottom, then left to right. */
  const placeOf = (field: FormField): readonly [number, number, number] => {
    const index = fields.view();
    const row = field.widgets
      .map((widget) => widgetRowOf(index, widget.objectNumber))
      .find((candidate) => candidate !== null);
    const page = row ? (ctx.getPage(row.page)?.index ?? Infinity) : Infinity;
    return [page, row?.rect.y ?? 0, row?.rect.x ?? 0];
  };

  /** Fields in page order: by page, then top to bottom, then left to right. */
  const inPageOrder = (list: readonly FormField[]): FormField[] =>
    list
      .map((field) => ({ field, place: placeOf(field) }))
      .sort(
        (left, right) =>
          left.place[0] - right.place[0] ||
          left.place[1] - right.place[1] ||
          left.place[2] - right.place[2],
      )
      .map(({ field }) => field);

  // The page order is an input too: moving a page moves its fields in the list.
  // Only the user's own fields count: the ones the session may fill in, and the
  // signature fields it may sign. Another signer's empty field isn't theirs.
  // The day of signing never counts (`asksForValue`): nobody types it, so
  // nobody is asked for it, whoever it is for.
  const validationOf = (index: FieldIndex): FormValidation => {
    const required = inPageOrder(
      (index.snapshot?.fields ?? []).filter(
        (field) => asksForValue(field) && rights.mayFillOrSign(field),
      ),
    );
    const missing = required.filter((field) => isEmptyIn(index, field));
    return { valid: missing.length === 0, missing, required };
  };
  const validate = memo(() => [fields.view(), ctx.document(), rights.key()], validationOf);

  // The selection belongs to the annotation plugin: a widget is selected in
  // design mode, where widgets are boxes like any annotation. Several widgets
  // of one field (a radio group's buttons) are that field's selection too.
  const getSelectedField = memo(
    () => [fields.view(), siblings.annotation()?.selection.getSelected() ?? NOTHING_SELECTED],
    (index, selected): FormField | null => {
      let found: FormField | null = null;
      for (const annotation of selected) {
        if (!annotation.subtype.startsWith('widget')) return null;
        const field = fieldForWidget(index, widgetObjectOf(annotation.ref));
        if (!field || (found && fieldKeyOf(found) !== fieldKeyOf(field))) return null;
        found = field;
      }
      return found;
    },
  );

  /** Every field with a selected widget, in the selection's order, each once. */
  const listSelectedFields = memo(
    () => [fields.view(), siblings.annotation()?.selection.getSelected() ?? NOTHING_SELECTED],
    (index, selected): readonly FormField[] => {
      const found = new Map<string, FormField>();
      for (const annotation of selected) {
        if (!annotation.subtype.startsWith('widget')) continue;
        const field = fieldForWidget(index, widgetObjectOf(annotation.ref));
        if (field && !found.has(fieldKeyOf(field))) found.set(fieldKeyOf(field), field);
      }
      return found.size === 0 ? NO_SELECTED_FIELDS : Object.freeze([...found.values()]);
    },
  );

  return {
    /** Fields in page order, for the reads that list some (read/value-checks.ts). */
    inPageOrder,
    /** The required-field check of one form, for a check that answers of that form alone. */
    validationOf,
    api: {
      getSnapshot: () => fields.view().snapshot,
      getStatus: fields.getStatus,
      getFormKind: (): FormKind => fields.view().snapshot?.formKind ?? 'none',
      refresh: (options) => ctx.cancellable(options?.signal, fields.refresh()),
      get: (ref) => fieldByRef(fields.view(), ref),
      getFieldForWidget: (widget) => fieldForWidget(fields.view(), widgetObjectOf(widget)),
      getWidget: (widget) => widgetRowOf(fields.view(), widgetObjectOf(widget)),
      getWidgets: (ref) => widgetsByKey(canonicalKey(fields.view(), ref)),
      list,
      getValue: (ref) => valueByKey(canonicalKey(fields.view(), ref)),
      getSelectedField,
      listSelectedFields,
      validate,
      exportValues,
    } satisfies Partial<FormCapability>,
  };
}
