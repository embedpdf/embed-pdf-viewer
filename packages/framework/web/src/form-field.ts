/**
 * What every framework's form layer shares: the colors the viewer draws a
 * field with, a field's text look as CSS, the widget's PDF events from DOM
 * events, the toggle and text-field policies, and the optimistic selection of
 * a list box. A framework adapter keeps the markup (a positioned box per
 * widget with a native control inside) and its bindings. The form plugin's
 * types are mirrored structurally, so this package stays free of EmbedPDF
 * imports.
 */
import type { PixelRect } from './page-pixels';
import { EPDF_VARIABLES, mixAccent, paint, paintSetting } from './theme';

// ── colors and looks ─────────────────────────────────────────────────────────

/** The form settings the colors read: the structural twin of the form plugin's `focus` and `fields`. */
export interface FormColorSettings {
  readonly focus: { readonly color: string | null };
  readonly fields: {
    readonly border: string | null;
    readonly background: string;
    readonly color: string;
    /** The edge of a required field that is still empty; `null`, or left out, for none. */
    readonly required?: string | null;
  };
}

/** The colors the viewer draws fields with, each its `--epdf-form-*` variable first, then the setting. */
export interface FormColors {
  /** The focus ring around the field being filled in. */
  readonly focus: string;
  /** The edge of a field without a border of its own. */
  readonly border: string;
  /** Inside a field without a background of its own, while it's filled in. */
  readonly background: string;
  /** The text of a field without a color of its own. */
  readonly text: string;
  /**
   * The edge of a required field that is still empty ({@link requiredEdgeOf}); `null`, or left
   * out, while the form's `fields.required` gives no color: no field then shows such an edge.
   */
  readonly required?: string | null;
}

/**
 * The form settings as colors: an unset focus color is the accent, an unset edge the accent at
 * 55%, and an unset `fields.required` no color at all, which its CSS variable doesn't change.
 */
export function formColorsOf(settings: FormColorSettings, accent: string): FormColors {
  const required = settings.fields.required ?? null;
  return {
    focus: paint('form-focus', settings.focus.color ?? accent),
    border: paint(
      'form-field-border',
      settings.fields.border ?? mixAccent('form-field-border', accent),
    ),
    background: paint('form-field-background', settings.fields.background),
    text: paint('form-field-color', settings.fields.color),
    required: required === null ? null : paint('form-field-required', required),
  };
}

/**
 * What a box says about being asked for: the structural twin of the form plugin's `yours`,
 * `required` and `empty` on a box.
 */
export interface FieldAsked {
  /** The form plugin's `yours`: left out, the box counts as the user's. */
  readonly yours?: boolean;
  /** The form asks for a value. */
  readonly required?: boolean;
  /** The field holds nothing yet. */
  readonly empty?: boolean;
}

/**
 * The edge of a required field that is still empty, a CSS color: the form's `fields.required`
 * (`colors.required`, with `--epdf-form-field-required` first) on a box that is the user's
 * (`yours`), `required` and `empty`. `null` for any other box, and while the setting gives no
 * color. It takes the place of the box's own edge, in its tint or in `fields.border`, until the
 * field holds something.
 */
export function requiredEdgeOf(
  widget: FieldAsked,
  colors: Pick<FormColors, 'required'>,
): string | null {
  const color = colors.required ?? null;
  return color !== null && widget.yours !== false && widget.required && widget.empty ? color : null;
}

/**
 * A control's `aria-required` for a field the form asks for a value (the form plugin's
 * `required`), on a control whose role has the state: a text box, a checkbox, a dropdown, a
 * list. Nothing for a field that isn't required. An attribute object, as
 * {@link ariaDescriptionOf} is.
 */
export function ariaRequiredOf(required: boolean): { 'aria-required'?: true } {
  return required ? { 'aria-required': true } : {};
}

