/**
 * The form plugin's data, all pure:
 *
 * - `FieldIndex` is the form as the engine confirmed it: the field tree and
 *   every widget row, indexed by field key and by widget. It is the value of
 *   the plugin's `fields` mirror and changes only through `foldFormEvent` and
 *   loads; `predictFormOp` (sync/predict.ts) shows this session's changes on
 *   top of it.
 * - `PageWidgets` is one page's widgets, where each is and how it looks,
 *   derived from the index's widget rows (`pageWidgetsOf`).
 *
 * The text being typed in a field is not here: it waits in `write/typing.ts`
 * until it is committed.
 */
import { reload, type MirrorReload } from '@embedpdf/core';
import {
  annotationKey,
  assignmentsEqual,
  reorderPart,
  takesImageOf,
  type AnnotationRef,
  type DocumentEvent,
  type FieldAssignment,
  type FormField,
  type FormFieldRef,
  type FormSnapshot,
  type FormWidget,
  type PageRef,
  type WidgetAnnotation,
} from '@embedpdf/engine-core/runtime';

/** A page-space box (top-left origin, y-down, PDF points). */
export interface Box {
  readonly x: number;
  readonly y: number;
  readonly width: number;
  readonly height: number;
}

/** Stable client key for a field: its object number when durable, else its fully qualified name. */
export type FieldKey = string;

export const fieldKeyOfRef = (ref: FormFieldRef): FieldKey =>
  ref.kind === 'objectNumber' ? `obj:${ref.objectNumber}` : `fqn:${ref.name}`;

/** A field's ref is its object number, or its name when it has none. */
export const fieldKeyOf = (field: { ref: FormFieldRef }): FieldKey => fieldKeyOfRef(field.ref);

// ── the field index (the `fields` mirror) ────────────────────────────────────

export interface FieldIndex {
  readonly snapshot: FormSnapshot | null;
  /** Field key → index into `snapshot.fields`. */
  readonly byKey: Readonly<Record<FieldKey, number>>;
  /** Full name → index into `snapshot.fields`, for a ref made with `toFieldRef(name)`. */
  readonly byName: Readonly<Record<string, number>>;
  /** Widget annotation object number → index into `snapshot.fields`. */
  readonly byWidget: Readonly<Record<number, number>>;
  /** Widget annotation object number → index into `snapshot.widgets`, its row. */
  readonly rowByWidget: Readonly<Record<number, number>>;
  /**
   * Widget annotation object number → the version of its picture. It moves
   * when the engine draws the widget again, and only then: its pictures are
   * fetched again exactly when it moves. A widget that went keeps its entry,
   * so one made again with its number never takes an older picture.
   */
  readonly pictureVersions: Readonly<Record<number, number>>;
}

export const emptyFieldIndex = (): FieldIndex => ({
  snapshot: null,
  byKey: {},
  byName: {},
  byWidget: {},
  rowByWidget: {},
  pictureVersions: {},
});

export function indexFields(
  snapshot: FormSnapshot,
  pictureVersions: FieldIndex['pictureVersions'] = {},
): FieldIndex {
  const byKey: Record<FieldKey, number> = {};
  const byName: Record<string, number> = {};
  const byWidget: Record<number, number> = {};
  const rowByWidget: Record<number, number> = {};
  snapshot.fields.forEach((field, position) => {
    byKey[fieldKeyOf(field)] = position;
    byName[field.name] ??= position;
    for (const widget of field.widgets) {
      if (widget.objectNumber > 0) byWidget[widget.objectNumber] = position;
    }
  });
  snapshot.widgets.forEach((row, position) => {
    if (row.ref.kind === 'objectNumber') rowByWidget[row.ref.objectNumber] = position;
  });
  return { snapshot, byKey, byName, byWidget, rowByWidget, pictureVersions };
}

/** The index of `snapshot`, keeping `index`'s picture versions. */
const reindex = (index: FieldIndex, snapshot: FormSnapshot): FieldIndex =>
  indexFields(snapshot, index.pictureVersions);

/**
 * A fresh read of the whole form: every widget's picture version moves past
 * the one it had, so a reload re-fetches every picture (the pictures may
 * have changed while the event stream wasn't trusted). A new widget starts at 0.
 */
