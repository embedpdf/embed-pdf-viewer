import type { FormFieldRef, FormWidget } from '../identity/FormFieldRef';
import type { IsoDateTime } from '../dto/IsoDateTime';
import type { PdfFieldActions } from '../dto/PdfAction';
import type { Coordinates, PageCoordinates } from '../pageSpace/coordinates';
import type { FieldAssignment } from './assignment';
import type { FieldSignatureLock } from '../signature/types';
import type { FormFieldFormat } from './format';
import type { FormValueEntry } from './value-entry';

/**
 * The field kind — the discriminant of {@link FormField}. Narrowing on
 * it reveals exactly the members that are meaningful for that kind, the
 * same way annotation DTOs narrow on `subtype`.
 */
export type FormFieldKind =
  | 'text'
  | 'checkbox'
  | 'radio'
  | 'combobox'
  | 'listbox'
  | 'pushbutton'
  | 'signature'
  | 'unknown';

/**
 * Where the field was found.
 *
 * - `acroform` — reachable from the /AcroForm /Fields tree, as the spec
 *   requires.
 * - `recovered` — only reachable through a page's /Annots array (a common
 *   producer bug). The engine reconciles these on every read so they work
 *   like any other field, but other PDF processors will not see them until
 *   {@link DocumentFormsService.repair} makes the fix durable.
 */
export type FormFieldOrigin = 'acroform' | 'recovered';

/**
 * A widget of a field: its address and its page. Its place, look and state
 * are its row in the form's `widgets`, joined by `ref`.
 */
export type FormFieldWidget = FormWidget;

/**
 * A widget of a toggle (checkbox/radio) field. Toggle widgets always carry
 * their appearance-state machinery — no nullable fields to probe.
 */
export interface ToggleFieldWidget extends FormFieldWidget {
  /**
   * The widget's appearance state name in the file (the non-"Off" key of
   * its /AP /N dictionary), usually its export value. Writes never need it.
   */
  onState: string;
  /**
   * The widget's export value (/Opt entry when present, else the
   * on-state). The identity FDF/XFDF carry.
   */
  exportValue: string;
  /** Whether this widget is currently checked. */
  checked: boolean;
}

/** One option of a choice (combo/list box) field. */
export interface FormFieldOption {
  /** Display label shown to the user. */
  label: string;
  /** Export value used by /V, interchange, and `FormFieldValue.choice`. */
  value: string;
  /** Whether the option is currently selected. */
  selected: boolean;
}

/**
 * The trunk every field kind shares: identity, provenance, universal
 * flags, and widget placement. A logical field is the document-scoped
 * record that holds the value; its widgets are page-scoped views — join
 * them to the annotation subsystem via each widget's `ref`.
 */
export interface FormFieldBase<C extends Coordinates = PageCoordinates> {
  /**
   * Durable ref: the field dictionary's object number, or its full name when
   * the dictionary is a direct object (spec-violating) and has no number.
   */
  ref: FormFieldRef;
  /** Fully qualified name, e.g. `"billing.name"`. */
  name: string;
  kind: FormFieldKind;
  origin: FormFieldOrigin;
  /**
   * The user must not change the value. The engine's write transactions
   * still accept programmatic writes to read-only fields (calculated
   * fields are read-only yet script-written); enforcing fill policy is
   * the application's job.
   */
  readOnly: boolean;
  /** PDF apps ask for a value before the form is submitted. */
  required: boolean;
  /** Left out when the form is submitted or exported. */
  noExport: boolean;
  /** /TU — the accessible tooltip / alternate name. */
  alternateName: string | null;
  /** /TM — the export mapping name. */
  mappingName: string | null;
  /** Exact effective `/V` object shape; kind conveniences below are derived. */
  valueEntry: FormValueEntry;
  /** Exact effective `/DV` object shape, including absent and malformed values. */
  defaultValueEntry: FormValueEntry;
  /** Effective inherited field `/AA` actions. */
  actions?: PdfFieldActions<C['destination']>;
  /**
   * The group the field belongs to (the buyer's fields), as `assignment`
   * says: its id for a group's field, `null` for any other. `fields:`
   * scopes grant filling in and signing by group.
   */
  groupId: string | null;
  /**
   * Who fills the field in: one group's signers, anyone, or no one in
   * particular (the users who may fill in every field).
   */
  assignment: FieldAssignment;
  /**
   * The signed signature whose lock covers the field, and by what; `null`
   * for a field no signature locked. A locked field takes no more input:
   * under `signedDocumentPolicy: 'protect'` every write to it fails with
   * `ProtectedDocument`, and `doc.security.allowsField()` says so.
   */
  lockedBy: FieldSignatureLock | null;
  /**
   * What the field's value means: `email`, `date-signed`, or a name an app
   * made up. The engine keeps it and reads nothing into it. `null` for a
   * field with none.
   */
  purpose: string | null;
  /**
   * The text the form's author wrote to show in the field while it is
   * empty, such as an example of what to type. It is never the field's
   * value. The engine keeps it and reads nothing into it. `null` for a
   * field with none.
   */
  placeholder: string | null;
  /**
   * The user who created the field, as the creating session's identity
   * named them; `null` for a field another tool made, or an anonymous
   * session.
   */
  createdBy: string | null;
  /** When the field was created; `null` when nobody recorded it. */
  createdAt: IsoDateTime | null;
  /**
   * @deprecated Always `null`, whatever an older version wrote into the
   * field: a fill records nobody, so it never changes what an earlier
   * signature sealed. Goes in 4.0.
   */
  filledBy: string | null;
  /** @deprecated Always `null`, as {@link filledBy}. Goes in 4.0. */
  filledByName: string | null;
  /** @deprecated Always `null`, as {@link filledBy}. Goes in 4.0. */
  filledAt: IsoDateTime | null;
  /** The session that restored this field's attribution in an import. */
  importedBy: string | null;
  /** The field's widget annotations, in control order. May be empty ("unplaced"). */
  widgets: FormFieldWidget[];
}