/**
 * Whether the control of a checkbox or a radio button says its field is required
 * (`aria-required`). A checkbox does. A radio button doesn't: the state is a radio group's, not
 * a button's, and a field's buttons stand apart on the page with no element around them, so
 * the layer has no group to say it on.
 */
export function toggleSaysRequired(toggle: {
  readonly kind: 'checkbox' | 'radio';
  readonly required: boolean;
}): boolean {
  return toggle.required && toggle.kind === 'checkbox';
}

/**
 * A field's tint: its group's color, any CSS color (a `var()` of the app's
 * included), the form's `fields.anyoneTintColor` for a field anyone fills in,
 * or its `fields.tintColor` for a field in no group, and how strongly it
 * shows, from 0 to 1. The structural twin of the form plugin's `accent` on a
 * box and the annotation plugin's on a lent record.
 */
export interface FieldAccent {
  readonly color: string;
  readonly strength: number;
  /**
   * The setting the color is the value of, by its path (`'form.fields.tintColor'`,
   * `'form.fields.anyoneTintColor'`): that setting's CSS variable wins over the color. Left
   * out for a group's color, which is no setting.
   */
  readonly setting?: string;
}

/** A group's color as a field shows it: what fills its box, and its edge. */
export type FieldTint = {
  /** The color mixed with transparent, as strong as the tint says. */
  fill: string;
  /** The color itself. */
  edge: string;
};

/**
 * A field's tint as it shows: a fill of the accent's color, as strong as it
 * says, and an edge of the color itself. `--epdf-form-field-tint` wins over
 * the strength of the fill. A color that is a setting's value (`setting`) gives
 * way to that setting's CSS variable: `--epdf-form-field-anyone-tint-color` for
 * a field anyone fills in, `--epdf-form-field-tint-color` for a field in no
 * group. No field has an accent while the form's `fields.tint` setting is 0,
 * which is what turns the colors off.
 */
export function fieldTintOf(accent: FieldAccent): FieldTint {
  const strength = paint('form-field-tint', accent.strength);
  const color = paintSetting(accent.setting, accent.color);
  return {
    fill: `color-mix(in srgb, ${color} calc(${strength} * 100%), transparent)`,
    edge: color,
  };
}

/**
 * The style of a lent record's accent (the annotation plugin's
 * `RenderItem.accent`: a form field's group's color in design mode), filling
 * the record's frame above its own drawing: the same fill and edge a field
 * shows while it's filled in.
 */
export type RecordAccentStyle = {
  position: 'absolute';
  inset: '0';
  boxSizing: 'border-box';
  background: string;
  boxShadow: string;
  pointerEvents: 'none';
};

/**
 * The edge a lent record shows when it has no border of its own and no accent (the annotation
 * plugin's `RenderItem.outline`: a form field in design mode), so a field with no look shows: a
 * CSS color, or `null` for the form's own edge, the accent at 55%. The structural twin of the
 * annotation plugin's on a lent record.
 */
export interface FieldOutline {
  readonly color: string | null;
}

/** The style of a lent record's outline: an edge around its frame, out of the pointer's way. */
export type RecordOutlineStyle = {
  position: 'absolute';
  inset: '0';
  boxSizing: 'border-box';
  boxShadow: string;
  pointerEvents: 'none';
};

/**
 * {@link RecordOutlineStyle} for an outline: the edge a field without a border of its own shows
 * while it's filled in (`fields.border`, `--epdf-form-field-border`), with `accent` the viewer's.
 */
export function recordOutlineStyleOf(outline: FieldOutline, accent: string): RecordOutlineStyle {
  const color = paint('form-field-border', outline.color ?? mixAccent('form-field-border', accent));
  return {
    position: 'absolute',
    inset: '0',
    boxSizing: 'border-box',
    boxShadow: `inset 0 0 0 1px ${color}`,
    pointerEvents: 'none',
  };
}

