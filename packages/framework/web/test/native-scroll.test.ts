// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { attachNativeScroll } from '../src/native-scroll';

/** The frames asked for, drawn by hand. */
let frames: FrameRequestCallback[] = [];
const drawFrame = () => frames.splice(0).forEach((callback) => callback(0));

/** The boxes moved right now, and how far: what no style of theirs shows. */
const moved = new Map<Element, { x: number; y: number }>();

beforeEach(() => {
  frames = [];
  vi.stubGlobal('requestAnimationFrame', (callback: FrameRequestCallback) => frames.push(callback));
  Element.prototype.animate = function (this: Element, style) {
    const { marginLeft, marginTop, translate } = style as Record<string, string>;
    const [x, y] = translate?.split(' ') ?? [marginLeft, marginTop];
    moved.set(this, { x: parseFloat(x!), y: parseFloat(y!) });
    return { cancel: () => moved.delete(this) } as unknown as Animation;
  };
});

afterEach(() => {
  vi.unstubAllGlobals();
  Reflect.deleteProperty(Element.prototype, 'animate');
  moved.clear();
  document.body.innerHTML = '';
});

const VIEW = { width: 800, height: 600 };

/** A viewport at (10, 20) with a page in it, whose control `#field` is at `box`. */
function surface(
  box: DOMRect,
  { field: markup = '<input id="field" />', beside = '', direction = 'ltr' } = {},
) {
  document.body.innerHTML = `<div id="viewport" style="direction: ${direction}">
    <div id="page" style="position: absolute">${markup}</div>${beside}</div>`;
  const viewport = document.getElementById('viewport')!;
  const field = document.getElementById('field')!;
  viewport.getBoundingClientRect = () => new DOMRect(10, 20, VIEW.width, VIEW.height);
  field.getBoundingClientRect = () => box;
  const markupBefore = viewport.innerHTML;
  const panBy = vi.fn();
  const detach = attachNativeScroll(viewport, panBy);
  const scrolled = () => ({ x: viewport.scrollLeft, y: viewport.scrollTop });
  return {
    field,
    panBy,
    detach,
    scrolled,
    type: () => field.dispatchEvent(new InputEvent('beforeinput', { bubbles: true })),
    press: (key: string) =>
      field.dispatchEvent(new KeyboardEvent('keydown', { key, bubbles: true })),
    /** The browser scrolls the viewport this much further. */
    scroll: (dx: number, dy: number) => {
      viewport.scrollLeft += dx;
      viewport.scrollTop += dy;
      viewport.dispatchEvent(new Event('scroll'));
    },
    /** Whether the browser can scroll back, up or to the left. */
    hasRoom: () => scrolled().x !== 0 || scrolled().y !== 0,
    /** Nothing is left of the room. */
    expectAsBefore: () => {
      expect(scrolled()).toEqual({ x: 0, y: 0 });
      expect(moved.size).toBe(0);
      expect(viewport.innerHTML).toBe(markupBefore);
    },
  };
}

const page = () => document.getElementById('page')!;

const ABOVE = new DOMRect(100, -900, 200, 30);
const LEFT = new DOMRect(-900, 300, 200, 30);
const IN_VIEW = new DOMRect(100, 300, 200, 30);

