/**
 * @embedpdf/plugin-form/contract/host: the host lens, for the framework
 * layers and the actions plugin: loading a page's widgets, the widget event
 * feed, the text being typed, and the actions plugin's executors and sinks.
 * Same runtime token as the public one, typed wider.
 */
import { createHostToken, type BatchResult, type OperationOptions } from '@embedpdf/core';
import type { TextEditorLayout } from '@embedpdf/core-form';
import type {
  AnnotationRef,
  FormEffect,
  FormFieldRef,
  FormSnapshot,
  PageRef,
  PdfActionTargetRef,
} from '@embedpdf/engine-core/runtime';
import type {
  ActionContext,
  ActionDiagnostic,
  ActionSubmitRequest,
  PdfAnnotationEventKind,
  SubmitIntent,
} from '@embedpdf/plugin-actions/contract';
import type {
  FormCommitSinkResult,
  FormFocusRules,
  StartedBy,
} from '@embedpdf/plugin-actions/contract/host';
import type { FontCss } from '@embedpdf/plugin-fonts/contract';
import type { AppearancePicture } from '@embedpdf/plugin-render/contract/host';

import type {
  FormCapability,
  FormCommitResult,
  FormSetValueResult,
  FormValuesValidation,
  FormWidgetAnchor,
} from './contract';
import type { Box, ShownWidget } from './model';
import type { WidgetPainting } from './services/looks';
import { FormToken as PublicFormToken } from './token';

export * from './contract';
export type { ShownWidget } from './model';
export type { WidgetPainting } from './services/looks';
export type { TextEditorLayout } from '@embedpdf/core-form';

/**
 * A field box's control, as the host shows it: what the cursor goes into. The form layer lends
 * one for each box on screen (`attachFocusTarget`); in a browser it focuses the control's
 * element without scrolling (`@embedpdf/web`'s `bindFieldFocus`), and the Stage brings the box
 * into view.
 */
export interface FormFocusTarget {
  /**
   * Whether the control takes the cursor, asked each time the cursor is about to move. A box
   * that holds nothing to focus says no: a signature field with nothing to sign it, a control
   * of an app's own with no element Tab stops at. `focus()`, `focusNext()` and Tab pass over
   * its field. A target without it takes the cursor.
   */
  takesCursor?(): boolean;
  /**
   * Take the cursor; `select` selects a text box's text, so typing replaces it. `false` when
   * nothing took it after all: the cursor then passes over the box, as over one that says it
   * takes none. A target that answers anything else, or nothing, took it: the return is
   * `unknown`, so one whose `focus` returns a timer or a promise fits too.
   */
  focus(options: { readonly select: boolean }): unknown;
}

/**
 * What the form layer does now, by the active tool:
 * - `'fill'`: the tool fills forms (it carries `form-fill`: the pointer and pan tools do), and the
 *   controls take input;
 * - `'design'`: the form's widgets are lent to the annotation plugin, under a design tool (one
 *   that carries `form-design`: `form-edit` and every field tool) for a session that may design;
 *   the annotation layer draws and edits them, and the form layer draws no control;
 * - `'show'`: any other tool, such as a stamp, a pen or zoom. The controls show as they do while
 *   filling (tint, edge, placeholder) but take no input and no pointer, so the tool works over
 *   them.
 */
export type FormLayerMode = 'fill' | 'design' | 'show';

/**
 * The host lens: members for the framework layers and sibling plugins (the
 * widget event feed, the text being typed, and the actions plugin's
 * executors and sinks). Application code uses the public capability.
 */