export function indexLoadedFields(previous: FieldIndex, snapshot: FormSnapshot): FieldIndex {
  const pictureVersions: Record<number, number> = {};
  for (const [number, version] of Object.entries(previous.pictureVersions)) {
    pictureVersions[Number(number)] = version + 1;
  }
  for (const row of snapshot.widgets) {
    const number = widgetNumber(row);
    if (number > 0) pictureVersions[number] ??= 0;
  }
  return indexFields(snapshot, pictureVersions);
}

/** The picture version of a widget; 0 for one the index has never seen. */
export const pictureVersionOf = (index: FieldIndex, annotObjectNumber: number): number =>
  index.pictureVersions[annotObjectNumber] ?? 0;

/** Replace a field by key, or append it when it is new. */
export function upsertFields(index: FieldIndex, fields: readonly FormField[]): FieldIndex {
  if (!index.snapshot || fields.length === 0) return index;
  const next = index.snapshot.fields.slice();
  for (const field of fields) {
    const position = index.byKey[fieldKeyOf(field)];
    if (position === undefined) next.push(field);
    else next[position] = field;
  }
  return reindex(index, { ...index.snapshot, fields: next });
}

const widgetNumber = (widget: WidgetAnnotation): number =>
  widget.ref.kind === 'objectNumber' ? widget.ref.objectNumber : 0;

/** Replace widget rows by object number, or append the ones that are new. */
export function upsertWidgets(index: FieldIndex, rows: readonly WidgetAnnotation[]): FieldIndex {
  if (!index.snapshot || rows.length === 0) return index;
  const incoming = new Map(rows.map((row) => [widgetNumber(row), row]));
  const next = index.snapshot.widgets.map((row) => {
    const replaced = incoming.get(widgetNumber(row));
    if (replaced) incoming.delete(widgetNumber(row));
    return replaced ?? row;
  });
  return reindex(index, { ...index.snapshot, widgets: [...next, ...incoming.values()] });
}

/** The page's widget rows in `order` (bottom to top), in their slots: other pages' keep theirs. */
export function reorderWidgetRows(
  index: FieldIndex,
  page: PageRef,
  order: readonly AnnotationRef[],
): FieldIndex {
  if (!index.snapshot) return index;
  const widgets = reorderPart(
    index.snapshot.widgets,
    (row) => row.page.objectNumber === page.objectNumber,
    order.map(annotationKey),
    (row) => annotationKey(row.ref),
  );
  return reindex(index, { ...index.snapshot, widgets });
}

/** Drop the rows of widgets that went (with their field, or with their page). */
export function removeWidgets(index: FieldIndex, gone: readonly FormWidget[]): FieldIndex {
  if (!index.snapshot || gone.length === 0) return index;
  const numbers = new Set(gone.map((widget) => widget.objectNumber));
  const widgets = index.snapshot.widgets.filter((row) => !numbers.has(widgetNumber(row)));
  if (widgets.length === index.snapshot.widgets.length) return index;
  return reindex(index, { ...index.snapshot, widgets });
}

export function removeField(index: FieldIndex, ref: FormFieldRef): FieldIndex {
  if (!index.snapshot) return index;
  const fields = index.snapshot.fields.filter((field) =>
    ref.kind === 'objectNumber'
      ? !(field.ref.kind === 'objectNumber' && field.ref.objectNumber === ref.objectNumber)
      : field.name !== ref.name,
  );
  if (fields.length === index.snapshot.fields.length) return index;
  return reindex(index, { ...index.snapshot, fields });
}

/**
 * Apply one confirmed document event to the field index. Every form event
 * carries the fields and the widget rows it touched as the engine read them
 * back, so the index never needs a re-read except for a repair, whose result
 * reports only counts, and for writes that remove widgets with their pages.
 * The widgets the engine drew again take a new picture version.
 */
export function foldFormEvent(index: FieldIndex, event: DocumentEvent): FieldIndex | MirrorReload {
  return foldFormFacts(withRedrawnPictures(index, redrawnWidgetsOf(event)), event);
}

/** A widget an event says it drew: its page, and its number when the event names it. */
type PlacedWidget = { readonly page: PageRef | null; readonly objectNumber?: number };

