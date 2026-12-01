import type { WidgetPatch } from '../annotation/kinds/widget';
import type { ResourceBytes } from '../annotation/resources';
import type { AnnotationRef } from '../identity/AnnotationRef';
import type { FormFieldDraft, WidgetPlacement } from '../forms/draft';
import type { FormField } from '../forms/field';
import type { FormFieldPatch } from '../forms/patch';
import type { FormSnapshot } from '../forms/snapshot';
import type { FormFieldValue } from '../forms/value';
import type { FormSubmissionReceipt, FormSubmissionRequest } from '../forms/submission';
import type { FormFieldRef } from '../identity/FormFieldRef';
import type { SignatureAppearance } from '../signature/types';
import type { FormBundle } from '../transfer/FormBundle';
import type { FormCopyOptions, FormCopyResult } from '../transfer/formCopy';
import type { FormRepeatOptions, FormRepeatResult } from '../transfer/formRepeat';
import type { FormExportSelection } from '../transfer/formExport';
import type {
  FormImportOptions,
  FormImportResult,
  FormValuesImportOptions,
  FormValuesImportResult,
} from '../transfer/formImport';
import type {
  FormFieldCreateResult,
  FormFieldDeleteResult,
  FormFieldUpdateResult,
  FormRepairResult,
  FormResetResult,
  FormSetValueResult,
  FormWidgetDeleteResult,
  FormWidgetLinkResult,
  FormWidgetsReorderResult,
  FormCalculationsReorderResult,
  FormWidgetUpdateResult,
} from '../mutation/FormMutationResults';
import type { AnnotationPosition, FieldPosition } from '../mutation/ListPosition';
import type {
  FormFieldCreateOptions,
  FormWidgetAddOptions,
  WriteOptions,
} from '../mutation/WriteOptions';
import type { AbortablePromise } from '../promise/AbortablePromise';

/** Options for {@link DocumentFormsService.repair}. */
export interface FormRepairOptions extends WriteOptions {
  /**
   * Also regenerate widget appearance streams: widgets with no /AP get
   * one, and when the /AcroForm sets /NeedAppearances every widget is
   * re-baked and the flag cleared, making rendering deterministic across
   * viewers.
   */
  bakeAppearances?: boolean;
}

/**
 * The document's interactive form: a document-scoped record system where
 * fields hold the values and widget annotations are their page-scoped
 * views. A form field's widgets come with the form, never with the
 * annotations: `list()` holds the fields and every widget's row, and widget
 * writes are form writes.
 *
 * Reads are gated by `doc.forms.read`, value writes and imports by
 * `doc.forms.fill`, and repair by `doc.forms.modify`. On layer documents
 * every write lands as a minimal delta over the shared immutable base — a
 * filled form layer is semantically an FDF diff.
 */
export interface DocumentFormsService {
  /**
   * The complete reconciled form state: every terminal field with its
   * effective value and options, and every widget with its place, look and
   * state. Fields broken producers left out of /AcroForm /Fields are
   * included with `origin: 'recovered'`.
   */
  list(): AbortablePromise<FormSnapshot>;

  /**
   * One field by ref. Prefer `objectNumber` refs (durable); `fqn` refs
   * resolve against the current field tree. Fails with `NotFound` when
   * the ref matches nothing.
   */
  get(ref: FormFieldRef): AbortablePromise<FormField>;

  /**
   * Write one field's value, in the fields a read of it returns (see
   * {@link FormFieldValue}). Validation happens before any write — a failed
   * call leaves the document untouched. Appearance streams regenerate for
   * text/choice widgets; toggles flip their appearance state. Emits
   * `forms.valueSet`.
   */
  setValue(
    ref: FormFieldRef,
    value: FormFieldValue,
    options?: WriteOptions,
  ): AbortablePromise<FormSetValueResult>;

