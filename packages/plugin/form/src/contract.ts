/**
 * @embedpdf/plugin-form/contract: the public form vocabulary. Fields are
 * addressed by `FormFieldRef` (`toFieldRef(name)` for a name you know),
 * widgets by their `AnnotationRef`; the scripting seams are the host lens
 * (`/contract/host`).
 */
import type {
  BatchResult,
  DeepPartial,
  EventHook,
  EventOrigin,
  HistoryOptions,
  OperationOptions,
  PluginErrorInfo,
  ResourceStatus,
  SettingsApi,
} from '@embedpdf/core';
import type { ScriptDiagnostic, ScriptExecutionError, ScriptUiEffect } from '@embedpdf/core-acrojs';
import type {
  AnnotationRef,
  BinarySource,
  FieldAssignment,
  FieldPosition,
  FormBundle,
  FormFieldDraft,
  FormField,
  FormFieldFormatWritable,
  FormFieldKind,
  FormFieldPatch,
  FormFieldRef,
  FormFieldValue,
  FormImportDrop,
  FormImportOptions,
  FormKind,
  FormRepairOptions,
  FormRepairResult,
  FormSnapshot,
  FormSubmissionEntry,
  FormWidget,
  PageRef,
  WidgetAnnotation,
  WidgetAppearance,
  WidgetPatch,
  WidgetPlacement,
} from '@embedpdf/engine-core/runtime';
import type { ActionOrigin, ActionTriggerResult } from '@embedpdf/plugin-actions/contract';

import type { Box, WidgetHit } from './model';
import type { FormWidgetItem } from './read/fill-items';
import type { FormGroup } from './services/groups';

export { FormToken } from './token';
export {
  isDatePattern,
  isTimePattern,
  STANDARD_DATE_PATTERNS,
  STANDARD_TIME_PATTERNS,
  toFieldRef,
} from '@embedpdf/engine-core/runtime';
export { FormTransfer } from '@embedpdf/engine-core/public';
export { formatDate, parseDate } from '@embedpdf/core-acrojs';
export type { DateParts, DatePartsInput } from '@embedpdf/core-acrojs';
export type { FormWidgetItem, FormWidgetLook, GroupPosition } from './read/fill-items';
export type { FormGroup } from './services/groups';
export type { Box, WidgetHit, WidgetPlace } from './model';
export type {
  FieldAssignment,
  FormBundle,
  FormFieldDraft,
  FormField,
  FormFieldFormat,
  FormFieldFormatWritable,
  FormFieldKind,
  FormFieldPatch,
  FormFieldRef,
  FormFieldValue,
  FormImportDrop,
  FormImportDropReason,
  FormImportOptions,
  FormKind,
  FormRepairOptions,
  FormRepairResult,
  FormSnapshot,
  WidgetAnnotation,
} from '@embedpdf/engine-core/runtime';

// ── settings ──────────────────────────────────────────────────────────────

/**
 * The form plugin's settings. `formPlugin(config)` registers them over
 * {@link FORM_DEFAULTS}, and `updateSettings()` changes them for every
 * document while the app runs. The colors are what the viewer draws around
 * fields (a field's own colors are in the PDF); each can also come from CSS
 * (`--epdf-form-focus`, `--epdf-form-field-border`,
 * `--epdf-form-field-background`, `--epdf-form-field-color`,
 * `--epdf-form-field-tint`, `--epdf-form-field-tint-color`,
 * `--epdf-form-field-anyone-tint-color`, `--epdf-form-field-placeholder`,
 * `--epdf-form-field-required`), which wins.
 * `tools` is read when a document opens.
 */
export interface FormSettings {
  /**
   * Run the form's own checks, the keystroke, validate, calculate and format
   * scripts, when a value is written (`'scripts'`, which needs JavaScript on
   * in `actionsPlugin({ javascript })`), or accept every value (`'none'`).
   * Without JavaScript, `'scripts'` still checks a date or a time against its
   * field's `format` and shows it the way the format says.
   */
  readonly validation: 'scripts' | 'none';
  readonly focus: {
    /** The ring around the field being filled in: a CSS color, or `null` for the viewer's accent. */
    readonly color: string | null;
  };
  readonly fields: {
    /**
     * The edge of a field that has no border of its own and no tint, on a field the user fills
     * in and on every field in design mode: a CSS color, or `null` for the accent at 55%.
     */
    readonly border: string | null;
    /** Inside a field that has no background of its own, while it's being filled in. */
    readonly background: string;
    /** The text of a field that has no color of its own. */
    readonly color: string;
    /**
     * How strongly a field shows its tint, its group's color ({@link FormCapability.listGroups}),
     * `anyoneTintColor` or `tintColor`: from `0`, not at all, to `1`.
     */
    readonly tint: number;
    /**
     * The tint of a field in no group, a CSS color: on a field the user fills in, and on every
     * field that takes a value in design mode. `null` leaves such a field untinted.
     */
    readonly tintColor: string | null;
    /**
     * The tint of a field anyone fills in (`assignment` `{ kind: 'anyone' }`), a CSS color: on such a field the user
     * fills in, and on every one in design mode. `null` gives it `tintColor`.
     */
    readonly anyoneTintColor: string | null;
    /**
     * What an empty field shows ({@link FormWidgetItem} `placeholder`: the field's own
     * placeholder, else its purpose's label): the color of that text, a CSS color.
     */
    readonly placeholder: string;
    /**
     * The edge of a required field of the user's that is still empty ({@link FormWidgetItem}
     * `yours`, `required` and `empty`), a CSS color: what `validate()` lists as missing, shown
     * in the form. `null`, where it starts, shows no such edge.
     */
    readonly required: string | null;
  };
  /**
   * Which fields people may fill in by hand: `true`, every one; `false`,
   * none; or a list of field kinds (`'text'`, `'checkbox'`,
   * `'signature'`…). A field left out draws as a read-only one does, and
   * takes no typing, clicks or picks. Only the interface: your code still
   * fills it in (`setValue()`, `importValues()`), and `canFill()` doesn't change.
   */
  readonly fillable: FillableFields;
  /**
   * Change the built-in field tools or add your own, entry by entry in order. An entry with a
   * tool's id changes only that tool, a new id with `extends` adds a tool that starts from a
   * copy of a field tool listed before it.
   */
  readonly tools: readonly FormToolInput[];
}

/**
 * The purposes the form plugin knows: the four values the session's identity has, the day of
 * signing, and the two marks. The first four are the web's own names for these values (the
 * HTML `autocomplete` tokens).
 */
