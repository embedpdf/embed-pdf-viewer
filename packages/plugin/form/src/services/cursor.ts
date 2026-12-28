/**
 * The cursor among the fields: the box it's in, the controls it can go into, and putting it in
 * one. The plugin decides where the cursor goes (`write/focus.ts`); the box's control takes it.
 * The form layer lends a focus target for each box on screen (`attach`), a browser's from
 * `@embedpdf/web`, a native shell's its own. A box on a page that isn't on screen is brought into
 * view through the Stage first, and takes the cursor when its control arrives. It never does when
 * it isn't there within two seconds, or once the view is on another page: a late box can't take
 * the cursor from wherever the user went meanwhile, to a place nobody sees.
 *
 * Not every box has a control: a signature field with nothing to sign it is only its picture.
 * Its target says it takes no cursor (`takesCursor`), and the cursor passes over a box on screen
 * that says so, and over one that said yes and then took none (`focus` answers `false`). A box
 * that isn't on screen can't say: it is asked for like any other, and when it comes in holding
 * nothing, the cursor goes on from it (`onward`).
 *
 * The box the cursor is in follows the controls' focus and blur (`notifyWidgetEvent`). A blur
 * counts only when no focus follows in the same turn, so moving between fields is one change.
 *
 * A control says that it took or lost the cursor, never why. This service knows: it remembers
 * what put the cursor in a box, or hid the one it was in, until the control's focus or blur
 * arrives. That can be much later: a browser window the user isn't in says it when they come
 * to it.
 */
import type { Mirror, PageInfo } from '@embedpdf/core';
import type {
  AnnotationRef,
  ChangeOp,
  FormFieldRef,
  PageRef,
  WidgetAnnotation,
} from '@embedpdf/engine-core/runtime';
import type { StartedBy } from '@embedpdf/plugin-actions/contract/host';
import { StageToken } from '@embedpdf/plugin-stage/contract/host';

import type { FormFocusTarget } from '../host-contract';
import {
  fieldByKey,
  fieldByRef,
  fieldKeyOf,
  shownOnScreen,
  widgetRowOf,
  type FieldIndex,
  type FocusedWidget,
} from '../model';
import { widgetObjectOf } from '../read/fields';
import type { FormContext } from './context';
import type { FormEvents } from './events';
import { THE_USER } from './scripting';

/** How long a box asked for keeps its claim on the cursor while its page comes in. */
const PENDING_MS = 2000;

/** How the cursor goes into a box. */
export interface CursorEntry {
  /** Select a text box's text, so typing replaces it. */
  readonly select: boolean;
  /** Who moves it: the focus and blur scripts it causes count for them. */
  readonly startedBy: StartedBy;
  /** Whether a box that isn't in view may be brought into it, asked only for such a box. */
  readonly mayMoveView?: () => boolean;
  /** Where the cursor goes instead, if the box comes in holding nothing to focus. */
  readonly onward?: () => void;
}

/** A box, and what put the cursor in it or hid it. */
interface Cause {
  readonly widget: number;
  readonly startedBy: StartedBy;
}

/** A box asked for that isn't on screen yet. */
interface Pending {
  readonly widget: number;
  readonly page: PageRef;
  readonly entry: CursorEntry;
  /** Ends the wait for its page. */
  readonly expire: () => void;
  /** Ends the turn a box that came in with nothing to focus is given, while it has one. */
  settle: (() => void) | null;
}

/** Whether a control takes the cursor: every one that doesn't say it takes none. */
const takes = (target: FormFocusTarget): boolean => target.takesCursor?.() ?? true;

/** What became of a move to a box. */
export type CursorMove =
  /** The cursor is in the box, or goes in when its control arrives. */
  | 'taken'
  /** Its control takes no cursor: the move passes over the box. */
  | 'declined'
  /** No Stage can bring it into view, or what asked for it may not move the view. */
  | 'unreachable';

export interface FormCursor {
  /** The box the cursor is in: its field and its annotation object number. */
  focused(): FocusedWidget | null;
  /** The box the cursor was in last, also once it left the fields: where `focusNext()` goes on from. */
  last(): number | null;
  /**
   * A control's focus or blur, as the form layer reports it. Answers who moved the cursor: what
   * started the script that did, else the user.
   */
  note(event: 'focus' | 'blur', field: FormFieldRef, widget: AnnotationRef): StartedBy;
  /** A change shows these ops: when they hide the box the cursor is in, its blur counts for `startedBy`. */
  hides(ops: readonly ChangeOp[], startedBy: StartedBy): void;
  /**
   * Bring a box into view and put the cursor in it: now if its control is there, else when it
   * comes. A box on screen whose control says it takes no cursor is declined before the view
   * moves.
   */
  goTo(row: WidgetAnnotation, entry: CursorEntry): CursorMove;
  /** A box's control, lent while it's on screen. Returns the call that takes it back. */
  attach(widget: AnnotationRef, target: FormFocusTarget): () => void;
}