/**
 * The widgets a confirmed fact drew again: the ones the engine says it
 * redrew (`meta.redrawnWidgets`: a checkbox that only switched its state isn't
 * one), else the ones it changed; the signed widget of a signing.
 */
function redrawnWidgetsOf(event: DocumentEvent): readonly PlacedWidget[] {
  if (event.type === 'signatures.completed') {
    return event.signature.widget ? [event.signature.widget] : [];
  }
  if (!event.type.startsWith('forms.') || !('meta' in event)) return [];
  const meta = event.meta as {
    readonly changedWidgets?: readonly PlacedWidget[];
    readonly redrawnWidgets?: readonly PlacedWidget[];
  };
  return meta.redrawnWidgets ?? meta.changedWidgets ?? [];
}

/** Each widget drawn again takes a new picture version; one named by its page only, all of that page's. */
function withRedrawnPictures(index: FieldIndex, redrawn: readonly PlacedWidget[]): FieldIndex {
  if (redrawn.length === 0) return index;
  const numbers = new Set<number>();
  for (const widget of redrawn) {
    if (widget.objectNumber) numbers.add(widget.objectNumber);
    else if (widget.page) {
      for (const row of index.snapshot?.widgets ?? []) {
        if (row.page.objectNumber === widget.page.objectNumber) numbers.add(widgetNumber(row));
      }
    }
  }
  if (numbers.size === 0) return index;
  const pictureVersions = { ...index.pictureVersions };
  for (const number of numbers) pictureVersions[number] = (pictureVersions[number] ?? 0) + 1;
  return { ...index, pictureVersions };
}

/**
 * A merged field split as it took a second widget: its widget half moved to a new number (one
 * of the event's widgets), and the row at the field's own number is gone with it.
 */
function withoutSplitRow(index: FieldIndex, field: FormField): FieldIndex {
  if (field.ref.kind !== 'objectNumber') return index;
  const own = field.ref.objectNumber;
  if (field.widgets.some((widget) => widget.objectNumber === own)) return index;
  const row = widgetRowOf(index, own);
  return row ? removeWidgets(index, [{ ref: row.ref, objectNumber: own, page: row.page }]) : index;
}

/**
 * The index without the rows of the widgets an event changed that no page shows any more.
 * The event's rows are every changed widget a page still shows, so one without a row is gone:
 * a widget taken out of its field stays on its page and has its row, and one whose adding was
 * undone, alone or with a repeat's others, has none.
 */
function withoutGoneWidgets(
  index: FieldIndex,
  event: {
    readonly widgets: readonly WidgetAnnotation[];
    readonly meta: { readonly changedWidgets: readonly FormWidget[] };
  },
): FieldIndex {
  const shown = new Set(event.widgets.map(widgetNumber));
  return removeWidgets(
    index,
    event.meta.changedWidgets.filter((widget) => !shown.has(widget.objectNumber)),
  );
}

function foldFormFacts(index: FieldIndex, event: DocumentEvent): FieldIndex | MirrorReload {
  switch (event.type) {
    case 'forms.widgetAdded':
      return withoutSplitRow(
        upsertWidgets(upsertFields(index, [event.field]), event.widgets),
        event.field,
      );
    case 'forms.widgetRemoved':
      return upsertWidgets(
        withoutGoneWidgets(upsertFields(index, [event.field]), event),
        event.widgets,
      );
    case 'forms.valueSet':
    case 'forms.restored':
      return upsertWidgets(upsertFields(index, [event.field]), event.widgets);
    case 'forms.updated':
      return withCalculationOrder(
        upsertWidgets(upsertFields(index, [event.field]), event.widgets),
        event.calculationOrder,
      );
    case 'forms.created': {
      // The first field of a document without a form creates its /AcroForm.
      const created = upsertWidgets(upsertFields(index, [event.field]), event.widgets);
      return withCalculationOrder(
        created.snapshot?.formKind === 'none'
          ? reindex(created, { ...created.snapshot, formKind: 'acroform' })
          : created,
        event.calculationOrder,
      );
    }
    case 'forms.calculationsReordered':
      return withCalculationOrder(index, event.calculationOrder);
    case 'forms.widgetDeleted': {
      const gone = removeWidgets(index, event.meta.changedWidgets);
      return event.field ? upsertFields(gone, [event.field]) : gone;
    }
    case 'forms.widgetRestored':
      return upsertWidgets(event.field ? upsertFields(index, [event.field]) : index, event.widgets);
    case 'forms.widgetUpdated':
      // The event carries the box alone, and a box's press is part of what its button is.
      return withTakesImageRead(
        upsertWidgets(index, [event.widget]),
        fieldForWidget(index, widgetNumber(event.widget)),
      );
    case 'forms.widgetsReordered':
      return reorderWidgetRows(index, event.page, event.order);
    case 'forms.deleted':
      return event.deleted
        ? withCalculationOrder(
            removeWidgets(removeField(index, event.deleted), event.meta.changedWidgets),
            event.calculationOrder,
          )
        : reload();
    // A repair reports only counts; the others add or remove pages, or paint their
    // widgets into the content.
    case 'forms.repaired':
    case 'pages.deleted':
    case 'pages.inserted':
    case 'pages.restored':
    case 'pages.flattened':
    case 'annotations.flattened':
    case 'redaction.applied':
      return reload();
    default:
      return index;
  }
}