/** {@link RecordAccentStyle} for an accent. */
export function recordAccentStyleOf(accent: FieldAccent): RecordAccentStyle {
  const tint = fieldTintOf(accent);
  return {
    position: 'absolute',
    inset: '0',
    boxSizing: 'border-box',
    background: tint.fill,
    boxShadow: `inset 0 0 0 1px ${tint.edge}`,
    pointerEvents: 'none',
  };
}

/** How a widget looks in the PDF: the structural twin of the form plugin's `FormWidgetLook`. */
export interface FieldLook {
  readonly border: string | null;
  /** In page points. */
  readonly borderWidth: number;
  readonly borderStyle: string;
  readonly background: string | null;
  readonly color: string | null;
  /** The font the field names (a standard font such as `'helvetica-bold'`, or another), or `null`. */
  readonly fontFamily: string | null;
  /** In page points; `0` or `null` fits the text to the box. */
  readonly fontSize: number | null;
  readonly textAlign: 'left' | 'center' | 'right';
}

// The style records below are type aliases, not interfaces: an object type
// alias fits a framework's style type with an index signature for custom
// properties (Vue's `CSSProperties`), which an interface never does.

/** A font as CSS, as the form plugin gives a widget's (`getWidgetFontCss`). */
export type CssFont = {
  fontFamily: string;
  fontWeight: number;
  fontStyle: 'normal' | 'italic';
};

/**
 * A field's text as CSS: its size, alignment and colors, the settings where it has none. Its
 * font is the engine's, which the form plugin gives (a text field's editor layout, a widget's
 * font), never one read off the font's name.
 */
export type FieldTextStyle = {
  /** In pixels, with its unit. */
  fontSize: string;
  textAlign: 'left' | 'center' | 'right';
  color: string;
  background: string;
};

/** Pixels per page point where the widget is drawn. */
export const scaleOf = (field: { box: { width: number } }, frame: PixelRect): number =>
  field.box.width > 0 ? frame.width / field.box.width : 1;

/** A text field as the layer's editor shows it while focused, in the field's own font. */
export type TextFieldStyle = FieldTextStyle & {
  /** A comb field's spacing (its box split into `maxLength` cells), in pixels with its unit. */
  letterSpacing?: string;
};

/**
 * The size of a text field's text in pixels at `frame`. A font size of 0 means "fit the box" in
 * PDF: the box height for one line, Acrobat's 12 pt for several.
 */
export function textFieldFontPxOf(
  field: { box: { width: number }; look: FieldLook; multiline: boolean },
  frame: PixelRect,
): number {
  const scale = scaleOf(field, frame);
  return field.look.fontSize
    ? field.look.fontSize * scale
    : field.multiline
      ? 12 * scale
      : Math.max(6, frame.height * 0.72);
}

/**
 * A text field's editor style at `frame`, with its lengths `legible` times bigger for an editor
 * laid out at a legible size (`legible-text.ts`).
 */
export function textFieldStyleOf(
  field: {
    box: { width: number };
    look: FieldLook;
    multiline: boolean;
    comb: boolean;
    maxLength: number | null;
  },
  frame: PixelRect,
  colors: FormColors,
  legible = 1,
): TextFieldStyle {
  return {
    fontSize: `${textFieldFontPxOf(field, frame) * legible}px`,
    textAlign: field.look.textAlign,
    color: field.look.color ?? colors.text,
    background: field.look.background ?? colors.background,
    ...(field.comb && field.maxLength
      ? { letterSpacing: `${(frame.width / field.maxLength / 2) * legible}px` }
      : {}),
  };
}

/** A list box as the layer draws it: the field's text look in its font, and its border. */
export type ListBoxStyle = FieldTextStyle &
  Partial<CssFont> & {
    /** In pixels, with its unit; never thinner than one pixel. */
    borderWidth: string;
    borderStyle: 'solid' | 'dashed';
    borderColor: string;
  };

/**
 * A list box's style: the field's own look, the settings where it has none (12 pt for a fitted
 * size), in `font`, the widget's font as the form plugin gives it (`null` while it has none).
 * A field with an `accent` (its group's color, and how strongly it shows) shows it over its
 * background and as its border. A required one that is still empty has its border in the
 * `fields.required` color ({@link requiredEdgeOf}).
 */
