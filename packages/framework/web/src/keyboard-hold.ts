/**
 * The on-screen keyboard for a field that isn't there yet. iOS raises its keyboard only for a
 * field that takes the cursor during the press itself: one that takes it a moment later, once its
 * panel is open or its text box is drawn, has the cursor and no keyboard, and has to be pressed
 * again. A keyboard that is up stays up when the cursor moves to another field, though. So a field
 * nobody sees takes the cursor during the press ({@link attachKeyboardHold}), and the one it was
 * asked for takes it over once the keyboard is up ({@link putCursorIn}).
 */
import { deepActiveElementOf } from './focusable';
import { isIOS } from './platform';
import { isKeyboardOver, windowSizeOf } from './window-view';

interface Hold {
  /** The field nobody sees, with the cursor. */
  readonly field: HTMLInputElement;
  /** What had focus before. */
  readonly before: HTMLElement | null;
  /** Hand the cursor over with `put`: at once with the keyboard up, else when it is. */
  handOver(put: PutCursor): void;
}

/**
 * Puts the cursor in a field. `scroll` says to let the browser scroll to it, for the on-screen
 * keyboard: only the browser can shift the whole view, which is all that helps on a page that
 * can't scroll, and only the browser knows what the keyboard covers of a page in a frame.
 */
export type PutCursor = (scroll: boolean) => void;

/** The hold there is now: one press asks for one field. */
let current: Hold | null = null;

/** How long a field may take to come, in ms: its panel's code can load first. */
const FIELD_WAIT_MS = 4000;

/**
 * How long the keyboard may take to come up, in ms, before the field takes the cursor anyway: a
 * device with a keyboard of its own may show none.
 */
const KEYBOARD_WAIT_MS = 500;

/** The same on iOS, where the first one after a start takes close to a second. */
const KEYBOARD_WAIT_IOS_MS = 2000;

/** The same in a frame on iOS, which never hears that the keyboard is up: it always waits. */
const KEYBOARD_WAIT_IOS_FRAME_MS = 1000;

const isInFrame = (doc: Document): boolean =>
  doc.defaultView !== null && doc.defaultView.parent !== doc.defaultView;

function keyboardWaitIn(doc: Document): number {
  if (!isIOS()) return KEYBOARD_WAIT_MS;
  return isInFrame(doc) ? KEYBOARD_WAIT_IOS_FRAME_MS : KEYBOARD_WAIT_IOS_MS;
}

/** Whether the keyboard is held for a field that is about to take the cursor. */
export const isKeyboardHeld = (): boolean => current !== null;

/** What had focus, looking past a keyboard hold: where focus goes back to. */
export function focusBeforeHold(doc: Document): HTMLElement | null {
  const active = deepActiveElementOf(doc) as HTMLElement | null;
  return current && active === current.field ? current.before : active;
}

/**
 * Put the cursor in a field with `put`: at once, or, while the on-screen keyboard is held for it
 * and still on its way, as soon as it's up. iOS drops a keyboard whose cursor moves on before
 * that. `put` asks again whether the field still wants the cursor.
 */
export function putCursorIn(put: PutCursor): void {
  if (current) current.handOver(put);
  else put(false);
}

function holdFieldIn(doc: Document): HTMLInputElement {
  const field = doc.createElement('input');
  field.type = 'text';
  field.tabIndex = -1;
  field.autocomplete = 'off';
  field.setAttribute('aria-hidden', 'true');
  const { style } = field;
  style.position = 'fixed';
  style.top = '0';
  style.left = '0';
  style.width = '1px';
  style.height = '1px';
  style.padding = '0';
  style.border = '0';
  style.opacity = '0';
  style.pointerEvents = 'none';
  // iOS zooms in on a field whose text is smaller.
  style.fontSize = '16px';
  return field;
}

/**
 * Move `field` to where the user sees it: Safari scrolls the page to a field that's out of view or
 * behind the keyboard, whatever the focus asked for. That's the top of the window, or in a frame,
 * whose top can be out of the window, where the press was (`pressY`). `fixed` alone doesn't put it
 * there: an element with containment or a transform is what it's fixed to, and the viewer can be
 * partly scrolled out of the window too.
 */