export const WELL_KNOWN_PURPOSES = Object.freeze([
  'name',
  'email',
  'organization',
  'organization-title',
  'date-signed',
  'signature',
  'initials',
] as const);

/** One of the purposes the form plugin knows. */
export type WellKnownPurpose = (typeof WELL_KNOWN_PURPOSES)[number];

/** A purpose, as `listPurposes()` gives it. */
export interface FormPurpose {
  /** The purpose: the word a field carries as its `purpose`. */
  readonly id: string;
  /**
   * What it is called, for people, in the viewer's language: what an empty field of this
   * purpose shows while it has no placeholder of its own, and what a settings panel lists it
   * as.
   */
  readonly label: string;
}

/**
 * What every field a tool places starts with: any setting `create()` takes, but its kind, its
 * name, its widgets and who fills it in. The kind is the tool's, the name is the next free one,
 * the widget is where the tool is used, and who fills it in is the design assignment
 * (`setDesignAssignment()`).
 */
export type FormToolField = FormFieldDraft extends infer Draft
  ? Draft extends unknown
    ? Partial<Omit<Draft, 'kind' | 'name' | 'widgets' | 'groupId' | 'assignment'>>
    : never
  : never;

/** One entry of the `tools` setting: a change to a field tool, or a new one. */
export interface FormToolInput {
  /** The tool's id: an existing field tool's to change it, or a new one, with `extends`. */
  readonly id: string;
  /** The field tool a new tool starts from: one listed before it. */
  readonly extends?: string;
  /** What every field the tool places starts with, over the tool's it extends. */
  readonly field?: FormToolField;
  /** How the placed field's widget looks, over the tool's it extends. */
  readonly defaults?: WidgetAppearance;
  /** The size a click makes, in page points. */
  readonly clickCreate?: { readonly width: number; readonly height: number };
}

/** One of a document's groups, as the app names it with `setGroups()`. */
export interface FormGroupInput {
  /** The group: the id its fields carry, and the one the permissions name. */
  readonly id: string;
  /** Who the group is, for people: a legend shows it, and screen readers read it after a field's name. */
  readonly label?: string;
  /**
   * The color its fields show in: a CSS color, so it can name a variable of
   * the app's (`'var(--signer-1)'`). Left out, the group gets one of eight
   * colors by its place in the list.
   */
  readonly color?: string;
}

/** Which fields people may fill in by hand: all, none, or those of these kinds. */
export type FillableFields = boolean | readonly FormFieldKind[];

/** What the form settings are when the app registers none. */
export const FORM_DEFAULTS: FormSettings = {
  validation: 'scripts',
  focus: { color: null },
  fields: {
    border: null,
    background: 'rgb(255 255 255 / 0.92)',
    color: '#1f2a44',
    tint: 0.16,
    tintColor: null,
    anyoneTintColor: '#0891b2',
    placeholder: 'rgb(31 42 68 / 0.55)',
    required: null,
  },
  fillable: true,
  tools: [],
};

/** What `formPlugin(config)` takes: any of the settings, merged over the defaults. */
export type FormConfig = DeepPartial<FormSettings>;

// ── what the verbs take and give ──────────────────────────────────────────

/** Which fields `list()` returns: all of them, or those that match every given part. */
export interface FormFilter {
  readonly kind?: FormFieldKind;
  /** Fields with a box on this page: its ref or its index. */
  readonly page?: PageRef | number;
  /** One full name, such as `'billing.name'`. */
  readonly name?: string;
}

/**
 * What a value write did: `'applied'`, `'unchanged'` (the field already held
 * it), or `'rejected'` when the form's own validation refused the value.
 */
export type FormSetValueStatus = 'applied' | 'unchanged' | 'rejected';

/** What `setValue()` resolves: the field as it is now, and what the write did. */
export interface FormSetValueResult {
  readonly field: FormField;
  readonly status: FormSetValueStatus;
}

/**
 * A field's value as plain data, for your own backend: a text box's,
 * dropdown's or radio group's text (`null` when empty), a checkbox's
 * `true`/`false`, a list's selected values.
 */
export type FormPlainValue = string | boolean | readonly string[] | null;

/**
 * What `validate()` returns: whether every required field you fill in holds something, the
 * ones that don't, and all of them.
 */
export interface FormValidation {
  /** Nothing is missing. For `validateValues()`: and no value breaks its field's rule. */
  readonly valid: boolean;
  /**
   * The required fields of yours that are empty, in page order (page, then
   * top to bottom, then left to right).
   */
  readonly missing: readonly FormField[];
  /**
   * Every required field of yours, empty or not, in page order: the ones you
   * may fill in, and the signature fields you may sign. `missing` are the
   * empty ones, so "2 of 5" is `required.length - missing.length` of
   * `required.length`.
   */
  readonly required: readonly FormField[];
}

/** A field whose value one of its own rules refuses, as `validateValues()` lists it. */
export interface FormInvalidValue {
  readonly field: FormField;
  /**
   * What the rule says: the message its script would show in an alert, or the
   * plugin's own check of a date or a time; `null` for a rule that refuses
   * without a word.
   */
  readonly message: string | null;
}

/** What `validateValues()` resolves: what `validate()` returns, and the values a rule refuses. */
export interface FormValuesValidation extends FormValidation {
  /** The fields of yours whose value a rule of the field's own refuses, in page order. */
  readonly invalid: readonly FormInvalidValue[];
}

/**
 * Why `prefill()` left a field: `'filled'`, it has a value; `'no-value'`, the app has nothing
 * for its purpose (an identity without an email address); `'for-anyone'`, anyone fills it in
 * (its `assignment` is `{ kind: 'anyone' }`), and a name, an address or a day of signing is one
 * signer's.
 */
export type FormPrefillSkipReason = 'filled' | 'no-value' | 'for-anyone';

/**
 * What `prefill()` resolves, in the shape `setValues()` resolves: the fields it wrote, the ones
 * it left with the reason, and the ones whose write failed.
 */
export interface FormPrefillResult {
  readonly applied: readonly FormFieldRef[];
  readonly skipped: readonly {
    readonly ref: FormFieldRef;
    readonly reason: FormPrefillSkipReason;
  }[];
  readonly failed: readonly { readonly ref: FormFieldRef; readonly error: PluginErrorInfo }[];
}

/** What `reset()` resolves: the fields it changed, as they are now. */
export interface FormResetResult {
  readonly fields: readonly FormField[];
}