export interface FormHostCapability extends FormCapability {
  /** Load a page's widgets (one annotation read per page), so `listWidgets(page)` has them. */
  ensureLoaded(page: PageRef): Promise<void>;
  /**
   * Wait for reads of the fields, including those started by events such as signing.
   * Starts no read and never rejects. Check `getStatus()` for a failed read and retry
   * with `refresh()` before relying on fresh fields.
   */
  whenSynced(): Promise<void>;
  /** What the form layer does now, by the active tool ({@link FormLayerMode}). */
  getLayerMode(): FormLayerMode;
  /**
   * The widgets a page shows, in the order the page draws them, each with the appearance state it
   * shows and whether its look is `pending` (the view's isn't the confirmed one yet); hidden ones
   * are left out. The form layer paints their pictures from it, and the painter's drawing
   * (`getWidgetPainting`) for a pending one or one whose picture is older than its look. In design
   * mode, while the widgets are lent to the annotation plugin, none: the annotation layer draws
   * them.
   */
  listShownWidgets(page: PageRef): readonly ShownWidget[];
  /**
   * What a page's widget pictures depend on: its widgets at their picture
   * versions (`5@2|6@7`). Load the pictures again when it changes, or when
   * the appearance scale does. A checkbox that only switches its state
   * doesn't move it.
   */
  getAppearanceEpoch(page: PageRef): string;
  /**
   * Every picture of a page's widgets, at rest, in every state, each with the
   * picture version of its widget (`ShownWidget.pictureVersion`), through the
   * render plugin; none without it. The form layer and design mode share them.
   */
  renderAppearances(
    page: PageRef,
    scale: number,
    signal?: AbortSignal,
  ): Promise<readonly AppearancePicture[]>;
  /**
   * What the widget looks like as the view has it, drawn by the painter (`@embedpdf/core-form`): its
   * scene in page space, its text in the engine's own faces (each glyphs node carries the program
   * to mount). The same object while nothing it shows changes; `null` for a widget the painter
   * doesn't draw (a signature).
   */
  getWidgetPainting(widget: AnnotationRef): WidgetPainting | null;
  /**
   * Where a text field's editor shows `text` (what is typed in it), so it sits where the engine
   * will draw it: the face, the size the engine draws at (a fitted size resolved for `text`),
   * the text's box inside the widget's, one line's height and a comb's spacing, in page points.
   * `null` for a widget that isn't a text field's.
   */
  getTextEditorLayout(widget: AnnotationRef, text: string): TextEditorLayout | null;
  /**
   * How a control the painter doesn't draw (a list box's rows) draws the widget's text: its font
   * as CSS, as the engine picks it (the fonts plugin's; without it, the standard font the engine
   * falls back to), with the programs the family list names, to mount. `null` for a widget that
   * isn't there.
   */
  getWidgetFontCss(widget: AnnotationRef): FontCss | null;
  /** The page box in page space, for keeping a placement on the page; `null` for a page that isn't there. */
  getPageBox(page: PageRef): Box | null;
  /**
   * Where UI attaches to one box of a field: its page and where the box stands, following the box
   * as it is moved in design mode. The same object until the box moves; `null` for a box that
   * isn't there, or that shows nowhere.
   */
  getWidgetAnchor(widget: AnnotationRef): FormWidgetAnchor | null;
  /** Whether the cursor is in this box. */
  isWidgetFocused(widget: AnnotationRef): boolean;
  /**
   * Lend the plugin a box's control while it's on screen, so `focus()` and `focusNext()` can put
   * the cursor in it; a box `focus()` asked for before its page came in takes the cursor now.
   * Lend one for a box that holds nothing to focus too, saying so (`takesCursor`): the cursor
   * passes over a box on screen that takes none, and nothing else tells the plugin that a box
   * it hasn't seen can't take it. Returns the call that takes it back.
   */
  attachFocusTarget(widget: AnnotationRef, target: FormFocusTarget): () => void;
  /**
   * The arrow keys in a radio group: move the cursor to the group's next button (the one before,
   * `backward`), going round, and pick it, as a click on it does. `false` for a widget that isn't a
   * radio button the user can pick, or a group of one.
   */
  moveInGroup(widget: AnnotationRef, backward: boolean): boolean;
  /** Send a widget's pointer or focus event to the actions plugin, which runs its `/AA` actions. */
  notifyWidgetEvent(
    field: FormFieldRef,
    widget: AnnotationRef,
    event: PdfAnnotationEventKind,
  ): void;
  /**
   * Run a ResetForm action: reset the fields it names (or all but them), then recalculate. What the
   * calculations ask for counts for `actionContext`.
   */
  resetFormAction(
    fields: PdfActionTargetRef[] | null,
    exclude: boolean,
    actionContext: ActionContext,
  ): Promise<FormCommitResult>;
  /** The fields a SubmitForm action sends: the form as the user sees it, once every fill on its way is answered. */
  resolveSubmitDataset(
    intent: SubmitIntent,
    actionContext: ActionContext,
    diagnose: (diagnostic: ActionDiagnostic) => void,
  ): Promise<ActionSubmitRequest>;
  /**
   * Write what a document script changed in the fields, with the calculations a value causes,
   * as one change: shown at once, sent once the script's transaction ends. Never rejects; a
   * change it can't stage reports why, and the engine's refusal comes through the change queue.
   * What the calculations ask for counts for what started the script.
   */
  commitScriptFormEffects(
    effects: FormEffect[],
    startedBy: StartedBy,
  ): Promise<FormCommitSinkResult>;
  /**
   * `focus()` for a script (`field.setFocus()`): the focus and blur scripts of the boxes the
   * cursor moves between then count for what started it. `false` too for a document that opens
   * once the app or the user chose a page, and for a field out of view that `rules` keep there:
   * the view and the cursor stay.
   */
  focusForScript(field: FormFieldRef, startedBy: StartedBy, rules: FormFocusRules): boolean;
  /**
   * The text someone is typing in a field, before it's written (write/typing.ts): a keystroke
   * calls `draftText`, blur or Enter `commitDraftText` (the field's scripts run then), Escape
   * `discardDraftText`. A download writes a draft first, like Acrobat commits the field being
   * edited before it saves. `commitDraftText` resolves `null` when there's nothing to write.
   *
   * A draft is the text a box holds that its field doesn't, and it leaves in no other way than
   * these: the form takes it; text is typed in its place; `discardDraftText` gives it up; or,
   * once its box was left, its field takes another value. So a draft the form's own rules
   * refuse stays, and a signing is refused for it (`commitDraftTexts`). Call `discardDraftText`
   * when a box that was left shows its field's value again and is left once more. When
   * `commitDraftText` rejects, the write failed and the draft is gone: the box puts the field's
   * value back.
   */
  draftText(field: FormFieldRef, text: string): void;
  commitDraftText(field: FormFieldRef): Promise<FormSetValueResult | null>;
  discardDraftText(field: FormFieldRef): void;
  /**
   * Write every field's draft: what a signing does before the engine prepares it, so the text
   * someone is still typing is what gets checked and signed. Resolves each draft's result, in
   * no order. One the form's own rules refuse is `rejected`: its field keeps the value it had,
   * and the draft stays. Text whose box may still hold the cursor is written again by the next
   * call, since a rule may take it by then. The refused text of a box that was left
   * (`commitDraftText`) is told as `rejected` each time and not written again: the page shows
   * what the field kept by then. Rejects as `setValue()` does when a write fails; that draft
   * stays too, and the next call writes it. A download writes drafts as well, each once: it
   * leaves a refused one in its box.
   */
  commitDraftTexts(): Promise<readonly FormSetValueResult[]>;
  /**
   * Write today's date into the session's own `date-signed` fields, whatever they hold, as one
   * change and one step to undo: `ctx.clock`'s day, in each field's date pattern, else
   * `yyyy-mm-dd`, as `prefill()` writes it. The signature plugin's `finish()` calls it before
   * it checks the form, since a rule of the form may read that day, and so the revision the
   * signature covers holds the day of signing. It writes no other value. A field the session may not fill in is left out; one anyone fills in is
   * skipped (`'for-anyone'`), and so is one that holds today's date already (`'filled'`). A
   * write the engine refuses is in `failed`, and then none of them is written. Fires
   * `onValueChanged` per field. Rejects `operation-cancelled`.
   */
  setSigningDate(options?: OperationOptions): Promise<BatchResult<FormFieldRef, FormFieldRef>>;
  /**
   * `validateValues()` of the form as the engine holds it: read from the engine for this check,
   * with none of this session's pending changes in it, and with the form that was read. For a
   * caller that has made the engine refuse changes and must judge exactly what it holds: the
   * signature plugin's `finish()`, between preparing a signing and asking the key to sign.
   * `validateValues()` checks the form as the user sees it, where a change may still be
   * refused. It runs the same rules in a realm of its own, writes nothing, and doesn't change
   * what the form plugin shows. Rejects as `validateValues()` does.
   */
  validateConfirmed(options?: OperationOptions): Promise<FormConfirmedValidation>;
}

/** What `validateConfirmed()` resolves: the check, and the form it was made of. */
export interface FormConfirmedValidation extends FormValuesValidation {
  /** The form as the engine holds it: every field and every box of the form that was checked. */
  readonly snapshot: FormSnapshot;
}

export const FormToken = createHostToken<FormHostCapability>(PublicFormToken);
