/**
 * Whether a push button takes an image: an image field, which a person
 * fills with a picture. A PDF has no such field type. Acrobat's image field
 * is a push button whose press runs one script, which asks for a picture
 * and puts it in the button as its icon, so that script is the one record
 * of it: a read works the fact out from each widget's press, and a write
 * composes the script. Nothing here needs zod or the runtime: a viewer
 * predicts a write with the same functions the engine writes it with.
 */
import type { FormFieldKind } from './field';
import { loneScriptOf, scriptTreeOf } from './format';
import type {
  PdfActionTree,
  PdfActionWrite,
  PdfAnnotationActions,
  WidgetActionsPatch,
} from '../dto/PdfAction';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';

/** The script an image field's press runs, as Acrobat's image field tool writes it. */
export const IMPORT_ICON_SCRIPT = 'event.target.buttonImportIcon();';

/**
 * The call and nothing else: white space wherever a script allows it, and
 * one `;` after it or none. A script that goes on after the call, or wraps
 * it, is another script.
 *
 * The script comes from the file, so the pattern has to read a long one in
 * one pass: the white space after the `;` belongs to the `;`. Two runs of
 * white space with only an optional `;` between them could share one run of
 * spaces in every way, and a script with a long run would take minutes.
 */
const IMPORT_ICON_CALL = /^\s*event\s*\.\s*target\s*\.\s*buttonImportIcon\s*\(\s*\)\s*(?:;\s*)?$/;

/** Whether `script` is Acrobat's import-icon call and nothing else. */
export function isImportIconScript(script: string): boolean {
  return IMPORT_ICON_CALL.test(script);
}

/** A widget's actions as far as its press reads them: a read's trees, checked or not. */
export type WidgetPress = Pick<PdfAnnotationActions<unknown>, 'activate' | 'mouseUp'>;

/** The two events a press runs: the widget's activation action (`/A`) and mouse up (`/AA /U`). */
export const PRESS_EVENTS = ['activate', 'mouseUp'] as const;

/** One of the two events a press runs. */
export type PressEvent = (typeof PRESS_EVENTS)[number];

/** Whether a tree is the import-icon script alone: one JavaScript action, nothing after it. */
function importsIcon(tree: PdfActionTree<unknown>): boolean {
  const script = loneScriptOf(tree);
  return script !== null && isImportIconScript(script);
}

/** Whether a widget's press does anything: one of its two events holds an action. */
export function pressHasAction(press: WidgetPress | null | undefined): boolean {
  return PRESS_EVENTS.some((event) => press?.[event] != null);
}

/**
 * Whether a widget's press is exactly the import-icon script, as Acrobat
 * sees it: one of its two press events holds that script alone and the
 * other holds nothing. The widget's other events (enter, exit, focus, blur,
 * mouse down) say nothing either way.
 */
export function pressImportsIcon(press: WidgetPress | null | undefined): boolean {
  const held = PRESS_EVENTS.flatMap((event) => {
    const tree = press?.[event];
    return tree == null ? [] : [tree];
  });
  return held.length === 1 && importsIcon(held[0]!);
}

/**
 * Whether a push button takes an image: it has a widget, and every
 * widget's press is the import-icon script ({@link pressImportsIcon}).
 * `presses` is each widget's actions, `null` for a widget that has none or
 * whose actions can't be read.
 */
export function takesImageOf(presses: readonly (WidgetPress | null | undefined)[]): boolean {
  return presses.length > 0 && presses.every(pressImportsIcon);
}

/** The import-icon script as a write of a widget's activation action. */
export function importIconAction(): PdfActionWrite<never> {
  return { type: 'javascript', script: IMPORT_ICON_SCRIPT };
}

/**
 * The actions a widget added to an image field is placed with: its own,
 * and the import-icon script as its activation action, so the field stays
 * an image field. A placement that names a press action of its own
 * (`activate` or `mouseUp`, `null` too) keeps it, and the script stays out:
 * the new widget then makes the field a button, as an update of a widget
 * that changes its press does.
 */
export function imageFieldWidgetActions<Destination>(
  actions: WidgetActionsPatch<Destination> | undefined,
): WidgetActionsPatch<Destination> {
  if (PRESS_EVENTS.some((event) => actions?.[event] !== undefined)) return actions ?? {};
  return { ...actions, activate: importIconAction() };
}

/**
 * The fact a write gives a field of `kind`, checked, or `undefined` when
 * the write names none. Refused with `InvalidArg`: the fact on a field that
 * is no push button, and a value that is neither `true` nor `false`.
 */
