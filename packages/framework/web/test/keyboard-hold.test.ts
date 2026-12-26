// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { moveFocusInto } from '../src/focus-trap';
import {
  attachKeyboardHold,
  focusBeforeHold,
  isKeyboardHeld,
  putCursorIn,
  type KeyboardHold,
} from '../src/keyboard-hold';

/** What the browser says is visible: the on-screen keyboard changes it. */
const view = Object.assign(new EventTarget(), { pageTop: 0, height: 714, scale: 1 });

describe('the keyboard held for a field on its way', () => {
  let root: HTMLElement;
  let button: HTMLButtonElement;
  let field: HTMLInputElement;
  let keyboard: KeyboardHold;

  beforeEach(() => {
    vi.useFakeTimers();
    Object.defineProperty(window, 'visualViewport', { configurable: true, value: view });
    root = document.createElement('div');
    button = document.createElement('button');
    field = document.createElement('input');
    root.append(button, field);
    document.body.append(root);
    keyboard = attachKeyboardHold(root);
  });

  afterEach(() => {
    keyboard.stop();
    vi.runAllTimers();
    root.remove();
    vi.useRealTimers();
    vi.unstubAllGlobals();
    vi.restoreAllMocks();
  });

  const onAnIPhone = () =>
    vi.stubGlobal('navigator', {
      userAgent: 'Mozilla/5.0 (iPhone; CPU iPhone OS 18_4 like Mac OS X) AppleWebKit/605.1.15',
      maxTouchPoints: 5,
    });

  const press = (pointerType: string, clientY = 0) =>
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType, clientY }));
  const inAFrame = () =>
    vi.spyOn(window, 'parent', 'get').mockReturnValue({} as Window & typeof globalThis);
  const keyboardComesUp = () => view.dispatchEvent(new Event('resize'));
  const heldField = () => root.querySelector('input[aria-hidden="true"]');

  it('takes the cursor at once after a touch, and hands it over once the keyboard is up', () => {
    press('touch');
    keyboard.hold();
    expect(document.activeElement).toBe(heldField());
    expect(isKeyboardHeld()).toBe(true);

    putCursorIn(() => field.focus());
    expect(document.activeElement).toBe(heldField());
    keyboardComesUp();
    expect(document.activeElement).toBe(field);
    expect(isKeyboardHeld()).toBe(false);
    vi.runAllTimers();
    expect(heldField()).toBeNull();
  });

  describe('takes it where the user sees it, so Safari scrolls nothing', () => {
    beforeEach(() => {
      // A viewer scrolled 250 px out of the window, which what's fixed in it is fixed to.
      vi.spyOn(HTMLElement.prototype, 'getBoundingClientRect').mockImplementation(function (
        this: HTMLElement,
      ) {
        const left = 30 + (parseFloat(this.style.left) || 0);
        const top = -250 + (parseFloat(this.style.top) || 0);
        return new DOMRect(left, top, 1, 1);
      });
    });

    it('at the top of the window', () => {
      press('touch', 400);
      keyboard.hold();
      expect(heldField()!.getBoundingClientRect()).toMatchObject({ left: 0, top: 0 });
    });

    it('in a frame, whose top can be out of the window, at the press', () => {
      inAFrame();
      press('touch', 400);
      keyboard.hold();
      expect(heldField()!.getBoundingClientRect()).toMatchObject({ left: 0, top: 400 });
    });
  });

  it('hands over at once when the keyboard came up before the field did', () => {
    press('touch');
    keyboard.hold();
    keyboardComesUp();
    expect(document.activeElement).toBe(heldField());
    putCursorIn(() => field.focus());
    expect(document.activeElement).toBe(field);
  });

  it('hands over without a keyboard on the screen, after a moment', () => {
    press('touch');
    keyboard.hold();
    putCursorIn(() => field.focus());
    vi.advanceTimersByTime(500);
    expect(document.activeElement).toBe(field);
  });

  it('waits longer on iOS, whose first keyboard takes close to a second', () => {
    onAnIPhone();
    press('touch');
    keyboard.hold();
    putCursorIn(() => field.focus());
    vi.advanceTimersByTime(1900);
    expect(document.activeElement).toBe(heldField());
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(field);
  });

  it('waits a second in a frame on iOS, which never hears of the keyboard', () => {
    onAnIPhone();
    inAFrame();
    press('touch');
    keyboard.hold();
    putCursorIn(() => field.focus());
    vi.advanceTimersByTime(900);
    expect(document.activeElement).toBe(heldField());
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(field);
  });

  it('gives a field that came late its whole wait', () => {
    onAnIPhone();
    press('touch');
    keyboard.hold();
    vi.advanceTimersByTime(3500);
    putCursorIn(() => field.focus());
    vi.advanceTimersByTime(1900);
    expect(isKeyboardHeld()).toBe(true);
    vi.advanceTimersByTime(100);
    expect(document.activeElement).toBe(field);
  });

  it('has the browser scroll to a field the keyboard comes up for, and to no other', () => {
    const put = vi.fn(() => field.focus());
    putCursorIn(put);
    expect(put).toHaveBeenLastCalledWith(false);
    field.blur();

    press('touch');
    keyboard.hold();
    putCursorIn(put);
    keyboardComesUp();
    expect(put).toHaveBeenLastCalledWith(true);
  });

  it('hands over at once with the keyboard up already, for what was typed in before', () => {
    const page = document.documentElement;
    Object.defineProperty(page, 'clientHeight', { configurable: true, value: 714 });
    view.height = 384;
    press('touch');
    keyboard.hold();
    expect(document.activeElement).toBe(heldField());
    putCursorIn(() => field.focus());
    expect(document.activeElement).toBe(field);
    view.height = 714;
    delete (page as { clientHeight?: number }).clientHeight;
  });

  describe('typed before the cursor is in its field', () => {
    let inserted: { field: Element | null; text: unknown }[];

    beforeEach(() => {
      inserted = [];
      document.execCommand = vi.fn((_command: string, _ui?: boolean, text?: string) => {
        inserted.push({ field: document.activeElement, text });
        return true;
      });
    });

    afterEach(() => {
      delete (document as Partial<Document>).execCommand;
    });

    const type = (text: string) => {
      (heldField() as HTMLInputElement).value += text;
      heldField()!.dispatchEvent(new Event('input', { bubbles: true }));
    };

    it('goes along to the field', () => {
      press('touch');
      keyboard.hold();
      putCursorIn(() => field.focus());
      type('a');
      expect(document.activeElement).toBe(field);
      expect(inserted).toEqual([{ field, text: 'a' }]);
    });

    it('waits for a field that is not there yet', () => {
      press('touch');
      keyboard.hold();
      type('a');
      type('b');
      expect(document.activeElement).toBe(heldField());
      putCursorIn(() => field.focus());
      expect(inserted).toEqual([{ field, text: 'ab' }]);
    });

    it('goes nowhere when the field no longer wants the cursor', () => {
      press('touch');
      keyboard.hold();
      putCursorIn(() => {});
      type('a');
      expect(inserted).toEqual([]);
    });

    it('is composed to the end first', () => {
      press('touch');
      keyboard.hold();
      putCursorIn(() => field.focus());
      heldField()!.dispatchEvent(new Event('compositionstart'));
      type('に');
      keyboardComesUp();
      vi.advanceTimersByTime(600);
      expect(document.activeElement).toBe(heldField());
      heldField()!.dispatchEvent(new Event('compositionend'));
      expect(inserted).toEqual([{ field, text: 'に' }]);
    });
  });

  it('holds nothing after a mouse or a key: the field takes the cursor itself', () => {
    press('mouse');
    keyboard.hold();
    expect(heldField()).toBeNull();
    press('touch');
    root.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'f' }));
    keyboard.hold();
    expect(heldField()).toBeNull();
    putCursorIn(() => field.focus());
    expect(document.activeElement).toBe(field);
  });

  it('lets go when no field comes, and when the user presses something else', () => {
    press('touch');
    keyboard.hold();
    vi.advanceTimersByTime(4000);
    expect(isKeyboardHeld()).toBe(false);
    vi.runAllTimers();
    expect(heldField()).toBeNull();

    press('touch');
    keyboard.hold();
    putCursorIn(() => field.focus());
    press('touch');
    expect(isKeyboardHeld()).toBe(false);
    vi.runAllTimers();
    expect(document.activeElement).not.toBe(field);
  });

  it('keeps the mouse press a browser sends after a touch from moving the cursor', () => {
    press('touch');
    keyboard.hold();
    const after = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(after);
    expect(after.defaultPrevented).toBe(true);
    keyboardComesUp();
    putCursorIn(() => field.focus());
    const later = new MouseEvent('mousedown', { bubbles: true, cancelable: true });
    button.dispatchEvent(later);
    expect(later.defaultPrevented).toBe(false);
  });

  it('is not what focus goes back to, and a dialog that opens leaves it the cursor', () => {
    button.focus();
    press('touch');
    keyboard.hold();
    expect(focusBeforeHold(document)).toBe(button);
    const dialog = document.createElement('div');
    const close = document.createElement('button');
    dialog.append(close);
    root.append(dialog);
    moveFocusInto(dialog);
    expect(document.activeElement).toBe(heldField());
    keyboardComesUp();
    putCursorIn(() => field.focus());
    expect(focusBeforeHold(document)).toBe(field);
    moveFocusInto(dialog);
    expect(document.activeElement).toBe(close);
  });
});