export function listBoxStyleOf(
  field: { box: { width: number }; look: FieldLook; accent?: FieldAccent | null } & FieldAsked,
  frame: PixelRect,
  colors: FormColors,
  font: CssFont | null = null,
): ListBoxStyle {
  const scale = scaleOf(field, frame);
  const background = field.look.background ?? colors.background;
  // The list draws its own background and border, so its group's color goes into both.
  const tint = field.accent ? fieldTintOf(field.accent) : null;
  const required = requiredEdgeOf(field, colors);
  return {
    ...(font
      ? { fontFamily: font.fontFamily, fontWeight: font.fontWeight, fontStyle: font.fontStyle }
      : {}),
    fontSize: `${(field.look.fontSize || 12) * scale}px`,
    textAlign: field.look.textAlign,
    color: field.look.color ?? colors.text,
    background: tint ? `linear-gradient(${tint.fill}, ${tint.fill}), ${background}` : background,
    borderWidth: `${Math.max(1, field.look.borderWidth * scale)}px`,
    borderStyle: field.look.borderStyle === 'dashed' ? 'dashed' : 'solid',
    borderColor: required ?? (tint ? tint.edge : (field.look.border ?? colors.border)),
  };
}

// ── what an empty field shows, and what the browser may offer ────────────────

/**
 * What a lent field shows while it is empty: the words, and their color, a CSS color (the form's
 * `fields.placeholder` setting). The structural twin of the annotation plugin's on a lent record.
 */
export interface FieldPlaceholder {
  readonly text: string;
  readonly color: string;
  /** Where the words sit across the box; left out, where the record aligns its text. */
  readonly align?: 'left' | 'center' | 'right';
}

/**
 * A control's `aria-description` for a field's hint (the form plugin's `hint`): what a screen
 * reader hears about it besides its name. Nothing for a field without one. An attribute object,
 * since not every framework's element types list it yet.
 */
export function ariaDescriptionOf(hint: string | null): { 'aria-description'?: string } {
  return hint === null ? {} : { 'aria-description': hint };
}

/**
 * A placeholder as a box shows it: a line of text over the field's picture, out of the pointer's
 * way. It sits on a side of the screen and reads by its own words, whatever the direction of the
 * page it is drawn in.
 */
export type FieldPlaceholderStyle = {
  position: 'absolute';
  inset: '0';
  boxSizing: 'border-box';
  display: 'block';
  /** The side of the box the words sit on: a side of the screen, in any writing direction. */
  textAlign: 'left' | 'center' | 'right';
  /** In pixels, with its unit. */
  padding: string;
  overflow: 'hidden';
  whiteSpace: 'nowrap';
  color: string;
  /** In pixels, with its unit. */
  fontSize: string;
  // The layer draws in the page, so the page's own text rules are pinned where they would show.
  /**
   * One line is as tall as its box, in pixels with their unit, so it sits in the middle; a box
   * for several lines starts at the top, with lines of `1.2`.
   */
  lineHeight: string;
  /** The page's direction never reaches the words. */
  direction: 'ltr';
  /** The words read in the direction of their own first strong character, left to right with none. */
  unicodeBidi: 'plaintext';
  fontStyle: 'normal';
  fontWeight: '400';
  letterSpacing: 'normal';
  textTransform: 'none';
  pointerEvents: 'none';
  userSelect: 'none';
};