/** Whether any field has a keystroke, validate, calculate or format script. */
export function formHasScripts(index: FieldIndex): boolean {
  return (index.snapshot?.fields ?? []).some(
    ({ actions }) =>
      !!(actions?.keystroke || actions?.validate || actions?.calculate || actions?.format),
  );
}

/** The index with the calculation order a write answered, when the write changed it. */
export function withCalculationOrder(
  index: FieldIndex,
  order: readonly (FormFieldRef | null)[] | undefined,
): FieldIndex {
  if (!order || !index.snapshot) return index;
  return reindex(index, { ...index.snapshot, calculationOrder: [...order] });
}

export const fieldByKey = (index: FieldIndex, key: FieldKey): FormField | null => {
  const position = index.byKey[key];
  return position === undefined ? null : (index.snapshot?.fields[position] ?? null);
};

/** The field a ref names: by object number, or by full name for `toFieldRef(name)`. */
export function fieldByRef(index: FieldIndex, ref: FormFieldRef): FormField | null {
  const position = ref.kind === 'fqn' ? index.byName[ref.name] : index.byKey[fieldKeyOfRef(ref)];
  return position === undefined ? null : (index.snapshot?.fields[position] ?? null);
}

/** The key a field is known by, whichever ref names it: a name ref resolves to its field's key. */
export const canonicalKey = (index: FieldIndex, ref: FormFieldRef): FieldKey => {
  const field = fieldByRef(index, ref);
  return field ? fieldKeyOf(field) : fieldKeyOfRef(ref);
};

export const fieldForWidget = (index: FieldIndex, annotObjectNumber: number): FormField | null => {
  const position = index.byWidget[annotObjectNumber];
  return position === undefined ? null : (index.snapshot?.fields[position] ?? null);
};

/** The fields whose value entry differs between two indexes (new fields included). */
export function fieldsWithChangedValues(previous: FieldIndex, next: FieldIndex): FormField[] {
  return (next.snapshot?.fields ?? []).filter((field) => {
    const before = fieldByKey(previous, fieldKeyOf(field));
    return !before || JSON.stringify(valueEntryOf(before)) !== JSON.stringify(valueEntryOf(field));
  });
}

const valueEntryOf = (field: FormField): unknown =>
  'valueEntry' in field ? field.valueEntry : null;

// ── widgets (each page's, from the index's widget rows) ──────────────────────

/**
 * How a widget looks in the PDF, as its own appearance settings say: `null`
 * where it has none of its own. A viewer that draws controls over the field
 * uses these, and its own settings where the field has nothing.
 */
export interface FormWidgetLook {
  /** The border color (`/MK /BC`), or `null` for a widget without a border. */
  readonly border: string | null;
  /** The border width in points. */
  readonly borderWidth: number;
  readonly borderStyle: 'solid' | 'dashed' | 'beveled' | 'inset' | 'underline';
  /** The background color (`/MK /BG`), or `null` for a see-through widget. */
  readonly background: string | null;
  /** The text color (`/DA`), or `null` when the field names none. */
  readonly color: string | null;
  /**
   * The font the field names (a standard font such as `'helvetica'`, or another the document or
   * the engine has), or `null` when it names none. How a browser draws it: `getWidgetFontCss`.
   */
  readonly fontFamily: string | null;
  /** The font size in points; `0` or `null` sizes the text to the box. */
  readonly fontSize: number | null;
  readonly textAlign: 'left' | 'center' | 'right';
}

