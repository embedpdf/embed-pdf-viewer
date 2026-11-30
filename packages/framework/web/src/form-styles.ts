/**
 * The styles of the form layer's elements, the same in every framework: the
 * box over each widget, the text field's editor, the list box, the see-through
 * button and the focus ring. Each is a style record (camelCase names, lengths with their units),
 * the shape a style object takes in React, Vue and Angular; Svelte writes one
 * as CSS text with `cssText`. Each is a type alias, so it fits Vue's
 * `CSSProperties` (see the note in `form-field`). The field's own look inside them comes from
 * `form-field` ({@link textFieldStyleOf}, {@link listBoxStyleOf}); its colors
 * from the form settings ({@link formColorsOf}); its font from the form plugin.
 */
import {
  fieldTintOf,
  listBoxStyleOf,
  requiredEdgeOf,
  scaleOf,
  textFieldFontPxOf,
  textFieldStyleOf,
} from './form-field';
import type {
  CssFont,
  FieldAccent,
  FieldAsked,
  FieldLook,
  FormColors,
  ListBoxStyle,
  TextFieldStyle,
} from './form-field';
import { legibleScaleOf, legibleShrinkOf } from './legible-text';
import type { PixelRect } from './page-pixels';

/**
 * A control that fills the widget's box it sits in: every native control the
 * layer draws. Its corners are square, as the widget's are: the layer draws in
 * the page, where a rule of the page's own for its inputs and buttons (a
 * radius on the focused one, say) would round the control and its focus ring.
 */
export const FORM_CONTROL_FILL = Object.freeze({
  position: 'absolute',
  inset: '0',
  width: '100%',
  height: '100%',
  boxSizing: 'border-box',
  margin: '0',
  borderRadius: '0',
} as const);

/** {@link FORM_CONTROL_FILL}'s shape. */
export type FormControlFill = typeof FORM_CONTROL_FILL;

/**
 * A see-through button that fills the widget's box, over the field's picture:
 * the click target of a push button, a signature field and an image field. It
 * draws nothing of its own, the browser's focus outline included: while it
 * holds the cursor the layer draws its focus ring above it
 * ({@link formFocusRingStyleOf}), as it does for every other control.
 */
export const FORM_BUTTON_FILL = Object.freeze({
  ...FORM_CONTROL_FILL,
  padding: '0',
  border: '0',
  background: 'transparent',
  cursor: 'inherit',
  outline: 'none',
} as const);

/** {@link FORM_BUTTON_FILL}'s shape. */
export type FormButtonFill = typeof FORM_BUTTON_FILL;

/** The box a widget's control sits in, placed over the widget on the page. */
export type WidgetBoxStyle = {
  position: 'absolute';
  left: string;
  top: string;
  width: string;
  height: string;
  /**
   * A turned widget's quarter turn, about the box's middle: the box is the
   * widget's frame, and turned it covers where the widget stands. Left out
   * for a widget that isn't turned.
   */
  transform?: string;
  /** Always the widget's event surface: the control inside gates the edits. */
  pointerEvents: 'auto';
  /**
   * The edge of a field of the user's without a border of its own, so people see where to fill
   * in; for a field that shows its tint, an edge of that color; for a required one that is
   * still empty, an edge in the `fields.required` color, when the setting gives one.
   */
  boxShadow?: string;
  /** A fill of the field's group's color, over the field's picture. */
  background?: string;
};

/**
 * The style of a widget's box at `frame`: the widget's frame (`box`, what its
 * contents are laid out in) in the page layer's pixels. A turned widget's box
 * turns with it, about its middle (`rotation`, a quarter turn clockwise), so
 * whatever control sits in it reads the way the field does, and the turned
 * box covers the rect the widget stands in. A widget with an `accent` (its
 * tint, while its user fills it in) shows it: a fill, as strong as the accent
 * says, and an edge. One of the user's (`yours`) without a border of its own
 * and without a tint shows an edge in `fields.border`; any other looks as the
 * PDF has it. One of the user's that is `required` and still `empty` has its
 * edge in the `fields.required` color, once that setting gives one
 * ({@link requiredEdgeOf}): over its tint's edge, in place of the
 * `fields.border` edge, and on a field with a border of its own too.
 * `edge: false` leaves the edges and the tint out, for a control that draws
 * its own (a list box, a control of the app's) or never has one (a button).
 */