/** {@link FieldPlaceholderStyle} for text of `fontSize` points in a frame `height` pixels tall. */
function placeholderStyle(
  text: {
    readonly fontSize: number | null;
    readonly textAlign: 'left' | 'center' | 'right';
    readonly multiline: boolean;
  },
  height: number,
  scale: number,
  color: string | undefined,
): FieldPlaceholderStyle {
  // The field's own size, 12 pt for one that fits its box, never taller than the box has room for.
  const size = Math.min((text.fontSize || 12) * scale, height * 0.7);
  return {
    position: 'absolute',
    inset: '0',
    boxSizing: 'border-box',
    // A block, so the words are its own paragraph: `unicode-bidi: plaintext` reads a block's text
    // by its first strong character, and it does not reach the text of a flex box, which is in a
    // box of its own (Firefox reads that one by `direction`). The side is `text-align`, which
    // names a side of the screen where a flex box's start and end follow the page's direction.
    display: 'block',
    textAlign: text.textAlign,
    padding: text.multiline ? `${2 * scale}px` : `0 ${2 * scale}px`,
    overflow: 'hidden',
    whiteSpace: 'nowrap',
    color: paint(
      'form-field-placeholder',
      color ?? EPDF_VARIABLES['form-field-placeholder'].default,
    ),
    fontSize: `${size}px`,
    // One line as tall as the box it fills is in its middle.
    lineHeight: text.multiline ? '1.2' : `${height}px`,
    direction: 'ltr',
    unicodeBidi: 'plaintext',
    fontStyle: 'normal',
    fontWeight: '400',
    letterSpacing: 'normal',
    textTransform: 'none',
    pointerEvents: 'none',
    userSelect: 'none',
  };
}

/**
 * The style of what an empty field shows for its purpose, filling the widget's box at `frame`:
 * in the field's own text size, where its value will be (the form plugin's `placeholderAlign`:
 * a field of typed text's own alignment, the middle of a signature or image field; left out,
 * the field's text alignment), at the top of a box for several lines. The alignment is a side
 * of the screen, as the value's is: on a right-to-left page a left-aligned field's words are
 * still at its left. The words themselves read by their own first strong character, so a Hebrew
 * label reads from the right on any page. `color` is
 * the form's `fields.placeholder` setting; `--epdf-form-field-placeholder` wins over it, and
 * left out it is the built-in color. The words are the layer's paint, not the field's value:
 * they take no pointer and no selection.
 */
export function fieldPlaceholderStyleOf(
  field: {
    box: { width: number };
    look: FieldLook;
    multiline?: boolean;
    placeholderAlign?: 'left' | 'center' | 'right';
  },
  frame: PixelRect,
  color?: string,
): FieldPlaceholderStyle {
  return placeholderStyle(
    {
      fontSize: field.look.fontSize,
      textAlign: field.placeholderAlign ?? field.look.textAlign,
      multiline: field.multiline ?? false,
    },
    frame.height,
    scaleOf(field, frame),
    color,
  );
}

/**
 * {@link fieldPlaceholderStyleOf} for a lent field's placeholder, in the record's own text size
 * and the placeholder's own color, where the placeholder says (`align`: the middle of a signature
 * or image field), else as the record aligns its text. `box` is the record's frame in page points
 * and `frame` the same frame in pixels (`frameInPixels`): the words are as large as the form layer
 * writes them on the same field, in the same place.
 */
export function recordPlaceholderStyleOf(
  placeholder: FieldPlaceholder,
  record: { readonly fontSize?: number | null; readonly textAlign?: string | null } | null,
  box: { readonly width: number },
  frame: { readonly width: number; readonly height: number },
): FieldPlaceholderStyle {
  const align = placeholder.align ?? record?.textAlign;
  return placeholderStyle(
    {
      fontSize: record?.fontSize ?? null,
      textAlign: align === 'center' || align === 'right' ? align : 'left',
      multiline: false,
    },
    frame.height,
    box.width > 0 ? frame.width / box.width : 1,
    placeholder.color,
  );
}

/**
 * The purposes that are the web's own names for a value: the HTML `autocomplete` tokens a
 * field's purpose can be.
 */
const AUTOCOMPLETE_PURPOSES: ReadonlySet<string> = new Set([
  'name',
  'email',
  'organization',
  'organization-title',
]);

