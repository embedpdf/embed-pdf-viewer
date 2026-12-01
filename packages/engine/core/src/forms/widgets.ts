/**
 * What a form widget takes, by its field's kind: the rules the engine
 * checks a widget placement or patch with, and the row a patch leaves.
 */
import type { FormField, FormFieldKind } from './field';
import type { WidgetAnnotation, WidgetPatch } from '../annotation/kinds/widget';
import type { WidgetCheckStyle, WidgetLayout } from '../annotation/primitives';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import type { PageBox } from '../geometry/pageSpace';
import type { Coordinates } from '../pageSpace/coordinates';
import { applyAnnotationPatch } from '../pageSpace/helpers';

/**
 * A widget placement or patch as a `kind` widget takes it. `/MK /CA` is a
 * push button's caption and a checkbox's or radio button's symbol
 * (`checkStyle`), and `/MK /TP` a push button's layout, so each goes on its
 * own kind's widgets only: on another widget, a `null` (as its row reads) is
 * dropped, and a value is refused.
 */
export function fitWidgetToFamily<
  T extends {
    readonly caption?: string | null;
    readonly checkStyle?: WidgetCheckStyle | null;
    readonly layout?: WidgetLayout | null;
  },
>(family: FormFieldKind, value: T): T {
  const toggle = family === 'checkbox' || family === 'radio';
  const button = family === 'pushbutton';
  const captioned = fitToKind(family, value, 'caption', button, "a push button's");
  if (button && value.layout === null) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      "a push button's widget always has a layout: 'caption' shows its caption alone",
      { details: { field: 'layout' } },
    );
  }
  const laidOut = fitToKind(family, captioned, 'layout', button, "a push button's");
  return fitToKind(family, laidOut, 'checkStyle', toggle, "a checkbox's or radio button's");
}

function fitToKind<T extends Record<string, unknown>>(
  kind: FormFieldKind,
  value: T,
  key: 'caption' | 'checkStyle' | 'layout',
  takes: boolean,
  whose: string,
): T {
  if (takes || value[key] === undefined) return value;
  if (value[key] !== null) {
    const widget = kind === 'unknown' ? 'this widget' : `a ${kind} field's widget`;
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `'${key}' applies to ${whose} widgets, not to ${widget}`,
      { details: { field: key } },
    );
  }
  const { [key]: _none, ...rest } = value;
  return rest as T;
}

/**
 * `forms.updateWidget`: the row a widget patch leaves, as an annotation
 * patch leaves it (a move keeps the look), checked against the widget's
 * kind first. A new box or turn moves where it stands (`standingRectOf`),
 * and written actions read as a read gives them (`widgetActionsAfter`): each
 * written event as its tree, an event the patch leaves out kept.
 */
export function widgetAfterPatch<C extends Coordinates>(
  row: WidgetAnnotation<C>,
  patch: WidgetPatch,
): WidgetAnnotation<C> {
  const fitted = fitWidgetToFamily(row.fieldKind, patch);
  const after = applyAnnotationPatch(
    row as never,
    { subtype: 'widget', ...fitted } as never,
  ) as unknown as WidgetAnnotation<C>;
  const placed = ['box', 'rect', 'rotation'].some((key) => key in fitted);
  if (!placed) return after;
  // Rows are in page space here (a box is `{ x, y, width, height }`).
  return { ...after, rect: standingRectOf(after.box as PageBox, after.rotation) as never };
}

/**
 * Where a widget stands on the page: its box, with its sides swapped under a
 * quarter turn (its contents turn, the frame keeps its place).
 */
export function standingRectOf<B extends { x: number; y: number; width: number; height: number }>(
  box: B,
  rotation: number | null | undefined,
): B {
  const turn = (((rotation ?? 0) % 360) + 360) % 360;
  if (turn !== 90 && turn !== 270) return box;
  const { x, y, width, height } = box;
  return {
    ...box,
    x: x + (width - height) / 2,
    y: y + (height - width) / 2,
    width: height,
    height: width,
  };
}

/**
 * The on-state names of new checkbox or radio widgets of `field`, one for
 * each of their export values `values`, in order. A widget keeps the name
 * `given` holds for it (a repeated widget keeps its source's); else it takes
 * the name the field's widgets of its value have, so that widgets of one
 * value go on together; else a name of its own. Most fields name each
 * widget's on-state by its value. A field whose values a list in it names
 * (`hasValuesList`, as Acrobat writes values that repeat or aren't plain
 * names) keys its widgets by number instead (`0`, `1`): a new value there
 * takes the lowest number no widget has.
 */
export function addedToggleStates<C extends Coordinates>(
  field: FormField<C>,
  values: readonly string[],
  given: readonly (string | undefined)[] = [],
): string[] {
  const toggle = field.kind === 'checkbox' || field.kind === 'radio';
  const widgets = toggle ? field.widgets : [];
  const stateOfValue = new Map<string, string>();
  for (const widget of widgets) {
    if (widget.onState !== '' && !stateOfValue.has(widget.exportValue)) {
      stateOfValue.set(widget.exportValue, widget.onState);
    }
  }
  const taken = new Set(widgets.map((widget) => widget.onState));
  const listed = toggle && field.hasValuesList;
  const lowestFree = (): string => {
    let number = 0;
    while (taken.has(String(number))) number += 1;
    return String(number);
  };
  return values.map((value, at) => {
    const state = given[at] ?? stateOfValue.get(value) ?? (listed ? lowestFree() : value);
    taken.add(state);
    if (!stateOfValue.has(value)) stateOfValue.set(value, state);
    return state;
  });
}

/**
 * Whether a widget added to `field` with the export value `exportValue`
 * shows checked: the field shows one value in every place. A checkbox's
 * widgets of one value are on together, and so are a radio group's that
 * moves in unison (`radiosInUnison`, or `unison` for a write that turns it
 * on); any other new widget starts off.
 */
export function addedWidgetChecked<C extends Coordinates>(
  field: FormField<C>,
  exportValue: string,
  unison = false,
): boolean {
  if (field.kind !== 'checkbox' && field.kind !== 'radio') return false;
  if (field.kind === 'radio' && !field.radiosInUnison && !unison) return false;
  return field.widgets.some((widget) => widget.checked && widget.exportValue === exportValue);
}