  /**
   * Put fields back to their default value (/DV), or empty them when they
   * have none: the whole form without an argument, else the fields named.
   * Fields that hold no value (push buttons, signature fields) are skipped,
   * and so, in a whole-form reset, are fields a signature locked; naming a
   * locked field fails with `ProtectedDocument`. The result lists the
   * fields that changed. Emits one `forms.valueSet` per changed field,
   * sharing `origin.tx`.
   */
  reset(
    fields?: FormFieldRef | FormFieldRef[],
    options?: WriteOptions,
  ): AbortablePromise<FormResetResult>;

  /**
   * Deliver a resolved form submission to the document's home. Present only
   * where the document has a home that accepts submissions — the cloud
   * engine when the deployment advertises the capability; the local engine
   * truthfully lacks it (an in-process document has no home, and this
   * contract is never a callback trampoline). Gated by `doc.forms.submit`
   * (grant-minted; no PDF permission bit exists for submission), asserted
   * at the home's boundary where enforcement is real. The home stores the
   * dataset with the declared intent as metadata and derives who submitted
   * from its own verified session — it never fetches the PDF's URL.
   */
  submit?(request: FormSubmissionRequest): AbortablePromise<FormSubmissionReceipt>;

  /**
   * The fields `selection` takes, each whole with all of its widgets, their
   * values and who made and filled them, as one bundle (every field without
   * a selection). A field the form doesn't export comes without its value,
   * a signature field without its signature. Needs `doc.forms.read` and
   * `doc.download`.
   */
  export(selection?: FormExportSelection): AbortablePromise<FormBundle>;

  /**
   * Copy a bundle's design into this document: its fields, their widgets,
   * scripts and actions, values (`options.values`), and their place in the
   * calculation order, created as one change, all or nothing. A field whose
   * name is taken, and what can't be carried, is left out and reported in
   * `dropped`. Needs `doc.forms.modify`; `doc.forms.import` to restore who
   * made and filled the fields (the default); `doc.forms.script` to keep
   * scripts, submits and links. Emits one `forms.created` per field.
   */
  import(bundle: FormBundle, options?: FormImportOptions): AbortablePromise<FormImportResult>;

  /**
   * Copy fields of this document, as one change: a new field for each, in
   * the order of `fields`, with its source's settings, scripts and widgets,
   * each widget on its own page or on `options.page`, moved by
   * `options.offset`. A copy is named after its source with the next free
   * number (`email_2`), and has its source's value unless `options.values`
   * is `false`; a signature never comes along. What can't be carried is
   * left out and reported in `dropped`, as an import's. It is the op
   * `forms.copy` through `doc.apply`, so its `opId` undoes it. Emits one
   * `forms.created` per field, sharing `origin.tx`. Refused with `NotFound`
   * for a field the form doesn't have. Needs `doc.forms.modify`;
   * `doc.forms.script` to keep scripts, submits and links.
   */
  copy(
    fields: readonly FormFieldRef[],
    options?: FormCopyOptions,
  ): AbortablePromise<FormCopyResult>;

  /**
   * Show a field at the same place on more pages, as one change: on every
   * page (`pages: 'all'`) or on the pages named. What a page gets follows
   * from what the field holds unless `options.as` says: one more widget of
   * the field (`'boxes'`) for a field with a value, a new field
   * (`'fields'`) for an image field. What is repeated is every widget the
   * field has on the page of its first one. The place is measured from the
   * top-left corner of the page as it is shown, and kept on the page. As
   * boxes a page the field already shows on is left as it is, and a radio
   * group gets `radiosInUnison`; as fields each page but the field's own
   * gets a field named as a copy is, with no value. What can't be carried
   * is left out and reported in `dropped`. It is the op `forms.repeat`
   * through `doc.apply`, so its `opId` undoes it. Emits one
   * `forms.widgetAdded` for the field as boxes, with every new widget's row,
   * and one `forms.created` per field as fields, sharing `origin.tx`. Refused with `NotFound` for a field the form doesn't have
   * or a page the document doesn't, with `InvalidArg` for a signature field
   * and a field that shows on no page. Needs `doc.forms.modify`;
   * `doc.forms.script` to keep scripts, submits and links.
   */
  repeat(ref: FormFieldRef, options: FormRepeatOptions): AbortablePromise<FormRepeatResult>;