/**
 * What a field's control says in `autocomplete`, from the field's purpose, so the browser can
 * offer the person's saved value: the purpose itself where it is one of the web's names for a
 * value (`name`, `email`, `organization`, `organization-title`), `undefined` for any other
 * purpose and for none, which leaves the attribute out.
 */
export function autocompleteOf(purpose: string | null | undefined): string | undefined {
  return purpose != null && AUTOCOMPLETE_PURPOSES.has(purpose) ? purpose : undefined;
}

// ── the widget's events ──────────────────────────────────────────────────────

/** The PDF events a widget's `/AA` actions answer, as the actions plugin names them. */
export type WidgetEventKind =
  | 'cursorEnter'
  | 'cursorExit'
  | 'mouseDown'
  | 'mouseUp'
  | 'focus'
  | 'blur';

/**
 * Send a widget's pointer and focus events (`/AA`: enter, exit, down, up,
 * focus, blur) to `notify`, from native listeners on the widget's box. Put
 * them on the always-active box, never on the control inside: "may edit this
 * field" and "may receive PDF action events" are different rights, and a
 * session that may not fill still sees hover tooltips. Focus is `focusin` and
 * `focusout`, so the control's focus reaches the box, and a blur arrives
 * after the control's own blur handler started its commit. Returns the
 * detach.
 */
export function bindWidgetEvents(
  box: HTMLElement,
  notify: (event: WidgetEventKind) => void,
): () => void {
  const listeners: Array<[string, WidgetEventKind]> = [
    ['pointerenter', 'cursorEnter'],
    ['pointerleave', 'cursorExit'],
    ['pointerdown', 'mouseDown'],
    ['pointerup', 'mouseUp'],
    ['focusin', 'focus'],
    ['focusout', 'blur'],
  ];
  const handlers = listeners.map(([type, kind]) => {
    const handler = () => notify(kind);
    box.addEventListener(type, handler);
    return [type, handler] as const;
  });
  return () => handlers.forEach(([type, handler]) => box.removeEventListener(type, handler));
}

/** What a toggle press writes with: the form plugin's `setValue`. */
export interface ToggleForm<Field> {
  setValue(field: Field, value: { value: string | null }): Promise<unknown>;
}

/**
 * A checkbox or radio button pressed: a checked checkbox clears, a radio
 * button always selects its own value. The value is written first, then the
 * widget's action runs (Acrobat's order), so an action script reads the new
 * state; a read-only toggle writes nothing and still runs its action.
 */
export function pressToggle<Field>(
  form: ToggleForm<Field>,
  toggle: {
    fieldRef: Field;
    kind: 'checkbox' | 'radio';
    checked: boolean;
    exportValue: string;
    disabled: boolean;
  },
  activate: () => void,
): void {
  const written = toggle.disabled
    ? undefined
    : form.setValue(toggle.fieldRef, {
        value: toggle.kind === 'checkbox' && toggle.checked ? null : toggle.exportValue,
      });
  void Promise.resolve(written).then(activate, activate);
}

// ── a text field being typed in ──────────────────────────────────────────────

/** The form plugin's draft calls for a text field (its host capability satisfies it). */
export interface TextFieldDrafts<Field> {
  draftText(field: Field, text: string): void;
  /** Resolves with how the write ended (`'rejected'`: the form's validation refused it), or `null`. */
  commitDraftText(field: Field): Promise<{ readonly status: string } | null>;
  discardDraftText(field: Field): void;
}

/** What a text field's editor shows: whether it has focus, and the text in it. */
export interface TextFieldEditorState {
  readonly focused: boolean;
  readonly draft: string;
}

/**
 * A text field being typed in, framework-free: the editor's `value` is
 * `draft`, and its events call the methods. Read the state with `getState`
 * and re-render on `subscribe`; the state object stays the same until it
 * changes.
 */