export function widgetBoxStyleOf(
  widget: {
    look: Pick<FieldLook, 'border'>;
    rotation?: number | null;
    accent?: FieldAccent | null;
  } & FieldAsked,
  frame: PixelRect,
  colors: FormColors,
  { edge = true }: { edge?: boolean } = {},
): WidgetBoxStyle {
  const tint = edge && widget.accent ? fieldTintOf(widget.accent) : null;
  const required = edge ? requiredEdgeOf(widget, colors) : null;
  const edgeColor =
    required ??
    (tint
      ? tint.edge
      : edge && widget.yours !== false && widget.look.border === null
        ? colors.border
        : null);
  return {
    position: 'absolute',
    left: `${frame.left}px`,
    top: `${frame.top}px`,
    width: `${frame.width}px`,
    height: `${frame.height}px`,
    ...(widget.rotation ? { transform: `rotate(${widget.rotation}deg)` } : {}),
    pointerEvents: 'auto',
    ...(edgeColor === null ? {} : { boxShadow: `inset 0 0 0 1px ${edgeColor}` }),
    ...(tint ? { background: tint.fill } : {}),
  };
}

/**
 * Where a text field's editor shows the text typed in it, so it sits where the engine will draw
 * it (the form plugin's `getTextEditorLayout`), in page points.
 */
export interface TextEditorLayout {
  readonly fontFamily: string;
  readonly fontWeight: number;
  readonly fontStyle: 'normal' | 'italic';
  readonly fontSize: number;
  readonly lineHeight: number;
  readonly padding: {
    readonly top: number;
    readonly right: number;
    readonly bottom: number;
    readonly left: number;
  };
  /** A comb's room between characters; it starts at the left padding, whatever the alignment. */
  readonly letterSpacing: number;
  readonly comb: boolean;
  /** The text reads right to left, as the engine draws it (its first strong character is). */
  readonly rtl: boolean;
}

/** A text field's editor: see-through at rest, the field's own look while focused. */
export type TextFieldEditorStyle = TextFieldStyle & {
  position: 'absolute';
  left: '0';
  top: '0';
  /** The widget's box times the editor's legible scale, in percent with its unit. */
  width: string;
  height: string;
  boxSizing: 'border-box';
  margin: '0';
  /** Draws the editor, laid out at a legible size, at the size of the widget's box. */
  transform: string;
  transformOrigin: '0 0';
  border: 'none';
  /** Square corners, whatever the page gives its inputs: the ring follows them. */
  borderRadius: '0';
  outline: string;
  outlineOffset: string;
  padding: string;
  /** In pixels, with its unit: one line of the engine's layout. */
  lineHeight?: string;
  /** `none` with the engine's layout: the browser never fakes a bold or an italic the face doesn't have. */
  fontSynthesis?: 'none';
  /**
   * With the engine's layout, the direction the line reads in, the engine's:
   * mixed scripts are ordered as the engine orders them, and the end of a
   * right-to-left line is where typing goes on. Alignment stays the field's.
   */
  direction?: 'ltr' | 'rtl';
  resize: 'none';
  cursor: 'text';
  /** 1 while focused, 0 at rest, where the field's picture shows through. */
  opacity: number;
  /** `none` for a disabled field: the box below runs the widget's action. */
  pointerEvents?: 'none';
};

/**
 * The style of a text field's editor, the `<input>` or `<textarea>` that is
 * always there: focused, it shows the field's text in its own font with a
 * focus ring; at rest it is see-through over the field's picture. A disabled
 * control would swallow clicks, and the box below runs the widget's action
 * (the read-only "button" pattern), so a disabled one lets them through.
 *
 * It fills the widget's box, laid out at a legible size and drawn back at the
 * box's (`legible-text.ts`), so iOS doesn't zoom the page in when it takes focus.
 *
 * With the engine's `layout` of the text being typed, the editor writes it
 * where the engine will draw it: in the engine's face (mounted), at the size
 * it draws (a fitted size resolved), in the box inside the border, a line of
 * the face's height (one line centred, as the engine centres it).
 */