  /**
   * Fill this document's fields from a bundle, by full name, as one change.
   * A field the document doesn't have, of another family, that can't take
   * the value or that a signature locked is left out and reported. Runs no
   * scripts. Needs `doc.forms.fill`; `doc.forms.import` to restore who
   * filled the fields (the default). Emits one `forms.valueSet` per field.
   */
  importValues(
    bundle: FormBundle,
    options?: FormValuesImportOptions,
  ): AbortablePromise<FormValuesImportResult>;

  /**
   * Create a logical form field, optionally with styled widgets, in one
   * atomic job. Widgets are born through the annotation plane and adopted
   * (see {@link addWidget}); the inline `widget(s)` config is sugar for
   * exactly that composition. Gated by `doc.forms.modify`. Emits
   * `forms.created`.
   *
   * `options.objectNumber` names the field and `options.widgetObjectNumbers`
   * its widgets (in `draft.widgets` order), all taken from
   * `doc.objectNumbers`, so their refs are known before the engine answers.
   * Parent fields created on the way get the next free numbers. A number
   * this session doesn't hold, or one an object already has, is refused
   * with `ObjectNumberUnavailable`.
   */
  create(
    draft: FormFieldDraft,
    options?: FormFieldCreateOptions,
  ): AbortablePromise<FormFieldCreateResult>;

  /**
   * Update field-plane properties (name, universal and family flags,
   * options, default value, names). The patch's `family` must match the
   * target field. Validate-then-apply per property. Emits
   * `forms.updated`.
   */
  update(
    ref: FormFieldRef,
    patch: FormFieldPatch,
    options?: WriteOptions,
  ): AbortablePromise<FormFieldUpdateResult>;

  /**
   * Draw a mark into every widget of an unsigned signature field — the
   * visual "sign" of a viewer that has no signer — or take it out again.
   * The mark is a PNG, a JPEG or a one-page PDF, fitted whole into each box.
   * `null` is no mark: each widget that has one shows the field's box again,
   * in its style, and a field with no mark is left as it is. The field's
   * value stays empty and nothing is sealed; a signed field is refused. The
   * mark is the field's signer's to place: gated by `doc.sign`, or
   * `fields:sign` for the field's group. Emits `forms.updated`.
   */
  setSignatureAppearance(
    ref: FormFieldRef,
    appearance: SignatureAppearance | null,
    options?: WriteOptions,
  ): AbortablePromise<FormFieldUpdateResult>;

  /**
   * Put an image in every widget of a push button, or take it out again:
   * an image field, as Acrobat makes one (initials, a second signature
   * spot). The image is a PNG, a JPEG or a one-page PDF, fitted whole
   * inside each widget's border, and the document holds it once however
   * many widgets show it. It is one part of the button's look, which is
   * drawn from the image, the caption and the layout: each widget shows it
   * as its `layout` says, which is left as it is. `null` takes the image
   * out of every widget, which shows its box again; a field with no image
   * is left as it is. The field then reads `hasImage`. A field of another
   * kind is refused with `InvalidArg`, one a signature locked with
   * `ProtectedDocument`. It is filling in: gated by `doc.forms.fill`, or
   * `fields:fill` for the field's group. One change with one undo step, as
   * the op `forms.setButtonImage` (its `opId` undoes it). Emits
   * `forms.updated`.
   */
  setButtonImage(
    ref: FormFieldRef,
    image: ResourceBytes | null,
    options?: WriteOptions,
  ): AbortablePromise<FormFieldUpdateResult>;

  /**
   * Delete a terminal field and cascade: every widget is removed from its
   * page, the field leaves the tree, and empty ancestors are pruned.
   * Emits `forms.deleted`.
   */
  delete(ref: FormFieldRef, options?: WriteOptions): AbortablePromise<FormFieldDeleteResult>;