export function takesImageWriteOf(write: object, kind: FormFieldKind): boolean | undefined {
  const { takesImage } = write as { readonly takesImage?: unknown };
  if (takesImage === undefined) return undefined;
  if (kind !== 'pushbutton') {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `'takesImage' does not apply to a ${kind} field`,
      { details: { field: 'takesImage' } },
    );
  }
  if (typeof takesImage !== 'boolean') {
    throw new EngineError(EngineErrorCode.InvalidArg, "'takesImage' is true or false", {
      details: { field: 'takesImage' },
    });
  }
  return takesImage;
}

/**
 * Check a create that names `takesImage` against the widgets it places.
 * One write has one author for each press: the fact beside a press action
 * of a widget's placement (`activate` or `mouseUp`, `null` too) is refused
 * with `InvalidArg`, and so is `true` for a button that is placed nowhere,
 * which has no widget to keep it.
 */
export function assertTakesImageDraft(
  takesImage: boolean | undefined,
  placements: readonly { readonly actions?: WidgetActionsPatch<unknown> }[],
): void {
  if (takesImage === undefined) return;
  for (const placement of placements) {
    for (const event of PRESS_EVENTS) {
      if (placement.actions?.[event] !== undefined) {
        throw new EngineError(
          EngineErrorCode.InvalidArg,
          `'takesImage' writes each widget's press: name it or a widget's actions.${event}, not both`,
          { details: { field: 'takesImage' } },
        );
      }
    }
  }
  if (takesImage && placements.length === 0) throw noWidget();
}

/** What a `takesImage` write does to one widget: see {@link pressWriteOf}. */
export type PressWrite =
  | { readonly kind: 'keep' }
  | { readonly kind: 'write' }
  | { readonly kind: 'remove'; readonly event: PressEvent };

/**
 * What a `takesImage` write does to one widget, from its press as it reads:
 *
 * - `true` on a widget whose press does nothing writes the script as its
 *   activation action (`'write'`); on a widget that has the script already
 *   it changes nothing (`'keep'`); on a widget whose press does anything
 *   else it is refused with `InvalidArg`, since an author's action is never
 *   overwritten;
 * - `false` takes the script off a widget whose press is exactly it
 *   (`'remove'`, with the event that holds it) and leaves any other widget
 *   as it is (`'keep'`).
 */
export function pressWriteOf(
  press: WidgetPress | null | undefined,
  takesImage: boolean,
): PressWrite {
  if (!takesImage) {
    if (!pressImportsIcon(press)) return { kind: 'keep' };
    return { kind: 'remove', event: press?.activate != null ? 'activate' : 'mouseUp' };
  }
  if (pressImportsIcon(press)) return { kind: 'keep' };
  if (pressHasAction(press)) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      "'takesImage' can't be set: a widget's press already runs another action, which is never " +
        'overwritten. Remove it first (updateWidget, actions.activate and actions.mouseUp)',
      { details: { field: 'takesImage' } },
    );
  }
  return { kind: 'write' };
}

/**
 * Check `takesImage: true` against a button's widgets before anything is
 * written: the button has a widget to keep it, every widget's press is free
 * or the script already ({@link pressWriteOf}), and none of its widgets is
 * out of a write's reach. `presses` is the press of each widget a page
 * shows, and `unplaced` how many more the button has: a widget on no page,
 * or stored inline in its page, can't be opened to write its press.
 */
export function assertTakesImage(
  presses: readonly (WidgetPress | null | undefined)[],
  unplaced = 0,
): void {
  if (presses.length + unplaced === 0) throw noWidget();
  if (unplaced > 0) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      "'takesImage' can't be set: a widget of the button is on no page, so its press can't be " +
        'written',
      { details: { field: 'takesImage' } },
    );
  }
  for (const press of presses) pressWriteOf(press, true);
}

function noWidget(): EngineError {
  return new EngineError(
    EngineErrorCode.InvalidArg,
    "'takesImage' needs a widget: the script that makes an image field is its widgets' press",
    { details: { field: 'takesImage' } },
  );
}

/**
 * A widget's actions after a `takesImage` write ({@link pressWriteOf}), as
 * a read gives them: the script as its activation action, the script gone,
 * or the actions as they were. `null` when no event is left, as a widget
 * without actions reads.
 */
export function widgetActionsAfter<Actions extends object>(
  actions: Actions | null | undefined,
  takesImage: boolean,
): Actions | null {
  const press = (actions ?? {}) as WidgetPress;
  const write = pressWriteOf(press, takesImage);
  if (write.kind === 'keep') return actions ?? null;
  if (write.kind === 'write') {
    return { ...press, activate: scriptTreeOf(IMPORT_ICON_SCRIPT) } as unknown as Actions;
  }
  const { [write.event]: _removed, ...kept } = press;
  return Object.keys(kept).length > 0 ? (kept as unknown as Actions) : null;
}