/**
 * Where a widget is on its page, as the engine reads it: the frame its
 * contents are laid out in, its quarter turn, and the rect it stands in. An
 * unturned widget's frame is its rect.
 */
export interface WidgetPlace {
  /** The frame the widget's contents are laid out in, before its turn. */
  readonly box: Box;
  /** Its turn, degrees clockwise about the middle of `box`: a quarter turn (`/MK /R`), `0` upright. */
  readonly rotation: 0 | 90 | 180 | 270;
  /** Where it stands on its page: `box` turned (its sides swapped at 90 and 270). */
  readonly rect: Box;
}

/** A widget row's place: its frame (its rect, for a row without one), its turn and its rect. */
export const placeOf = (row: WidgetAnnotation): WidgetPlace => ({
  box: row.box ?? row.rect,
  rotation: row.box ? (row.rotation ?? 0) : 0,
  rect: row.rect,
});

/** One widget on its page: its address, where it is, its look, and whether it holds a mark. */
export interface PageWidget extends WidgetPlace {
  readonly ref: AnnotationRef;
  readonly look: FormWidgetLook;
  /** A mark is drawn in the box: a signature field's, drawn without signing. */
  readonly hasMark: boolean;
}

/** One page's widgets: widget annotation object number → where it is and how it looks. */
export type PageWidgets = Readonly<Record<number, PageWidget>>;

/**
 * Whether a widget's box has an area. One of no size is how a PDF keeps a field that shows
 * nowhere: the field of a document timestamp, an invisible signature.
 */
export const hasArea = (row: WidgetAnnotation): boolean =>
  row.rect.width > 0 && row.rect.height > 0;

/**
 * Whether a widget shows on screen: its `hidden` and `noView` flags hide it, and a box of no
 * size has nothing to show. What doesn't show gets no control, and Tab doesn't stop at it.
 */
export const shownOnScreen = (row: WidgetAnnotation): boolean =>
  !row.hidden && !row.noView && hasArea(row);

/**
 * Whether a field is an image field, which a person fills with a picture: a push button that
 * takes an image (`takesImage`). That is the engine's reading of the button's boxes, each of
 * whose press runs Acrobat's import-icon script and nothing else, and it is the one rule: a box
 * is an image box when its field is an image field, so no place judges a box and another its
 * field. Never by a box's layout, by the field's name, or by whether it holds an image: a logo
 * kept in a button that shows its image alone is a button.
 */
export const isImageField = (field: FormField): boolean =>
  field.kind === 'pushbutton' && field.takesImage;

/**
 * `index` with a push button's `takesImage` as the engine reads it from the button's boxes
 * (`takesImageOf`): each box's press, by its row. For a change that names a box and not its
 * field: a box's new press, and a box that came or went, change what its button is. A box no
 * row shows is on no page, where the engine can't read a press either: the button takes none.
 */
export function withTakesImageRead(index: FieldIndex, field: FormField | null): FieldIndex {
  // The field as `index` holds it: the caller may name it from the form before the change.
  const held = field && fieldByKey(index, fieldKeyOf(field));
  if (held?.kind !== 'pushbutton') return index;
  const takesImage = takesImageOf(
    held.widgets.map((widget) => widgetRowOf(index, widget.objectNumber)?.actions ?? null),
  );
  return takesImage === held.takesImage ? index : upsertFields(index, [{ ...held, takesImage }]);
}