export function createCursor(
  ctx: FormContext,
  fields: Mirror<FieldIndex>,
  events: FormEvents,
): FormCursor {
  const targets = new Map<number, FormFocusTarget>();
  let pending: Pending | null = null;
  let leaving: (() => void) | null = null;
  let last: number | null = null;
  /** The box the cursor was last put in, until its control says it took it. */
  let entered: Cause | null = null;
  /** The box the cursor is in, once something hid it. */
  let hidden: Cause | null = null;

  const setFocused = (next: FocusedWidget | null) => {
    const previous = ctx.state.get().focused;
    if (previous?.widget === next?.widget && previous?.field === next?.field) return;
    ctx.state.update((state) => ({ ...state, focused: next }));
    const field = next ? fieldByKey(fields.view(), next.field) : null;
    const row = next ? widgetRowOf(fields.view(), next.widget) : null;
    events.focusChanged.emit({ field, widget: row?.ref ?? null });
  };

  /** Put the cursor in a control. `false` when it takes none: it says so, or nothing in it took it. */
  const enter = (
    target: FormFocusTarget,
    widget: number,
    { select, startedBy }: CursorEntry,
  ): boolean => {
    if (!takes(target)) return false;
    const cause: Cause = { widget, startedBy };
    entered = cause;
    if (target.focus({ select }) !== false) return true;
    if (entered === cause) entered = null;
    return false;
  };

  /** Who took the cursor out of a box: what put it in another, what hid the box, else the user. */
  const whoLeft = (widget: number): StartedBy => {
    if (entered && entered.widget !== widget) return entered.startedBy;
    if (hidden?.widget !== widget) return THE_USER;
    const row = widgetRowOf(fields.view(), widget);
    // Shown again since, or the change was refused: the user left it.
    return row && shownOnScreen(row) ? THE_USER : hidden.startedBy;
  };

  const clearPending = () => {
    pending?.expire();
    pending?.settle?.();
    pending = null;
  };

  /** Whether nobody went elsewhere since a box was asked for: the view is still on its page. */
  const stillAskedFor = ({ page, entry }: Pending): boolean => {
    const stage = ctx.tryGet(StageToken);
    if (!stage) return true;
    const isItsPage = ({ ref }: PageInfo) => ref.objectNumber === page.objectNumber;
    return stage.mayMoveView(entry.startedBy) && stage.listCurrentPages().some(isItsPage);
  };

  /**
   * A box asked for came in holding nothing to focus. It is given the turn to draw what does (a
   * control of an app's own may render after its box), and if nothing in it takes the cursor
   * then, the cursor goes on.
   */
  const settleLater = (waiting: Pending) => {
    waiting.settle ??= ctx.clock.after(0, () => {
      waiting.settle = null;
      if (pending !== waiting) return;
      const now = targets.get(waiting.widget);
      // Gone again within the turn: it's still awaited.
      if (!now) return;
      clearPending();
      if (!stillAskedFor(waiting)) return;
      if (!enter(now, waiting.widget, waiting.entry)) waiting.entry.onward?.();
    });
  };

  /** The box asked for has come in: its control takes the cursor, or gets its turn to. */
  const arrive = (waiting: Pending, target: FormFocusTarget) => {
    if (!stillAskedFor(waiting)) clearPending();
    else if (!enter(target, waiting.widget, waiting.entry)) settleLater(waiting);
    else if (pending === waiting) clearPending();
  };

  return {
    focused: () => ctx.state.get().focused,
    last: () => last,
    note(event, fieldRef, widgetRef) {
      const widget = widgetObjectOf(widgetRef);
      if (event === 'focus') {
        const startedBy = entered?.widget === widget ? entered.startedBy : THE_USER;
        entered = null;
        hidden = null;
        leaving?.();
        leaving = null;
        // The user went to another box meanwhile: the one asked for doesn't take the cursor.
        if (pending && pending.widget !== widget) clearPending();
        const field = fieldByRef(fields.view(), fieldRef);
        last = widget;
        setFocused(field ? { field: fieldKeyOf(field), widget } : null);
        return startedBy;
      }
      const startedBy = whoLeft(widget);
      // The cursor was in it all along, so nothing more comes of putting it there.
      if (entered?.widget === widget) entered = null;
      hidden = null;
      if (ctx.state.get().focused?.widget === widget) {
        leaving?.();
        leaving = ctx.clock.after(0, () => {
          leaving = null;
          setFocused(null);
        });
      }
      return startedBy;
    },
    hides(ops, startedBy) {
      const { focused } = ctx.state.get();
      if (!focused) return;
      const hidesIt = ops.some((op) => {
        if (op.type !== 'forms.setDisplay') return false;
        const field = fieldByRef(fields.view(), op.field);
        return field !== null && fieldKeyOf(field) === focused.field;
      });
      if (hidesIt) hidden = { widget: focused.widget, startedBy };
    },
    goTo(row, entry) {
      const { startedBy, mayMoveView } = entry;
      if (startedBy.view === 'stays') return 'unreachable';
      const widget = widgetObjectOf(row.ref);
      const shown = targets.get(widget);
      // On screen, and it says it holds nothing to focus: the view stays where it is.
      if (shown && !takes(shown)) return 'declined';
      const stage = ctx.tryGet(StageToken);
      if (stage && mayMoveView && !stage.isInView(row.page, row.rect) && !mayMoveView()) {
        return 'unreachable';
      }
      if (stage && !stage.revealFor(startedBy, row.page, { rect: row.rect })) return 'unreachable';
      clearPending();
      // Read again: a host may draw the box, and lend its control, as the view moves.
      const target = targets.get(widget);
      if (target && enter(target, widget, entry)) return 'taken';
      // It was on screen, said it takes the cursor, and nothing in it did.
      if (target && target === shown) return 'declined';
      if (!stage) return 'unreachable';
      const waiting: Pending = {
        widget,
        page: row.page,
        entry,
        expire: ctx.clock.after(PENDING_MS, () => {
          if (pending === waiting) clearPending();
        }),
        settle: null,
      };
      pending = waiting;
      // Lent as the view moved, with nothing to focus yet: it gets its turn, as one that comes later.
      if (target) settleLater(waiting);
      return 'taken';
    },
    attach(widgetRef, target) {
      const widget = widgetObjectOf(widgetRef);
      targets.set(widget, target);
      if (pending?.widget === widget) arrive(pending, target);
      return () => {
        if (targets.get(widget) === target) targets.delete(widget);
      };
    },
  };
}