function moveIntoView(field: HTMLElement, pressY: number): void {
  const doc = field.ownerDocument;
  const window = doc.defaultView;
  const view = window?.visualViewport;
  const windowTop = window && view ? Math.max(0, view.pageTop - window.scrollY) : 0;
  const box = field.getBoundingClientRect();
  field.style.top = `${(isInFrame(doc) ? pressY : windowTop) - box.top}px`;
  field.style.left = `${-box.left}px`;
}

export interface KeyboardHold {
  /**
   * A field is about to take the cursor. Call it in the same turn as the press that asked for
   * it. Does nothing after a mouse or a key, which need no keyboard on the screen.
   */
  hold(): void;
  stop(): void;
}

/**
 * Hold the on-screen keyboard for the fields of `root` (your viewer's element). A hold ends when a
 * field takes the cursor ({@link putCursorIn}), when the user presses something else, or after a
 * few seconds without either.
 */
export function attachKeyboardHold(root: HTMLElement): KeyboardHold {
  let byFinger = false;
  let pressY = 0;
  let end: (() => void) | null = null;

  const begin = () => {
    const doc = root.ownerDocument;
    const view = doc.defaultView?.visualViewport;
    const field = holdFieldIn(doc);
    // Up already for what was typed in until now, it says nothing as the cursor moves on.
    let keyboardUp = isKeyboardOver(windowSizeOf(doc).height, view);
    let composing = false;
    let waiting: PutCursor | null = null;
    let keyboardTimer: ReturnType<typeof setTimeout> | undefined;

    const release = () => {
      if (current === hold) current = null;
      end = null;
      clearTimeout(fieldTimer);
      clearTimeout(keyboardTimer);
      view?.removeEventListener('resize', onKeyboard);
      root.removeEventListener('mousedown', keepCursor, true);
      field.removeEventListener('blur', release);
      field.removeEventListener('input', giveCursor);
      field.removeEventListener('compositionstart', onComposition);
      field.removeEventListener('compositionend', onComposition);
      // Once the cursor has moved: its field going while it moves would take the keyboard along.
      setTimeout(() => field.remove());
    };
    const giveCursor = () => {
      // A character still being composed, as in Japanese, is finished where it was begun.
      if (!waiting || composing) return;
      const put = waiting;
      const typed = field.value;
      release();
      put(true);
      // What was typed on the way goes along, as typing: the field's own listeners hear it.
      if (typed && deepActiveElementOf(doc) !== field) doc.execCommand('insertText', false, typed);
    };
    const onKeyboard = () => {
      keyboardUp = true;
      giveCursor();
    };
    const onComposition = (event: Event) => {
      composing = event.type === 'compositionstart';
      giveCursor();
    };
    const hold: Hold = {
      field,
      before: deepActiveElementOf(doc) as HTMLElement | null,
      handOver: (put) => {
        waiting = put;
        clearTimeout(fieldTimer);
        if (keyboardUp || field.value) giveCursor();
        else keyboardTimer ??= setTimeout(giveCursor, keyboardWaitIn(doc));
      },
    };
    // The browser follows a touch with a mouse press of its own, which moves the cursor to what
    // was touched.
    const keepCursor = (event: Event) => event.preventDefault();
    const fieldTimer = setTimeout(release, FIELD_WAIT_MS);
    current = hold;
    end = release;
    root.append(field);
    moveIntoView(field, pressY);
    field.focus({ preventScroll: true });
    field.addEventListener('blur', release);
    // Once the text is in: iOS drops a key whose cursor moves on while it's pressed.
    field.addEventListener('input', giveCursor);
    field.addEventListener('compositionstart', onComposition);
    field.addEventListener('compositionend', onComposition);
    root.addEventListener('mousedown', keepCursor, true);
    view?.addEventListener('resize', onKeyboard);
  };

  const onPointerDown = (event: PointerEvent) => {
    byFinger = event.pointerType === 'touch' || event.pointerType === 'pen';
    pressY = event.clientY;
    end?.();
  };
  const onKeyDown = () => {
    byFinger = false;
  };
  root.addEventListener('pointerdown', onPointerDown, true);
  root.addEventListener('keydown', onKeyDown, true);
  return {
    hold: () => {
      if (byFinger && !current) begin();
    },
    stop: () => {
      root.removeEventListener('pointerdown', onPointerDown, true);
      root.removeEventListener('keydown', onKeyDown, true);
      end?.();
    },
  };
}