/** A field setting that is on or off. */
export type FormFieldFlagSetting =
  | 'required'
  | 'readOnly'
  | 'noExport'
  | 'multiline'
  | 'password'
  | 'comb'
  | 'radiosInUnison'
  | 'noToggleToOff'
  | 'edit'
  | 'multiSelect';

/**
 * One setting of a field, as a settings panel draws it: `key` names it in
 * `update()`'s patch, and `control` says how it is edited. `text`: a line of
 * text; one that is `trimmed` is written without the white space at its ends,
 * and as none (`null`) when nothing is left, since `update()` refuses such
 * text and never trims it, and one with a `maxLength` takes no more
 * characters than that, the limit to give its input. `flag`: on or off. `number`: a whole number from `min`, or none
 * (`null`). `choice`: one of `options`, or any text when `free`. `choices`:
 * any of `options`. `options`: the field's options, each a label and a value.
 * `options` of a `choice` or `choices` are the field's own values, the
 * document's words, shown as they are. The `groupId` setting's are the ids of
 * the groups the user may put the field in: show each with its group's label
 * (`listGroups()`), and none of them (`null`) takes the field out of its
 * group. A field has it only while the document has groups. `assignment`
 * says who fills the field in, whole: its `options` are the assignments the
 * user may give it (`canAssign()`), the field's own among them, and never
 * `{ kind: 'anyone' }` on a signature field or on the day of signing (the
 * purpose `date-signed`), which are one signer's. Its value is the field's
 * `assignment`, and `update({ assignment })` writes it. A panel that draws
 * `assignment` leaves `groupId` out: `groupId` stays for a panel that knows
 * only groups. The `purpose`
 * setting's are the ids of the purposes the plugin knows, and the field's own
 * when it is another word: show each with its label (`listPurposes()`), and
 * none of them (`null`) takes the purpose away. `format`: the shape of a text field's or a
 * dropdown's value, `{ kind, pattern }` or none (`null`), as `update()` takes
 * it; `kinds` are the ones to offer and `patterns` the ones Acrobat offers for
 * each. `placeholder`: the text the field's author wants shown while it is
 * empty, a `trimmed` text of `maxLength` characters at most, on a field whose
 * box shows one (a text field, a dropdown, a signature field, an image
 * field); its value is the field's `placeholder`, `null` for none.
 *
 * `label` is the English name and `labelKey` its translation key
 * (`form.settings.tooltip`): a panel shows `t(setting.labelKey, { fallback:
 * setting.label })`, as the annotation kinds' style properties read.
 */
export type FormFieldSetting =
  | {
      readonly key: 'name' | 'alternateName';
      readonly control: 'text';
      readonly label: string;
      readonly labelKey: string;
    }
  | {
      readonly key: 'placeholder';
      readonly control: 'text';
      readonly label: string;
      readonly labelKey: string;
      /**
       * How a panel writes what was typed: without the white space at its ends, and as none
       * (`null`) when nothing is left.
       */
      readonly trimmed: true;
      /**
       * The most characters the text takes, counted as a string's `length` counts them, which
       * is how an input's `maxLength` counts: `update()` rejects a longer text. The setting's
       * own limit, never the field's `maxLength`, which is a setting of a text field with its
       * own key.
       */
      readonly maxLength: number;
    }
  | {
      readonly key: FormFieldFlagSetting;
      readonly control: 'flag';
      readonly label: string;
      readonly labelKey: string;
    }
  | {
      readonly key: 'maxLength';
      readonly control: 'number';
      readonly label: string;
      readonly labelKey: string;
      readonly min: number;
    }
  | {
      readonly key: 'defaultValue';
      readonly control: 'text';
      readonly label: string;
      readonly labelKey: string;
    }
  | {
      readonly key: 'defaultValue';
      readonly control: 'choice';
      readonly label: string;
      readonly labelKey: string;
      readonly options: readonly string[];
      readonly free: boolean;
    }
  | {
      readonly key: 'groupId';
      readonly control: 'choice';
      readonly label: string;
      readonly labelKey: string;
      readonly options: readonly string[];
      readonly free: false;
    }
  | {
      readonly key: 'assignment';
      readonly control: 'assignment';
      readonly label: string;
      readonly labelKey: string;
      readonly options: readonly FieldAssignment[];
    }
  | {
      readonly key: 'purpose';
      readonly control: 'choice';
      readonly label: string;
      readonly labelKey: string;
      readonly options: readonly string[];
      readonly free: false;
    }
  | {
      readonly key: 'format';
      readonly control: 'format';
      readonly label: string;
      readonly labelKey: string;
      readonly kinds: readonly FormFieldFormatWritable['kind'][];
      readonly patterns: Readonly<Record<FormFieldFormatWritable['kind'], readonly string[]>>;
    }
  | {
      readonly key: 'defaultValue';
      readonly control: 'choices';
      readonly label: string;
      readonly labelKey: string;
      readonly options: readonly string[];
    }
  | {
      readonly key: 'options';
      readonly control: 'options';
      readonly label: string;
      readonly labelKey: string;
    };

/**
 * What a settings panel shows for one field: its settings in display order,
 * and each one's value by key. `name` is the field's own part of its dotted
 * name, what `update({ name })` replaces.
 */
export interface FormFieldSettings {
  readonly properties: readonly FormFieldSetting[];
  readonly values: Readonly<Record<string, unknown>>;
}

/** What `assign()` and `moveToGroup()` resolve: the fields as they are now, in the order given. */
export interface FormGroupMoveResult {
  readonly fields: readonly FormField[];
}

/** What `create()`, `update()` and `removeWidget()` resolve: the field as it is now. */
export interface FormFieldResult {
  readonly field: FormField;
}

/** What `addWidget()` resolves: the field as it is now, and its new widget. */
export interface FormWidgetAddResult {
  readonly field: FormField;
  readonly widget: WidgetAnnotation;
}

/** How `duplicate()` and `duplicateWidgets()` copy. */
export interface FormDuplicateOptions {
  /** The page the copied widgets go on, as a ref or an index. Left out: each on its own page. */
  readonly page?: PageRef | number;
  /** How far each copied widget moves, in page points: `x` to the right, `y` down. */
  readonly offset?: { readonly x: number; readonly y: number };
  /** Whether a new field gets its original's value. Default `false`: it starts empty. */
  readonly values?: boolean;
}

