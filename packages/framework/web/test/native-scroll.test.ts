// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { attachNativeScroll } from '../src/native-scroll';

const rect = (left: number, top: number, width: number, height: number) =>
  new DOMRect(left, top, width, height);

/** The frames asked for, drawn by hand. */
let frames: FrameRequestCallback[] = [];
const drawFrame = () => frames.splice(0).forEach((callback) => callback(0));

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(document, 'caretPositionFromPoint');
  document.body.innerHTML = '';
});

/** A viewport of 800 by 600 at (10, 20) with `markup` in it: a control `#field` where `box` says. */
function surface(box: DOMRect, markup = '<input id="field" />') {
  document.body.innerHTML = `<div id="viewport">${markup}</div>`;
  const viewport = document.getElementById('viewport')!;
  const field = document.getElementById('field') as HTMLInputElement;
  viewport.getBoundingClientRect = () => rect(10, 20, 800, 600);
  field.getBoundingClientRect = () => box;
  const panBy = vi.fn();
  const detach = attachNativeScroll(viewport, panBy);
  return {
    viewport,
    field,
    panBy,
    detach,
    type: () => field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true })),
    press: (key: string) =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
    /** The browser scrolls the viewport. */
    scroll: (left: number, top: number) => {
      viewport.scrollLeft = left;
      viewport.scrollTop = top;
      viewport.dispatchEvent(new Event('scroll'));
    },
  };
}

const ABOVE = rect(100, -900, 200, 30);
const IN_VIEW = rect(100, 300, 200, 30);

describe('attachNativeScroll', () => {
  it.each([
    ['above', ABOVE, 'column-reverse nowrap'],
    ['to the left', rect(-900, 300, 200, 30), 'column wrap-reverse'],
    ['above and to the left', rect(-900, -900, 200, 30), 'column-reverse wrap-reverse'],
  ])('lets the browser scroll to a field %s that is typed in', (_, box, flexFlow) => {
    const { viewport, panBy, type, scroll } = surface(box);
    type();
    expect(viewport.style.display).toBe('flex');
    expect(viewport.style.flexFlow).toBe(flexFlow);

    // The browser scrolls to the caret: the camera takes it, and the viewport is as it was.
    scroll(-40, -950);
    expect(panBy.mock.calls).toEqual([[40, 950]]);
    expect([viewport.scrollLeft, viewport.scrollTop]).toEqual([0, 0]);
    expect(viewport.style.display).toBe('');
    expect(viewport.style.flexFlow).toBe('');
    expect(viewport.childElementCount).toBe(1);
  });

  it.each([
    ['in view', IN_VIEW],
    ['below', rect(100, 1500, 200, 30)],
    ['to the right', rect(1500, 300, 200, 30)],
  ])('leaves the viewport alone for a field %s', (_, box) => {
    const { viewport, type } = surface(box);
    type();
    expect(viewport.style.display).toBe('');
    expect(viewport.childElementCount).toBe(1);
  });

  it('ends without a scroll once the browser drew the next frame', () => {
    const { viewport, panBy, type } = surface(ABOVE);
    viewport.style.display = 'grid';
    type();
    drawFrame();
    expect(viewport.style.display).toBe('flex');
    drawFrame();
    expect(viewport.style.display).toBe('grid');
    expect(viewport.childElementCount).toBe(1);
    expect(panBy).not.toHaveBeenCalled();
  });

  it('follows the keys that move the caret, and no other key', () => {
    const { viewport, press } = surface(ABOVE);
    for (const key of ['Shift', 'Escape', 'Tab', 'c']) press(key);
    expect(viewport.style.display).toBe('');
    press('ArrowLeft');
    expect(viewport.style.display).toBe('flex');
  });

  it('leaves the arrow keys of a dropdown alone', () => {
    const { viewport, press } = surface(ABOVE, '<select id="field"></select>');
    press('ArrowDown');
    expect(viewport.style.display).toBe('');
  });

  it('ends when the focus moves on: the next field can be on the other side', () => {
    const { viewport, field, type } = surface(ABOVE);
    type();
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    expect(viewport.style.display).toBe('');
  });

  it.each([
    ['its first lines', 10, 'flex'],
    ['its last lines', 390, ''],
  ])('in a text area taller than the viewport, goes by the caret: in %s', (_, caret, display) => {
    const { viewport, field, type } = surface(
      rect(100, -500, 300, 2000),
      '<textarea id="field"></textarea>',
    );
    field.value = 'x'.repeat(400);
    field.setSelectionRange(caret, caret);
    // The viewport shows the characters 100 to 250.
    document.caretPositionFromPoint = (_x, y) =>
      ({ offsetNode: field, offset: 100 + (y - 20) / 4 }) as unknown as CaretPosition;
    type();
    expect(viewport.style.display).toBe(display);
  });

  it('detach puts the viewport back and listens no more', () => {
    const { viewport, type, detach } = surface(ABOVE);
    type();
    detach();
    expect(viewport.style.display).toBe('');
    type();
    expect(viewport.style.display).toBe('');
  });
});