/** The widgets one page shows, from the form's widget rows. */
export function pageWidgetsOf(index: FieldIndex, pageObjectNumber: number): PageWidgets {
  const widgets: Record<number, PageWidget> = {};
  for (const row of index.snapshot?.widgets ?? []) {
    if (row.page.objectNumber !== pageObjectNumber || row.ref.kind !== 'objectNumber') continue;
    if (!shownOnScreen(row)) continue;
    widgets[row.ref.objectNumber] = {
      ref: row.ref,
      ...placeOf(row),
      look: {
        border: row.color ?? null,
        borderWidth: row.strokeWidth ?? 1,
        borderStyle: row.borderStyle ?? 'solid',
        background: row.interiorColor ?? null,
        color: row.fontColor ?? null,
        fontFamily: row.fontFamily ?? null,
        fontSize: row.fontSize ?? null,
        textAlign: row.textAlign ?? 'left',
      },
      hasMark: row.hasMark,
    };
  }
  return widgets;
}

/**
 * A widget a page shows: its address, where it is, the appearance state it
 * shows, and how new its look is. Its picture and the painter's drawing both
 * fill `rect`, where it stands: each holds the widget's turn already.
 */
export interface ShownWidget extends WidgetPlace {
  readonly ref: AnnotationRef;
  /** The state it shows (`/AS`), or `null` for a widget without states. */
  readonly appearanceState: string | null;
  /**
   * Its look in the view isn't its confirmed look yet (a value, a restyle, a
   * new field): its picture shows something older, so the painter draws it.
   */
  readonly pending: boolean;
  /** Its confirmed picture version: a picture drawn at another one shows another look. */
  readonly pictureVersion: number;
}

/** How new a shown widget's look is: whether it's pending, and its confirmed picture version. */
export type WidgetLookOf = (
  row: WidgetAnnotation,
) => Pick<ShownWidget, 'pending' | 'pictureVersion'>;

const AT_REST: ReturnType<WidgetLookOf> = { pending: false, pictureVersion: 0 };

/** The widgets one page shows, in the order the page draws them. */
export function shownWidgetsOf(
  index: FieldIndex,
  pageObjectNumber: number,
  lookOf: WidgetLookOf = () => AT_REST,
): ShownWidget[] {
  const shown: ShownWidget[] = [];
  for (const row of index.snapshot?.widgets ?? []) {
    if (row.page.objectNumber !== pageObjectNumber || !shownOnScreen(row)) continue;
    shown.push({
      ref: row.ref,
      ...placeOf(row),
      appearanceState: row.appearanceState,
      ...lookOf(row),
    });
  }
  return shown;
}

export function widgetRowOf(index: FieldIndex, annotObjectNumber: number): WidgetAnnotation | null {
  const position = index.rowByWidget[annotObjectNumber];
  return position === undefined ? null : (index.snapshot?.widgets[position] ?? null);
}

/**
 * Whether a mark is drawn in one of a field's boxes (a box's `hasMark`): a signature field's,
 * drawn without signing. Such a field is filled in, signed or not.
 */
/**
 * What a dropdown shows for a value: the label of the option that exports it, or the value
 * itself when it is none of the options (text typed into an editable dropdown). A dropdown's
 * date rule and its format script are given this text, as in Acrobat (its "face value") and in
 * PDFium (`OnFormat`), not the value the option exports. No value shows nothing, whatever an
 * option that exports nothing is labeled: clearing a dropdown is no choice of that option.
 */
export const shownTextOf = (
  options: readonly { readonly label: string; readonly value: string }[],
  value: string,
): string =>
  value === '' ? '' : (options.find((option) => option.value === value)?.label ?? value);

export const holdsMark = (index: FieldIndex, field: FormField): boolean =>
  field.widgets.some((widget) => widgetRowOf(index, widget.objectNumber)?.hasMark === true);

/** A widget hit: the annotation under the point, the field it belongs to, and where it is. */
export interface WidgetHit extends WidgetPlace {
  readonly annotObjectNumber: number;
  readonly field: FormField;
  /**
   * The box is an image field's: its button takes an image (the field's `takesImage`). Every
   * box of such a button is one, and no box of any other button.
   */
  readonly imageBox: boolean;
}

export const boxContains = (box: Box, point: { x: number; y: number }): boolean =>
  point.x >= box.x &&
  point.x <= box.x + box.width &&
  point.y >= box.y &&
  point.y <= box.y + box.height;