/** What `duplicate()` and `duplicateWidgets()` resolve. */
export interface FormDuplicateResult {
  /** The fields that were made, and each field that got a new button, as they are now. */
  readonly fields: readonly FormField[];
  /** The new widgets. For `duplicateWidgets()`, in the order their originals were given. */
  readonly widgets: readonly WidgetAnnotation[];
  /** What was left out, and why. */
  readonly dropped: readonly FormImportDrop[];
}

/** How `repeat()` repeats a field. */
export interface FormRepeatOptions {
  /** The pages the field goes on: `'all'` for every page, or a list, each a ref or an index. */
  readonly pages: 'all' | readonly (PageRef | number)[];
  /**
   * What each page gets: `'boxes'`, one more widget of the same field, or `'fields'`, a new
   * field. Left out, it follows what the field holds: `'fields'` for an image field, whose
   * mark is made on each page, and `'boxes'` for every other kind, whose value is one answer.
   */
  readonly as?: 'boxes' | 'fields';
}

/** What `repeat()` resolves. */
export interface FormRepeatResult {
  /** The fields that were made, in the pages' order; as widgets, the field as it is now. */
  readonly fields: readonly FormField[];
  /**
   * The new widgets, page by page, each page's in the field's order. A field stored as one
   * object with its widget gets a widget object of its own as it takes a second one: that
   * widget, at its new ref, comes first.
   */
  readonly widgets: readonly WidgetAnnotation[];
  /** What was left out, and why. */
  readonly dropped: readonly FormImportDrop[];
}

/** Which fields `export()` takes, each whole. Without either, every field. */
export interface FormExportSelection {
  readonly fields?: readonly FormFieldRef[];
  /** Every field with a widget on these pages, as refs or indexes. */
  readonly pages?: readonly (PageRef | number)[];
}

/** What `import()` did: the new fields, where each bundle field went, and what was left out. */
export interface FormImportResult {
  /** The new fields, in bundle order. */
  readonly fields: readonly FormField[];
  /** Each imported field's ref in the bundle, and its new ref here. */
  readonly refMap: ReadonlyArray<{ readonly from: FormFieldRef; readonly to: FormFieldRef }>;
  /** What was left out, and why, in bundle order. */
  readonly dropped: readonly FormImportDrop[];
}

/**
 * A widget: its annotation ref, or a widget as a field or a signature names
 * it (`FormWidget`). Never a field: a field can show in several places, and
 * `getWidgets(ref)` gives them all.
 */
export type WidgetAddress = AnnotationRef | FormWidget;

/** What one widget activation did: the form's own scripts ran, or the widget's action did. */
export type WidgetActivationResult =
  | { status: 'form'; result: FormCommitResult }
  | { status: 'dispatched'; result: ActionTriggerResult };

/** How a write through the document's scripts ended. */
export type FormCommitStatus = 'applied' | 'unchanged' | 'rejected' | 'failed';

/** A write through the document's keystroke, validate, calculate and format scripts, and what they asked for. */
export interface FormCommitResult {
  readonly status: FormCommitStatus;
  readonly scripted: boolean;
  readonly uiEffects: FormUiEffect[];
  readonly diagnostics: ScriptDiagnostic[];
  readonly error?: ScriptExecutionError;
}

/**
 * One request a document script made of the UI, such as an alert. `phase`
 * says who asked: `'boot'`, a script that runs when the document opens (many
 * PDF producers add a version check here that apps usually hide), or
 * `'user'`, a script a person's own action ran (a validation alert: show it).
 */
export type FormUiEffect = ScriptUiEffect & {
  phase: 'boot' | 'user';
  /**
   * What started the action the script ran in, when it ran in one: a page's
   * or the document's open action is not an open script, so the two are told
   * apart here and in `phase`.
   */
  origin?: ActionOrigin;
};

/** How `focus()` puts the cursor in a field. */
export interface FormFocusOptions {
  /** Which of the field's boxes: a radio button, or a field shown on several pages. Default: the first in Tab's order (a radio group's checked button). */
  widget?: WidgetAddress;
  /** Select a text box's text, so typing replaces it. */
  select?: boolean;
}

/** Where `focusNext()` moves the cursor. */
export interface FormFocusNextOptions {
  /** The field it goes on from. Default: the field the cursor is in, or was in last; with none, the start of the form. */
  from?: FormFieldRef;
  /** The field before, as Shift+Tab goes. */
  backward?: boolean;
  /** Only a field that is still empty, by the rule `validate()` has: a signature field with a mark drawn in it is not. */
  empty?: boolean;
  /** Only a field the form asks for a value, as `validate()` counts them: a required field, never the day of signing. */
  required?: boolean;
  /** Past the last field, start over at the first (the last, going backward). */
  wrap?: boolean;
}

// ── events ────────────────────────────────────────────────────────────────

/** A field's value changed, whoever changed it: you, the form's scripts, or another session. */
export interface FormValueChangedEvent {
  readonly field: FormField;
  readonly origin: EventOrigin;
}
/** A field was added. */
export interface FormFieldCreatedEvent {
  readonly field: FormField;
  readonly origin: EventOrigin;
}
/** A field's settings or boxes changed. */
export interface FormFieldUpdatedEvent {
  readonly field: FormField;
  readonly origin: EventOrigin;
}
/** A field was removed, with every box it had. */
export interface FormFieldDeletedEvent {
  readonly ref: FormFieldRef;
  readonly origin: EventOrigin;
}
/** The form's own validation refused a value: the field kept the one it had. */
export interface FormValidationRejectedEvent {
  readonly field: FormField;
  readonly issues: readonly ScriptDiagnostic[];
}
/**
 * The PDF asks to submit the form: the user clicked a submit button, or a script they started
 * did. Nothing was sent; sending the answers is the app's.
 */
export interface FormSubmittedEvent {
  /** The answers, by the field's full name, as the form had them when the user submitted. */
  readonly entries: readonly Readonly<FormSubmissionEntry>[];
  /**
   * The address the PDF names, or null. Whoever made the PDF wrote it, and the viewer never opens
   * it: check it before you send the answers there.
   */
  readonly url: string | null;
  readonly method: 'post' | 'get';
  /** The format the PDF asks for. The answers in `entries` are the same in each. */
  readonly format: 'fdf' | 'html' | 'xfdf' | 'pdf';
}
/** Where UI attaches to one box of a field: its page and where the box stands on it (page space). */
export interface FormWidgetAnchor {
  readonly page: PageRef;
  readonly bounds: Box;
}
/** The cursor moved into a field, to another one, or out of the fields (`field` is then `null`). */
export interface FormFocusChangedEvent {
  readonly field: FormField | null;
  /** The box the cursor is in. */
  readonly widget: AnnotationRef | null;
}
/**
 * Who fields placed with a tool are for changed: `assignment`, a group, anyone or nobody, and
 * `groupId`, the group's id, or `null` for anyone and for nobody.
 */