export interface TextFieldEditor {
  getState(): TextFieldEditorState;
  subscribe(listener: () => void): () => void;
  /**
   * The field's value as the form has it now. The draft follows it, also while focused, until
   * someone types.
   */
  setValue(value: string): void;
  /**
   * The editor took focus. Given its focus event, a value that arrives before anyone types
   * leaves text that was all selected (as Tab selects it) all selected.
   */
  focus(event?: { readonly currentTarget: unknown }): void;
  /**
   * Someone typed: the draft shows it, and the plugin keeps it so a download writes it. Text
   * that comes without focus, as a browser fills in a person's details, is committed at once:
   * no blur follows it.
   */
  input(text: string): void;
  /**
   * A key went down. True when the editor should blur now: Escape (which
   * puts the value back) and, in a one-line field, Enter (which commits).
   */
  keyDown(key: string, multiline: boolean): boolean;
  /** The editor lost focus: commit what changed, discard what didn't or was cancelled. */
  blur(): void;
}

/** The text box an editor is bound to, as a new value is put in it. */
type TextFieldElement = Pick<
  HTMLInputElement,
  'value' | 'selectionStart' | 'selectionEnd' | 'select'
>;

const textFieldElementOf = (target: unknown): TextFieldElement | null =>
  typeof target === 'object' && target !== null && 'value' in target && 'select' in target
    ? (target as TextFieldElement)
    : null;

/**
 * Put a new text in the box the cursor is in. A browser drops the selection when a value is set,
 * so text that was all selected is selected again: what is typed next replaces it, as it would
 * have replaced the old one. An empty box counts as all selected: nothing tells how the cursor
 * came into it, and typing must not add to a value that wasn't there yet.
 */
function replaceText(element: TextFieldElement, text: string): void {
  const all = element.selectionStart === 0 && element.selectionEnd === element.value.length;
  element.value = text;
  if (all) element.select();
}

/**
 * The editing policy of one text field: typing drafts, blur or Enter
 * commits, Escape discards. A commit keeps the typed text until the field
 * shows it (at once, as the form shows a fill before the engine answers), so
 * a blur never shows the old value for a moment. A value the form's
 * validation refuses stays typed, as in Acrobat; a write the engine refuses
 * puts the field's value back.
 *
 * Having the cursor is not typing. Until someone types, the box shows what its
 * field holds, whatever changed it: a calculation still running when Tab came
 * in, the field's own focus script, an undo, another person. From the first
 * character on, the text is theirs until the form takes it or they give it up.
 *
 * So whoever comes back to the box before the form has answered finds the
 * typed text, and keeps it when the form refuses it. The field's value says
 * nothing about the answer: the form shows a text from the first step of its
 * write and takes it back when it refuses, and both can reach the box before
 * the answer or after it. For the same reason a box that holds typed text
 * always asks the form when it is left, also when the field's value reads the
 * same: a download or a signing may be writing that very text. Only a box
 * without typed text gives its edit up by being left.
 */