/** The widget under a page-space point; nested widgets resolve to the smallest one. */
export function widgetAt(
  index: FieldIndex,
  widgets: PageWidgets | undefined,
  point: { x: number; y: number },
): WidgetHit | null {
  if (!widgets) return null;
  let best: WidgetHit | null = null;
  for (const [key, { box, rotation, rect }] of Object.entries(widgets)) {
    // Where it stands is what the point is on: a quarter turn keeps its area.
    if (!boxContains(rect, point)) continue;
    const annotObjectNumber = Number(key);
    const field = fieldForWidget(index, annotObjectNumber);
    if (!field) continue;
    if (!best || rect.width * rect.height < best.rect.width * best.rect.height) {
      best = { annotObjectNumber, field, box, rotation, rect, imageBox: isImageField(field) };
    }
  }
  return best;
}

// ── session state ────────────────────────────────────────────────────────────

/** The box the cursor is in: its field and its annotation object number. */
export interface FocusedWidget {
  readonly field: FieldKey;
  readonly widget: number;
}

/** A group as the app named it for this document (`setGroups()`): what it gave, nothing worked out. */
export interface NamedGroup {
  readonly id: string;
  readonly label: string | null;
  readonly color: string | null;
}

const NO_NAMED_GROUPS: readonly NamedGroup[] = Object.freeze([]);

/** Nobody's: the assignment of a field in no group, and where the design assignment starts. */
export const UNASSIGNED: FieldAssignment = Object.freeze({ kind: 'unassigned' });

/** Anyone's: every signer may fill the field in. */
export const ANYONE: FieldAssignment = Object.freeze({ kind: 'anyone' });

/** What a field is and what it is for, as a field, a draft or a tool says them. */
interface KindAndPurpose {
  readonly kind: FormField['kind'];
  readonly purpose?: string | null | undefined;
}

/**
 * Whether the field is the day its signer signed (the purpose `date-signed`). Nobody types it:
 * it is written for the signer, so nobody is asked for it.
 */
export const isSigningDate = (field: { readonly purpose?: string | null | undefined }): boolean =>
  field.purpose === 'date-signed';

/**
 * Whether the form asks a person for the field's value: its Required flag, on any field but the
 * day of signing, which nobody types. The one rule for what `validate()` counts and what
 * `focusNext({ required: true })` goes to.
 */
export const asksForValue = (field: FormField): boolean => field.required && !isSigningDate(field);

/**
 * Whether a field can be one anyone fills in. A signature field can't, and neither can the day
 * of signing: each belongs to one signing, and a field for anyone is every signer's. A group's
 * and nobody's are both one party: a form without groups has one, whoever fills it in.
 */
export const takesAnyone = (field: KindAndPurpose): boolean =>
  field.kind !== 'signature' && !isSigningDate(field);

/** Why {@link takesAnyone} says no, as a refused write says it. */
export const anyoneRefusalOf = (field: KindAndPurpose): string =>
  field.kind === 'signature'
    ? 'a signature field is signed by one signer, so it is never for anyone'
    : 'the day of signing is one signer’s, so a `date-signed` field is never for anyone';

/**
 * The plugin's session state: the box the cursor is in, who fields placed with a tool are for
 * (a group, anyone or nobody), and who the app says this document's groups are. A write in
 * flight shows in the mirror's view.
 */
export interface FormModel {
  readonly focused: FocusedWidget | null;
  /** Who a field placed with a tool is for; nobody (`unassigned`) at first. */
  readonly designAssignment: FieldAssignment;
  /** The groups the app named, in its order, each id once. */
  readonly groups: readonly NamedGroup[];
}

export const initialFormModel = (): FormModel => ({
  focused: null,
  designAssignment: UNASSIGNED,
  groups: NO_NAMED_GROUPS,
});

/** Name this document's groups: the whole list. The same list again changes nothing. */
export function setGroups(state: FormModel, groups: readonly NamedGroup[]): FormModel {
  const same =
    groups.length === state.groups.length &&
    groups.every((group, at) => {
      const held = state.groups[at]!;
      return group.id === held.id && group.label === held.label && group.color === held.color;
    });
  return same ? state : { ...state, groups };
}

/** Say who fields placed with a tool are for; the same assignment changes nothing. */
export function setDesignAssignment(state: FormModel, assignment: FieldAssignment): FormModel {
  return assignmentsEqual(state.designAssignment, assignment)
    ? state
    : { ...state, designAssignment: Object.freeze({ ...assignment }) };
}