export interface FormDesignGroupChangedEvent {
  readonly groupId: string | null;
  /** Who fields placed with a tool are for. */
  readonly assignment: FieldAssignment;
}
/** `setGroups()` changed who the document's groups are: the groups as `listGroups()` gives them now. */
export interface FormGroupsChangedEvent {
  readonly groups: readonly FormGroup[];
}
/** The whole form was read. */
export interface FormResyncedEvent {
  readonly snapshot: FormSnapshot;
}

// ── the capability ────────────────────────────────────────────────────────

/**
 * The form plugin's public capability: the document's fields, filling them
 * in, moving form data in and out, and building the form. Widgets stay
 * annotations; this owns the fields and their values. Its settings belong to
 * the plugin, not to a document: a change reaches every open document.
 */
export interface FormCapability extends SettingsApi<FormSettings> {
  // ── reading ──
  /** Everything at once, as the engine's `list()` returns it. The same object until something changes; `null` before the first read. */
  getSnapshot(): FormSnapshot | null;
  /** Whether the form is read. */
  getStatus(): ResourceStatus;
  /** What the document has: `'none'`, `'acroform'` or `'xfa'`. */
  getFormKind(): FormKind;
  /** Every field, or the fields that match `filter`. Without a filter, the same array while nothing changes. */
  list(filter?: FormFilter): readonly FormField[];
  /** One field, or `null` when the form has no such field. */
  get(ref: FormFieldRef): FormField | null;
  /** The field a widget belongs to, or `null`. */
  getFieldForWidget(widget: WidgetAddress): FormField | null;
  /**
   * A widget's row: where it is (`page`, `rect`), how it looks and its state,
   * or `null` when no page shows it. A field's `widgets` name them.
   */
  getWidget(widget: WidgetAddress): WidgetAnnotation | null;
  /**
   * Every place a field shows: its widgets' rows, in the field's order (a
   * radio group's buttons in order). Widgets no page shows are left out, and
   * a field the form doesn't have has none. The same array while they stay
   * the same.
   */
  getWidgets(ref: FormFieldRef): readonly WidgetAnnotation[];
  /** One field's value in the shape `setValue()` takes, or `null` for a field without one. */
  getValue(ref: FormFieldRef): FormFieldValue | null;
  /**
   * Each widget on a page (its ref or its index), with its place, its look,
   * its control, its value and whether it can be filled: for drawing the
   * fields yourself. Its place is its frame (`box`), its quarter turn
   * (`rotation`) and the rect it stands in (`rect`): a control goes in the
   * frame, turned about its middle. The same array while nothing changes;
   * empty for a page that isn't in the document.
   */
  listWidgets(page: PageRef | number): readonly FormWidgetItem[];
  /** The widget under a point on a page, with its field, its place and whether it's an image box, or `null`. */
  getWidgetAt(page: PageRef | number, point: { x: number; y: number }): WidgetHit | null;
  /**
   * The field whose widgets are selected (in design mode): one widget, or several of the same
   * field, such as a radio group's buttons. `null` otherwise.
   */
  getSelectedField(): FormField | null;
  /**
   * Every field with a selected widget (in design mode), in the selection's order, each once.
   * The same array while nothing changes.
   */
  listSelectedFields(): readonly FormField[];
  /** The field the cursor is in, or `null`. */
  getFocusedField(): FormField | null;
  /**
   * The document's groups: the ones `setGroups()` named, in that order, then
   * the other groups the form's fields are in. Each has its label (`null`
   * where the app gave none) and the color its fields show in: the app's,
   * else one of eight by the group's place in this list. The same array
   * while nothing changes.
   */
  listGroups(): readonly FormGroup[];
  /**
   * The group that fields placed with a tool go in (in design mode), or
   * `null`, where it starts, when it names none: also while they are for
   * anyone (`getDesignAssignment()`).
   */
  getDesignGroup(): string | null;
  /**
   * Who fields placed with a tool are for (in design mode): a group, anyone,
   * or nobody, `{ kind: 'unassigned' }`, where it starts.
   */
  getDesignAssignment(): FieldAssignment;
  /**
   * Whether the form is being designed now: the active tool is one of the
   * form's design tools (it carries `form-design`: `form-edit`, every field
   * tool, and a tool of the app's that carries it), the user may design
   * (`canDesign()`), and the annotation plugin is there. The fields are then
   * boxes to select, move and resize, and none takes input.
   */
  isDesigning(): boolean;
  /**
   * Every purpose the plugin knows ({@link WELL_KNOWN_PURPOSES}), each with its label in the
   * viewer's language. The same array while nothing changes.
   */
  listPurposes(): readonly FormPurpose[];
  /**
   * A field's settings, described for a settings panel, which writes them
   * with `update()`; `null` for a field the form doesn't have. Every setting
   * `update()` takes but scripts and `mappingName`.
   */
  getFieldSettings(field: FormFieldRef): FormFieldSettings | null;
  /**
   * Check the required fields of yours, at once, from what the form shows:
   * `required` lists them in page order, the ones you may fill in and the
   * signature fields you may sign, and `missing` the empty ones among them.
   * A field is filled in when it has text, one of its boxes is on, something
   * is selected, it has a picture (an image field), or, for a signature
   * field, it is signed or a mark is drawn in it. Another signer's fields are
   * theirs, and a field a signature locked is no longer anyone's to fill in,
   * so it leaves both lists. The day of signing (the purpose `date-signed`)
   * is never listed: nobody types it, so nobody is asked for it.
   */
  validate(): FormValidation;
  /**
   * Check the whole form before it is submitted, without writing: what
   * `validate()` returns, and `invalid`, each field of yours whose value one
   * of its own rules refuses, with what the rule says. A field's rules are
   * its keystroke and validate scripts, run on the value it holds as entering
   * that value would run them, whatever the `validation` setting says; without
   * JavaScript (`actionsPlugin({ javascript })`), a date or a time is checked
   * against its field's `format`, and nothing else is. An empty field breaks
   * no rule, and the day of signing is never listed. `valid` is `true` when
   * `missing` and `invalid` are both empty. It takes its turn after the values
   * on their way, and its whole answer is of the form as it shows then. It
   * changes no value, runs no calculation or format script, raises no alert
   * and fires no event. The scripts run in an engine started for the check
   * and thrown away after it, with the document's own scripts run afresh and
   * the fields checked in page order: the form's scripts are as they were,
   * and every check starts with the scripts' own variables as a fresh open
   * leaves them, so what a script changed in one earlier in the session, in
   * an edit or in another check, isn't there for it. A rule that reads the
   * clock can still answer differently later. A form that could not be read,
   * or whose last read failed, is read again and never called valid: rejects
   * with that read's error, `permission-denied` without `doc.forms.read`,
   * `operation-failed` when a script can't run to its end,
   * `operation-cancelled`.
   */
  validateValues(options?: OperationOptions): Promise<FormValuesValidation>;
  /** Every value, keyed by full name, as plain data. Fields without a value are left out. */
  exportValues(): Readonly<Record<string, FormPlainValue>>;

