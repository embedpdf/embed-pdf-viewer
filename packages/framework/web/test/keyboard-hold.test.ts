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
const view = new EventTarget();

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
  });

  const press = (pointerType: string) =>
    button.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true, pointerType }));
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

  it('hands over at the first key of a keyboard that shows nothing on the screen', () => {
    press('touch');
    keyboard.hold();
    putCursorIn(() => field.focus());
    heldField()!.dispatchEvent(new KeyboardEvent('keydown', { bubbles: true, key: 'a' }));
    expect(document.activeElement).toBe(field);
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