  /**
   * Show the field in one more place: a new widget, placed and styled like
   * an entry of a draft's `widgets`, in one change. A radio button needs
   * its `exportValue`. A push button's new place gets the field's image
   * (see `setButtonImage`), as a text field's shows its value, and shows it
   * as the placement's `layout` says: give `layout: 'image'` to show it
   * alone. Adding a widget to a legacy merged field splits it:
   * the field keeps its object number and its widget moves to a new one
   * (`options.splitObjectNumber`, or the next free one). Emits
   * `forms.widgetAdded`.
   *
   * `options.objectNumber` names the new widget, taken from
   * `doc.objectNumbers` like `splitObjectNumber`. A number this session
   * doesn't hold, or one an object already has, is refused with
   * `ObjectNumberUnavailable`.
   */
  addWidget(
    ref: FormFieldRef,
    placement: WidgetPlacement,
    options?: FormWidgetAddOptions,
  ): AbortablePromise<FormWidgetLinkResult>;

  /**
   * Take a widget out of its field: it keeps its page placement and last
   * appearance but belongs to no field any more (its `field` is `null`;
   * `deleteWidget` takes it off the page). The field survives, "unplaced"
   * when this was its last widget. Emits `forms.widgetRemoved`.
   */
  removeWidget(
    ref: FormFieldRef,
    widget: AnnotationRef,
    options?: WriteOptions,
  ): AbortablePromise<FormWidgetLinkResult>;

  /**
   * Delete a widget: it leaves its page, and its field when it has one. The
   * field survives, "unplaced" when this was its last widget. A widget that
   * is its field's own dictionary (a merged field/widget) is refused with
   * `InvalidArg`: delete the field with `delete`. A widget is the form's, so
   * `annotations.delete` refuses one. Gated by `doc.forms.modify`. Emits
   * `forms.widgetDeleted`.
   */
  deleteWidget(
    widget: AnnotationRef,
    options?: WriteOptions,
  ): AbortablePromise<FormWidgetDeleteResult>;

  /**
   * Change a widget's place and look: what `annotations.update` takes for a
   * widget (rect, colors, border, font, alignment, flags). A widget is the
   * form's, so `annotations.update` refuses one. Gated by
   * `doc.forms.modify`. Emits `forms.widgetUpdated`.
   */
  updateWidget(
    widget: AnnotationRef,
    patch: WidgetPatch,
    options?: WriteOptions,
  ): AbortablePromise<FormWidgetUpdateResult>;

  /**
   * Change the widgets' stacking order on their page: they go together, in
   * the order given, to `position` among the page's widgets, next to a
   * neighbour widget or at `'start'` (bottom) / `'end'` (top). Widgets paint
   * above every annotation, so only widgets are named here; an annotation is
   * refused with `InvalidArg` (`page.annotations.reorder()` orders those).
   * Where a page's `/Tabs` is `/A` or `/W`, this is also the fields' tab
   * order. Gated by `doc.forms.modify`. Emits `forms.widgetsReordered`.
   */
  reorderWidgets(
    widgets: AnnotationRef[],
    position: AnnotationPosition,
    options?: WriteOptions,
  ): AbortablePromise<FormWidgetsReorderResult>;

  /**
   * Change the form's calculation order (`/AcroForm /CO`), the order the
   * fields' calculate scripts run in: the fields go together, in the order
   * given, to `position`, next to a neighbour or at `'start'` / `'end'`.
   * Every field named must be in the order already: a `calculate` script
   * puts a field in it (`create`, `update`). `doc.forms.list()` reads the
   * order as `calculationOrder`. Gated by `doc.forms.modify`. Emits
   * `forms.calculationsReordered`.
   */
  reorderCalculations(
    fields: FormFieldRef[],
    position: FieldPosition,
    options?: WriteOptions,
  ): AbortablePromise<FormCalculationsReorderResult>;

  /**
   * Make the engine's read-time reconciliation durable in the document
   * ("form doctor"): bootstrap a missing /AcroForm, link recovered field
   * roots into /Fields, re-attach stray widgets to their parent's /Kids,
   * and optionally bake appearances. Validate-then-apply and idempotent —
   * a second call reports zero fixes. Emits `forms.repaired`.
   */
  repair(options?: FormRepairOptions): AbortablePromise<FormRepairResult>;
}