  // ── filling ──
  /**
   * Put the cursor in a field: bring its box into view, on whatever page it is, and focus its
   * control, at once when its page is on screen, else as soon as the page comes in. `false` for a
   * field the user can't fill in, a box that doesn't show, or one off screen with no Stage to bring
   * it in.
   */
  focus(ref: FormFieldRef, options?: FormFocusOptions): boolean;
  /**
   * Move the cursor to the next field, as Tab does: in the document's order, from page to page,
   * skipping the fields the user can't fill in, a radio group being one stop. `false` when there's
   * no such field: Tab then leaves the form.
   */
  focusNext(options?: FormFocusNextOptions): boolean;
  /**
   * Fill in a field with `{ value }`, `{ checked }` or `{ selectedValues }`,
   * running the form's checks and scripts when the `validation` setting says
   * so. Fires `onValueChanged`, or `onValidationRejected` when the form
   * refuses the value. Rejects `permission-denied` for a field you may not
   * fill in (`canFill`), `not-found`, `invalid-input` for a value the field
   * can't take, `operation-cancelled`.
   */
  setValue(
    ref: FormFieldRef,
    value: FormFieldValue,
    options?: OperationOptions,
  ): Promise<FormSetValueResult>;
  /**
   * Put a picture into an image field, `{ source }`: a PNG, a JPEG or a one-page PDF, as a
   * stamp's source. `null` takes it out. It is filling in, with the right `setValue()` takes
   * (`canFill`), and one change with one step to undo: the box says it holds a picture at once
   * (`empty` is `false`), and shows it once the engine has drawn it. Fires `onFieldUpdated`.
   * Resolves the field as it is now. Rejects `permission-denied` for a field you may not fill in,
   * `invalid-input` for a field that is no image field (a push button whose `takesImage` is
   * `false` among them: one that only shows a picture is a button) or a source that is no
   * picture, `not-found`, `operation-cancelled`. Cancelled while its picture loads, it writes
   * nothing.
   */
  setButtonImage(
    ref: FormFieldRef,
    image: { readonly source: BinarySource } | null,
    options?: OperationOptions,
  ): Promise<FormFieldResult>;
  /**
   * Fill in several fields, in order; one that fails, such as a field you may
   * not fill in, doesn't stop the rest.
   */
  setValues(
    entries: readonly { readonly ref: FormFieldRef; readonly value: FormFieldValue }[],
    options?: OperationOptions,
  ): Promise<BatchResult<FormFieldRef, FormFieldRef>>;
  /**
   * Fill in fields by full name from plain values (as `exportValues()` gives
   * them). A name the form doesn't have, a field you may not fill in, or a
   * value its field can't take, is skipped; the rest still land.
   */
  importValues(
    values: Readonly<Record<string, FormPlainValue>>,
    options?: OperationOptions,
  ): Promise<BatchResult<FormFieldRef, string>>;
  /**
   * Fill in the session's own empty fields whose purpose the app has a value for, as one change
   * and one step to undo: a name, an email address, an organization and a job title from the
   * session's identity, and for `date-signed` today's date (`ctx.clock`'s day, in the field's
   * date pattern, else `yyyy-mm-dd`), into a text field or a dropdown. A field the session may
   * not fill in is left out, one that has a value is skipped (`'filled'`), so is one whose
   * purpose has no value now (`'no-value'`), and so is one anyone fills in (`'for-anyone'`):
   * those values are one signer's. A read-only field is filled in: the flag stops people, not
   * code. Fires `onValueChanged` per field.
   */
  prefill(options?: OperationOptions): Promise<FormPrefillResult>;
  /**
   * Put back each field's default, for the fields you pass, or every field
   * you may fill in, then run the form's calculations. Fires
   * `onValueChanged` per changed field. Rejects `permission-denied` when you
   * pass a field you may not fill in.
   */
  reset(refs?: readonly FormFieldRef[], options?: OperationOptions): Promise<FormResetResult>;
  /** Do what a click on a widget does, such as running a button's action. Rejects `not-found` for a widget of no field. */
  activateWidget(
    widget: AnnotationRef,
    options?: OperationOptions,
  ): Promise<WidgetActivationResult>;

  // ── moving fields ──
  /**
   * Take fields out as a bundle: each whole, with its widgets, value,
   * scripts and actions. Every field, the ones named, or the ones on some
   * pages. Waits for pending writes first. Rejects `permission-denied`
   * without `doc.forms.read` or `doc.download`.
   */
  export(selection?: FormExportSelection, options?: OperationOptions): Promise<FormBundle>;
  /**
   * Copy a bundle's fields into this document, as one change and one step to
   * undo: their widgets on the same pages (or `options.pages`), their values,
   * and their place in the calculation order. `history: false` keeps it out
   * of undo and redo, for what your app adds by itself. A field whose name is
   * taken is left out, as are scripts, submits and links without
   * `doc.forms.script`. Fires `onFieldCreated` per field. Rejects
   * `permission-denied` without `doc.forms.modify` (and, for the default
   * `attribution: 'restore'`, `doc.forms.import`).
   */
  import(
    bundle: FormBundle,
    options?: FormImportOptions & OperationOptions & HistoryOptions,
  ): Promise<FormImportResult>;
  /** Read the whole form again; fires `onResynced`. */
  refresh(options?: OperationOptions): Promise<void>;