export function textFieldEditorStyleOf(
  field: Parameters<typeof textFieldStyleOf>[0] & { disabled: boolean },
  frame: PixelRect,
  colors: FormColors,
  focused: boolean,
  layout: TextEditorLayout | null = null,
): TextFieldEditorStyle {
  const scale = scaleOf(field, frame);
  const legible = legibleScaleOf(
    layout ? layout.fontSize * scale : textFieldFontPxOf(field, frame),
  );
  const px = (pixels: number) => `${pixels * legible}px`;
  const pixels = (points: number) => px(points * scale);
  return {
    position: 'absolute',
    left: '0',
    top: '0',
    width: `${100 * legible}%`,
    height: `${100 * legible}%`,
    boxSizing: 'border-box',
    margin: '0',
    transform: legibleShrinkOf(legible) ?? 'none',
    transformOrigin: '0 0',
    border: 'none',
    borderRadius: '0',
    outline: focused ? `${px(2)} solid ${colors.focus}` : 'none',
    outlineOffset: px(-2),
    padding: `0 ${px(2)}`,
    ...textFieldStyleOf(field, frame, colors, legible),
    ...(layout
      ? {
          fontFamily: layout.fontFamily,
          fontWeight: layout.fontWeight,
          fontStyle: layout.fontStyle,
          fontSynthesis: 'none' as const,
          direction: layout.rtl ? ('rtl' as const) : ('ltr' as const),
          fontSize: pixels(layout.fontSize),
          lineHeight: pixels(layout.lineHeight),
          padding: [
            layout.padding.top,
            layout.padding.right,
            layout.padding.bottom,
            layout.padding.left,
          ]
            .map(pixels)
            .join(' '),
          ...(layout.comb
            ? { letterSpacing: pixels(layout.letterSpacing), textAlign: 'left' as const }
            : {}),
        }
      : {}),
    resize: 'none',
    cursor: 'text',
    opacity: focused ? 1 : 0,
    ...(field.disabled ? { pointerEvents: 'none' as const } : {}),
  };
}

/** A list box: the visible native `<select>` in the field's own look. */
export type ListBoxControlStyle = FormControlFill &
  ListBoxStyle & {
    padding: string;
    outline: 'none';
    cursor: 'default' | 'pointer';
    /** `none` for a disabled field: the box below runs the widget's action. */
    pointerEvents?: 'none';
  };

/**
 * The style of a list box's `<select>`, filling the widget's box: the field's
 * own look ({@link listBoxStyleOf}) with its own border, so the box adds no
 * edge. The focus ring is drawn above it ({@link formFocusRingStyleOf}).
 */
export function listBoxControlStyleOf(
  field: Parameters<typeof listBoxStyleOf>[0] & { disabled: boolean },
  frame: PixelRect,
  colors: FormColors,
  font: CssFont | null = null,
): ListBoxControlStyle {
  return {
    ...FORM_CONTROL_FILL,
    padding: '0',
    outline: 'none',
    ...listBoxStyleOf(field, frame, colors, font),
    cursor: field.disabled ? 'default' : 'pointer',
    ...(field.disabled ? { pointerEvents: 'none' as const } : {}),
  };
}

/** The focus ring of a field whose control is see-through, or is the box itself. */
export type FormFocusRingStyle = {
  position: 'absolute';
  inset: string;
  zIndex: number;
  boxSizing: 'border-box';
  outline: string;
  outlineOffset: string;
  pointerEvents: 'none';
};

/**
 * The style of a field's focus ring in `color` (the form's focus color): an
 * element of its own above the field's picture and its control. An outline on
 * the box would sit under an opaque child, so a rectangular checkbox or a
 * dropdown would look unfocused while it has the focus. Every control that
 * holds the cursor shows it, however the cursor got there: a checkbox, a radio
 * button, a dropdown, a list, a push button, a signature field and an image
 * field mount it while their control has the focus, and a text field's editor
 * draws the same line itself ({@link textFieldEditorStyleOf}). It takes no
 * pointer, so a press goes through to the control.
 */
export function formFocusRingStyleOf(color: string): FormFocusRingStyle {
  return {
    position: 'absolute',
    inset: '0',
    zIndex: 1,
    boxSizing: 'border-box',
    outline: `2px solid ${color}`,
    outlineOffset: '-2px',
    pointerEvents: 'none',
  };
}