describe('attachNativeScroll', () => {
  it.each([
    ['above', ABOVE, { x: 0, y: 920 }],
    ['to the left', LEFT, { x: 910, y: 0 }],
    ['above and to the left', new DOMRect(-900, -900, 200, 30), { x: 910, y: 920 }],
    ['larger than the view', new DOMRect(-100, -500, 1500, 2000), { x: 110, y: 520 }],
  ])('makes room to scroll back for a field %s, and looks the same', (_, box, needed) => {
    const { type, scrolled } = surface(box);
    type();
    expect(scrolled().x).toBeGreaterThanOrEqual(needed.x);
    expect(scrolled().y).toBeGreaterThanOrEqual(needed.y);
    // Scrolled as far as the page is moved: it shows where it was.
    expect(moved.get(page())).toEqual(scrolled());
  });

  it.each([
    ['up', 0, -950],
    ['to the left', -950, 0],
    ['down', 0, 300],
    ['to the right', 300, 0],
    ['both ways', -950, 300],
  ])('gives the camera a scroll %s, and puts everything back', (_, dx, dy) => {
    const { panBy, type, scroll, expectAsBefore } = surface(new DOMRect(-900, -900, 2500, 2500));
    type();
    scroll(dx, dy);
    expect(panBy).toHaveBeenCalledTimes(1);
    const [[x, y]] = panBy.mock.calls as [[number, number]];
    expect([x + dx, y + dy]).toEqual([0, 0]);
    expectAsBefore();
  });

  it('makes the room on the right in a viewport that reads right to left', () => {
    const { type, scrolled } = surface(new DOMRect(1500, 300, 200, 30), { direction: 'rtl' });
    type();
    expect(scrolled().x).toBeLessThanOrEqual(-890);
    expect(moved.get(page())).toEqual(scrolled());
  });

  it.each([
    ['in view', IN_VIEW],
    ['below', new DOMRect(100, 1500, 200, 30)],
    ['to the right', new DOMRect(1500, 300, 200, 30)],
  ])('changes nothing for a field %s, which the browser can scroll to', (_, box) => {
    const { type, expectAsBefore } = surface(box);
    type();
    expectAsBefore();
  });

  it('counts no scroll of its own', () => {
    const { panBy, type, scroll, hasRoom } = surface(ABOVE);
    type();
    // The event of the scroll that made the room.
    scroll(0, 0);
    expect(hasRoom()).toBe(true);
    drawFrame();
    // The event of the scroll that took it away.
    scroll(0, 0);
    expect(panBy).not.toHaveBeenCalled();
  });

  it('ends with the next frame when the caret shows and nothing scrolls', () => {
    const { panBy, type, expectAsBefore } = surface(ABOVE);
    type();
    drawFrame();
    expectAsBefore();
    expect(panBy).not.toHaveBeenCalled();
  });

  it('ends a frame later in Safari, which scrolls while it draws the first', () => {
    vi.stubGlobal('GestureEvent', class {});
    const { type, hasRoom, expectAsBefore } = surface(ABOVE);
    type();
    drawFrame();
    expect(hasRoom()).toBe(true);
    drawFrame();
    expectAsBefore();
  });

  it('starts over with every key, and hands on what the last one scrolled', () => {
    const { panBy, type, scrolled, expectAsBefore } = surface(ABOVE);
    type();
    const room = scrolled();
    // The browser scrolled, and the next key comes before the event of it.
    document.getElementById('viewport')!.scrollTop -= 950;
    type();
    expect(panBy.mock.calls).toEqual([[-0, 950]]);
    expect(scrolled()).toEqual(room);
    drawFrame();
    expectAsBefore();
  });

  it('follows a paste, and the keys that move the caret, but no other key', () => {
    const { field, press, hasRoom } = surface(ABOVE);
    for (const key of ['Shift', 'Escape', 'Tab', 'c']) press(key);
    expect(hasRoom()).toBe(false);
    press('ArrowLeft');
    expect(hasRoom()).toBe(true);
    drawFrame();
    field.dispatchEvent(new Event('paste', { bubbles: true }));
    expect(hasRoom()).toBe(true);
  });

  it('leaves the arrow keys of a dropdown alone', () => {
    const { press, expectAsBefore } = surface(ABOVE, { field: '<select id="field"></select>' });
    press('ArrowDown');
    expectAsBefore();
  });

  it('ends when the focus moves on: the next field can be on the other side', () => {
    const { field, type, expectAsBefore } = surface(ABOVE);
    type();
    field.dispatchEvent(new FocusEvent('focusout', { bubbles: true }));
    expectAsBefore();
  });

  it('detach puts everything back and listens no more', () => {
    const { type, detach, expectAsBefore } = surface(ABOVE);
    type();
    detach();
    expectAsBefore();
    type();
    expectAsBefore();
  });

  it('moves every box the viewport places, once, and none that is fixed to the window', () => {
    // happy-dom gives no value for a style that isn't set.
    const plain = 'position: static; transform: none';
    const { type, scrolled } = surface(ABOVE, {
      beside: `
        <div id="fixed" style="position: fixed"></div>
        <div id="host" style="display: contents"><i id="hosted" style="position: absolute"></i></div>
        <div id="wrapper" style="${plain}"><i id="wrapped" style="position: absolute"></i>
          <i id="wrapped-fixed" style="position: fixed"></i></div>
        <div id="placed" style="position: relative"><i style="position: absolute"></i></div>`,
    });
    type();
    expect([...moved.keys()].map((box) => box.id)).toEqual(['page', 'hosted', 'wrapped', 'placed']);
    for (const by of moved.values()) expect(by).toEqual(scrolled());
  });
});