  // ── building ──
  /**
   * Add a field with a widget for each place it shows, with every setting the
   * engine takes. Fires `onFieldCreated`. Rejects `permission-denied` without
   * `doc.forms.modify`, or without `doc.forms.script` when the field or a
   * widget gets a script, a submit or a link; `invalid-input` (a name that's
   * taken, a radio button without its export value).
   */
  create(draft: FormFieldDraft, options?: OperationOptions): Promise<FormFieldResult>;
  /**
   * Show a field in one more place: a new widget, placed and styled as `create()`'s
   * `widgets` take them, every part optional. It looks like the field's last widget unless
   * you say otherwise. A radio group's new button gets the next free `Choice<n>` as its
   * value, and a checkbox's new box the field's own, so the boxes check together. Without a
   * `rect` it goes next in line after the field's widgets on the page (`page`, else the last
   * widget's): below them while they stand in a column, beside them while they stand in a
   * row, the same size and the same step; where that leaves the page, a new column (or row)
   * beside them. Fires `onFieldUpdated`. Rejects `permission-denied` without
   * `doc.forms.modify`, `not-found` for a field the form doesn't have.
   */
  addWidget(
    ref: FormFieldRef,
    placement?: Partial<WidgetPlacement>,
    options?: OperationOptions,
  ): Promise<FormWidgetAddResult>;
  /**
   * Copy whole fields: each a new field with its original's settings, scripts, default value
   * and widgets, named after it with the next free number (`email` becomes `email_2`). A
   * radio group's copy keeps its buttons' values. A copy has no value unless
   * `options.values` is true, and a signature never comes along. The copies show at once,
   * it is one step to undo, and it resolves the new fields, their widgets and what was left
   * out. Fires `onFieldCreated` for each. Rejects `permission-denied` without
   * `doc.forms.modify`, `not-found` for a field the form doesn't have.
   */
  duplicate(
    fields: readonly FormFieldRef[],
    options?: FormDuplicateOptions & OperationOptions,
  ): Promise<FormDuplicateResult>;
  /**
   * Copy widgets, as Duplicate does in a form designer. A radio button's copy is another
   * button of its group, with the next free `Choice<n>` as its value. Any other widget's
   * copy is a new field, as `duplicate()` makes one, and widgets of one field copied
   * together become one new field. The copies show at once, it is one step to undo, and it
   * resolves the fields made or changed, the new widgets in the order of the widgets given,
   * and what was left out. Rejects `permission-denied` without `doc.forms.modify`,
   * `not-found` for a widget the form doesn't show.
   */
  duplicateWidgets(
    widgets: readonly AnnotationRef[],
    options?: FormDuplicateOptions & OperationOptions,
  ): Promise<FormDuplicateResult>;
  /**
   * Show a field at the same place on more pages, `options.pages`: what it shows on the
   * page of its first widget, on each of them. A place is measured from the top-left corner
   * of its page as the page is shown, so on a page turned another way a copy stands where
   * its original is seen and reads the same way; one past the edge of a smaller page is
   * moved in to stand on it. What a page gets is `options.as`, else what the field holds:
   *
   * - `'boxes'`: one more widget of the same field, with the look, the flags and the actions
   *   of the one it repeats, so every page shows the field's one value. A page the field
   *   already shows on is left as it is. A radio group's buttons on the other pages go on
   *   and off with the ones they repeat: the group is told to (`radiosInUnison`). Fires
   *   `onFieldUpdated` once, for the field.
   * - `'fields'`: a new field, as `duplicate()` makes one: named after the original, with
   *   its settings and scripts, empty. Its own page gets none. Fires `onFieldCreated` for
   *   each.
   *
   * It is the engine's `doc.forms.repeat()`: one write whatever the number of pages, and
   * one step to undo. The copies show when the engine answers. It resolves the fields made,
   * or the field as it is now, the new widgets and what was left out; with no page to go on,
   * nothing changes. Rejects `permission-denied` without `doc.forms.modify`,
   * `invalid-input` for a field that isn't repeated (`canRepeat`) and for more pages than
   * the engine takes in one call (`details.limit` is `'pages'`), `not-found` for a field or
   * a page the document doesn't have, `unsupported` against a server older than the verb.
   * Nothing changes when it rejects.
   */
  repeat(
    ref: FormFieldRef,
    options: FormRepeatOptions & OperationOptions,
  ): Promise<FormRepeatResult>;
  /**
   * Say who this document's groups are, for the people who look at it: the
   * whole list, and an empty one clears it. A field's group is an id in the
   * PDF; its name and its color are the app's, and never written there. The
   * first entry of an id is the group. Fires `onGroupsChanged`; the same
   * list again changes nothing.
   */
  setGroups(groups: readonly FormGroupInput[]): void;
  /**
   * Say who the next fields are for: a field placed with a tool goes into
   * this group. With `null` it names none, and the field is in no group. The
   * same as `setDesignAssignment()` with `{ kind: 'group', groupId }`, or
   * with `{ kind: 'unassigned' }` for `null`. Fires `onDesignGroupChanged`.
   * Throws `permission-denied` for a group the user may not put a field in
   * (`canSetGroup`).
   */
  setDesignGroup(groupId: string | null): void;
  /**
   * Say who the next fields are for: a field placed with a tool gets this
   * assignment, a group (`{ kind: 'group', groupId }`), anyone
   * (`{ kind: 'anyone' }`: every signer may fill it in), or nobody
   * (`{ kind: 'unassigned' }`). The signature tool and the Date signed tool
   * place nothing while it is anyone: a signature field and the day of
   * signing are one signer's. Fires
   * `onDesignGroupChanged`. Throws `permission-denied` for an assignment the
   * user may not give (`canAssign`).
   */
  setDesignAssignment(assignment: FieldAssignment): void;
  /**
   * Put fields in a group, or with `null` take them out of theirs, in one
   * step to undo: the same as `assign()` with `{ kind: 'group', groupId }`,
   * or `{ kind: 'unassigned' }` for `null`, so one anyone fills in is no
   * longer such a field. Fires `onFieldUpdated` for each field it changes,
   * and resolves the fields as they are now, in the order given. Rejects
   * `permission-denied` without `doc.forms.modify` or for a group the user
   * may not put a field in (`canSetGroup`; taking a field out of its group
   * needs no more than `doc.forms.modify`), `not-found` for a field the form
   * doesn't have.
   */
  moveToGroup(
    fields: readonly FormFieldRef[],
    groupId: string | null,
    options?: OperationOptions,
  ): Promise<FormGroupMoveResult>;
  /**
   * Say who fields are for, in one step to undo: each field that isn't
   * already gets `assignment`, a group, anyone or nobody. Fires
   * `onFieldUpdated` for each, and resolves the fields as they are now, in
   * the order given. Rejects `permission-denied` for an assignment the user
   * may not give (`canAssign`), `invalid-input` for anyone on a signature
   * field, which one signer signs, `not-found` for a field the form doesn't
   * have. Nothing changes when it rejects.
   */
  assign(
    fields: readonly FormFieldRef[],
    assignment: FieldAssignment,
    options?: OperationOptions,
  ): Promise<FormGroupMoveResult>;
  /** Change a field's settings: pass only what changes. Fires `onFieldUpdated`. Rejects like `create()`. */
  update(
    ref: FormFieldRef,
    patch: FormFieldPatch,
    options?: OperationOptions,
  ): Promise<FormFieldResult>;
  /** Remove a field and every widget it has. Fires `onFieldDeleted`. Rejects `permission-denied` without `doc.forms.modify`, `not-found`. */
  delete(ref: FormFieldRef, options?: OperationOptions): Promise<void>;
  /**
   * Take one widget out of a field that shows in several places: it stays on
   * its page, in no field (`deleteWidget()` takes it off the page). Fires
   * `onFieldUpdated`. Rejects `permission-denied` without `doc.forms.modify`.
   */
  removeWidget(
    ref: FormFieldRef,
    widget: AnnotationRef,
    options?: OperationOptions,
  ): Promise<FormFieldResult>;
  /**
   * Change one widget's place or look: pass only what changes. Its field
   * keeps its value and settings. Rejects `permission-denied` without
   * `doc.forms.modify`, `invalid-input` for what the widget doesn't take (a
   * check style on a text field's widget).
   */
  updateWidget(
    widget: AnnotationRef,
    patch: WidgetPatch,
    options?: OperationOptions,
  ): Promise<{ readonly widget: WidgetAnnotation }>;
  /**
   * Delete a widget: it leaves its page, and its field when it has one, and
   * resolves that field as it is now (`null` for a widget in no field). Fires
   * `onFieldUpdated` when it had a field. A field shown in one place is
   * deleted with `delete()`. Rejects `permission-denied` without
   * `doc.forms.modify`.
   */
  deleteWidget(
    widget: AnnotationRef,
    options?: OperationOptions,
  ): Promise<{ readonly field: FormField | null }>;
  /**
   * Change the order the fields' calculate scripts run in: the fields go
   * together, in the order given, to `position`, next to a neighbour or at
   * `'start'` / `'end'`. A field is in the order while it has a calculate
   * script. Resolves the whole new order. Rejects `permission-denied`
   * without `doc.forms.modify`, `not-found` for a field not in the order.
   */
  reorderCalculations(
    fields: FormFieldRef[],
    position: FieldPosition,
    options?: OperationOptions,
  ): Promise<{ readonly calculationOrder: readonly FormFieldRef[] }>;
  /**
   * Fix a form other PDF apps read differently, such as fields missing from
   * the form's list, and resolve what was fixed. Waits for the form read. On success
   * `onResynced` fires and `list()` shows the repaired fields. A failed read
   * leaves `getStatus()` at `'error'`. Retry with `refresh()`. A failed read,
   * close or cancellation after repair preserves the counts.
   * Rejects `permission-denied` without
   * `doc.forms.modify`.
   */
  repair(options?: FormRepairOptions & OperationOptions): Promise<FormRepairResult>;