export function createTextFieldEditor<Field>(
  form: TextFieldDrafts<Field>,
  field: Field,
  value: string,
): TextFieldEditor {
  let state: TextFieldEditorState = { focused: false, draft: value };
  let fieldValue = value;
  let cancelled = false;
  /** Whether the box holds text someone typed that the form hasn't taken: not asked yet, or refused. */
  let typed = false;
  /** The commit on its way, until the form answers, and whether the field has shown its text. */
  let committing: { readonly text: string; shown: boolean } | null = null;
  /** The element the cursor is in, when its focus event came with it. */
  let element: TextFieldElement | null = null;
  const listeners = new Set<() => void>();
  const set = (patch: Partial<TextFieldEditorState>) => {
    const next = { ...state, ...patch };
    if (next.focused === state.focused && next.draft === state.draft) return;
    state = next;
    listeners.forEach((listener) => listener());
  };
  /** Show the field's value: the box holds no typed text from here on. */
  const showField = () => {
    typed = false;
    if (element && element.value !== fieldValue) replaceText(element, fieldValue);
    set({ draft: fieldValue });
  };
  const commit = (text: string) => {
    const asked = (committing = { text, shown: false });
    const answered = (refused: boolean) => {
      // Text typed since, or the same text asked about again, gets an answer of its own.
      if (committing !== asked) return;
      committing = null;
      if (typed && !refused) showField();
    };
    form.commitDraftText(field).then(
      (result) => answered(result?.status === 'rejected'),
      () => answered(false),
    );
  };
  return {
    getState: () => state,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setValue(next) {
      fieldValue = next;
      if (typed) {
        // With the cursor in the box, only the form's answer or the end of the edit replaces it.
        if (state.focused) return;
        // At rest it stays until the field has shown it; from then on the field's value shows.
        if (next === state.draft) {
          if (committing) committing.shown = true;
          return;
        }
        if (committing && !committing.shown) return;
      }
      showField();
    },
    focus(event) {
      element = textFieldElementOf(event?.currentTarget);
      set({ focused: true });
    },
    input(text) {
      typed = true;
      committing = null;
      set({ draft: text });
      form.draftText(field, text);
      // A browser filling in the person's details writes in boxes the cursor isn't in. No blur
      // follows, so the edit ends here.
      if (!state.focused) commit(text);
    },
    keyDown(key, multiline) {
      if (key === 'Escape') {
        cancelled = true;
        return true;
      }
      // A field with several lines takes Enter as a new line.
      return key === 'Enter' && !multiline;
    },
    blur() {
      element = null;
      if (cancelled || !typed) {
        cancelled = false;
        typed = false;
        committing = null;
        form.discardDraftText(field);
        set({ focused: false, draft: fieldValue });
        return;
      }
      commit(state.draft);
      set({ focused: false });
    },
  };
}

// ── a list box's selection ───────────────────────────────────────────────────

/**
 * A list box's selection, shown at once while its write is on its way. The
 * native control must stay the same element (never remounted), so its own
 * scroll position stays where the user left it.
 */
export interface OptimisticSelection {
  /** The selection the control shows. */
  get(): readonly string[];
  subscribe(listener: () => void): () => void;
  /** The selection the engine has now: the control shows it once it differs from the last one. */
  setConfirmed(values: readonly string[]): void;
  /** Show `values` now and write them; a write that fails puts the engine's selection back. */
  choose(values: string[], write: (values: string[]) => void | Promise<unknown>): void;
}

/** A list box's optimistic selection, starting at the engine's. */
export function createOptimisticSelection(confirmed: readonly string[]): OptimisticSelection {
  let shown: readonly string[] = [...confirmed];
  let engine: readonly string[] = confirmed;
  let engineSignature = JSON.stringify(confirmed);
  const listeners = new Set<() => void>();
  const show = (values: readonly string[]) => {
    shown = [...values];
    listeners.forEach((listener) => listener());
  };
  const rollback = () => show(engine);
  return {
    get: () => shown,
    subscribe(listener) {
      listeners.add(listener);
      return () => listeners.delete(listener);
    },
    setConfirmed(values) {
      engine = values;
      const signature = JSON.stringify(values);
      if (signature === engineSignature) return;
      engineSignature = signature;
      show(values);
    },
    choose(values, write) {
      show(values);
      try {
        const result = write(values);
        if (result) void result.then(undefined, rollback);
      } catch {
        rollback();
      }
    },
  };
}

/** A native `<select>`, as {@link showSelectedOptions} reads it: its options. */
export interface SelectOptions {
  readonly options: ArrayLike<{ readonly value: string; selected: boolean }>;
}

/**
 * Show `values` as a native `<select>`'s selection, set on each option. A
 * `value` binding can't hold several values, and setting the options also
 * puts a choice back when its write fails before the framework renders
 * again. Setting the same selection again changes nothing the user sees,
 * scroll position included.
 */
export function showSelectedOptions(select: SelectOptions, values: readonly string[]): void {
  for (const option of Array.from(select.options)) {
    option.selected = values.includes(option.value);
  }
}