/** A text field. Write with `{ value }`. */
export interface TextField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'text';
  value: string;
  /** /DV — restored by `reset()`. */
  defaultValue: string;
  /** /MaxLen; `null` when unlimited. Longer writes are truncated to this length. */
  maxLength: number | null;
  multiline: boolean;
  password: boolean;
  /** Fixed character cells; meaningful with `maxLength`. */
  comb: boolean;
  /**
   * The shape the value has: a date or a time with its pattern, `other` for
   * a format script the engine doesn't know, `null` without one. Read from
   * the field's format script, as Acrobat decides it.
   */
  format: FormFieldFormat | null;
}

/** A checkbox. Write with `{ checked }`, or `{ value }` naming a widget's export value. */
export interface CheckboxField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'checkbox';
  checked: boolean;
  /** The export value reported while checked ("Off" is never exported). */
  exportValue: string;
  /**
   * Whether the field names its widgets' values in a list (`/Opt`), as
   * Acrobat does for values that repeat or aren't plain names: each widget's
   * `exportValue` is then the list's entry at its place among the field's
   * widgets, and its `onState` only a key. A new widget's value goes in the
   * list too.
   */
  hasValuesList: boolean;
  widgets: ToggleFieldWidget[];
}

/** A radio group: One field, N widgets. Write with `{ value }`, a button's export value. */
export interface RadioField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'radio';
  /** The checked widget's export value, or `"Off"` when the group is clear. */
  value: string;
  /** Widgets sharing an export value check together. */
  radiosInUnison: boolean;
  /** The group cannot be cleared once a choice is made. */
  noToggleToOff: boolean;
  /**
   * Whether the field names its widgets' values in a list (`/Opt`), as
   * Acrobat does for values that repeat or aren't plain names: each widget's
   * `exportValue` is then the list's entry at its place among the field's
   * widgets, and its `onState` only a key. A new widget's value goes in the
   * list too.
   */
  hasValuesList: boolean;
  widgets: ToggleFieldWidget[];
}

/** A combo box (dropdown). Write with `{ value }`. */
export interface ComboBoxField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'combobox';
  /** An option export value — or free text when `edit` is set. */
  value: string;
  /** /DV — restored by `reset()`. */
  defaultValue: string;
  /** Free text is allowed in addition to the options. */
  edit: boolean;
  options: FormFieldOption[];
  /** The shape the value has, as a text field's; `null` without a format script. */
  format: FormFieldFormat | null;
}

/** A list box. Write with `{ selectedValues }`. */
export interface ListBoxField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'listbox';
  /** Selected option export values, in option order. */
  selectedValues: string[];
  /** /DV — the option values `reset()` selects. */
  defaultValue: string[];
  /** Whether several options may be selected at once. */
  multiSelect: boolean;
  options: FormFieldOption[];
  /** The option shown in the box's top row (`/TI`): its position in `options`. */
  topIndex: number;
}

/**
 * A push button: a trigger, which holds no value, or an image field, which
 * a person fills with a picture (`takesImage`). Never written by
 * `setValue()`; its image is set with `setButtonImage()`.
 */
export interface PushButtonField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'pushbutton';
  /**
   * Whether it holds an image: one of its widgets has an icon (`/MK /I`),
   * one `setButtonImage()` put in or another app made.
   */
  hasImage: boolean;
  /**
   * Whether it is an image field, which a person fills with a picture: it
   * has a widget, and every widget's press runs Acrobat's import-icon
   * script (`event.target.buttonImportIcon()`) and nothing else, as its
   * activation action or on mouse up. Read from those scripts, as Acrobat
   * decides it: a button that only shows an image, a logo say, is none.
   */
  takesImage: boolean;
}

/**
 * A signature field: identity and placement only. Form writes never set a
 * signature value; signing goes through the signatures API.
 */
export interface SignatureField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'signature';
}

/**
 * Forward-compat placeholder for field types the engine does not model,
 * mirroring the `unsupported` annotation kind. Round-trips safely.
 */
export interface UnknownField<C extends Coordinates = PageCoordinates> extends FormFieldBase<C> {
  kind: 'unknown';
  /** The raw /V value as text, for diagnostics. */
  rawValue: string;
}

/**
 * A logical form field. Discriminated on `kind`:
 *
 * ```ts
 * if (field.kind === 'listbox') {
 *   field.selectedValues; // string[]
 * }
 * ```
 */
export type FormField<C extends Coordinates = PageCoordinates> =
  | TextField<C>
  | CheckboxField<C>
  | RadioField<C>
  | ComboBoxField<C>
  | ListBoxField<C>
  | PushButtonField<C>
  | SignatureField<C>
  | UnknownField<C>;