  // ── permissions ──
  /** Whether reading the form is allowed: `doc.forms.read`. */
  canRead(): boolean;
  /**
   * Whether filling in this field is allowed: `doc.forms.fill`, or a
   * `fields:fill` permission for the field's group; any of them for a field
   * anyone fills in. `false` for a field the form doesn't have, and for one a
   * signed signature locked (its `lockedBy`), which the engine refuses to
   * change unless it runs with `signedDocumentPolicy: 'permit'`.
   */
  canFill(field: FormFieldRef): boolean;
  /** Whether adding, changing and removing fields is allowed: `doc.forms.modify`. */
  canDesign(): boolean;
  /**
   * Whether `repeat()` takes this field: `doc.forms.modify`, and the field shows on a page
   * and is no signature field, which a signer signs once. `false` for a field the form
   * doesn't have.
   */
  canRepeat(ref: FormFieldRef): boolean;
  /**
   * Whether the user may put a field in this group, with `create()`,
   * `update()` or a tool: `doc.forms.modify`, and the group is the user's
   * own or one a `fields:set-group` permission names.
   */
  canSetGroup(groupId: string): boolean;
  /**
   * Whether the user may give a field this assignment, with `create()`,
   * `update()`, `assign()` or a tool: a group as `canSetGroup()` says;
   * anyone with `doc.forms.modify` and the right to put a field in every
   * group (`fields:set-group:all`), since every group's signers then fill it
   * in; nobody with `doc.forms.modify`.
   */
  canAssign(assignment: FieldAssignment): boolean;
  /**
   * Whether an import may restore who created and filled in the fields it
   * brings, instead of naming the importing user: `doc.forms.import`.
   */
  canRestoreAttribution(): boolean;
  /**
   * Whether scripts, submit buttons and links may be written into fields and
   * their widgets: `doc.forms.script`. Running a form's scripts never needs it.
   */
  canWriteScripts(): boolean;

  // ── events ──
  /** A field's value changed, whoever changed it. */
  readonly onValueChanged: EventHook<FormValueChangedEvent>;
  /** A field was added. */
  readonly onFieldCreated: EventHook<FormFieldCreatedEvent>;
  /** A field's settings or widgets changed. */
  readonly onFieldUpdated: EventHook<FormFieldUpdatedEvent>;
  /** A field was removed. */
  readonly onFieldDeleted: EventHook<FormFieldDeletedEvent>;
  /** The form's own validation refused a value. */
  readonly onValidationRejected: EventHook<FormValidationRejectedEvent>;
  /**
   * The user submitted the form, with a button or a script in the PDF: its answers. Needs the
   * actions plugin, whose `policy` says which submits get here (a click, by default).
   */
  readonly onSubmitted: EventHook<FormSubmittedEvent>;
  /** The whole form was read, as when it opens, after `refresh()` or a repair. */
  readonly onResynced: EventHook<FormResyncedEvent>;
  /** The cursor moved into a field, to another one, or out of the fields. */
  readonly onFocusChanged: EventHook<FormFocusChangedEvent>;
  /** Who fields placed with a tool are for changed: a group, anyone or nobody. */
  readonly onDesignGroupChanged: EventHook<FormDesignGroupChangedEvent>;
  /** `setGroups()` changed who the document's groups are. */
  readonly onGroupsChanged: EventHook<FormGroupsChangedEvent>;
}
