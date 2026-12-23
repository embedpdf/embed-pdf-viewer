/**
 * Which edges of the window the viewer reaches, and the safe-area padding for
 * them; and what the on-screen keyboard leaves of the window, and of the layer
 * sheets and dialogs open in. The numbers are an iPhone's.
 */
import { describe, expect, it } from 'vitest';

import {
  NO_SCREEN_EDGES,
  safeAreaPaddingOf,
  sameScreenEdges,
  screenEdgesOf,
  visibleAreaIn,
} from '../../../chrome/src/ui/screen-edges';
import { layerSpanOf } from '../../../chrome/src/ui/viewer-layer';

const VIEW = { width: 390, height: 844 };

describe('screenEdgesOf', () => {
  it('reaches every edge when the viewer is the whole window', () => {
    expect(screenEdgesOf({ left: 0, top: 0, right: 390, bottom: 844 }, VIEW)).toEqual({
      top: true,
      right: true,
      bottom: true,
      left: true,
    });
  });

  it('reaches none when it sits inside the page', () => {
    expect(screenEdgesOf({ left: 20, top: 80, right: 370, bottom: 600 }, VIEW)).toEqual(
      NO_SCREEN_EDGES,
    );
  });

  it('reaches an edge it is past, while some of it is on screen', () => {
    expect(screenEdgesOf({ left: 0, top: -200, right: 390, bottom: 500 }, VIEW)).toMatchObject({
      top: true,
      bottom: false,
    });
    expect(screenEdgesOf({ left: 0, top: -900, right: 390, bottom: -10 }, VIEW)).toEqual(
      NO_SCREEN_EDGES,
    );
  });

  it('tells equal edges apart from different ones', () => {
    expect(sameScreenEdges(NO_SCREEN_EDGES, { ...NO_SCREEN_EDGES })).toBe(true);
    expect(sameScreenEdges(NO_SCREEN_EDGES, { ...NO_SCREEN_EDGES, bottom: true })).toBe(false);
  });
});

describe('safeAreaPaddingOf', () => {
  it('pads only the reached edges, with the browser inset', () => {
    expect(safeAreaPaddingOf({ top: true, right: false, bottom: true, left: false })).toEqual({
      paddingTop: 'env(safe-area-inset-top, 0px)',
      paddingBottom: 'env(safe-area-inset-bottom, 0px)',
    });
  });

  it('pads only the sides asked for', () => {
    const all = { top: true, right: true, bottom: true, left: true };
    expect(Object.keys(safeAreaPaddingOf(all, ['bottom']))).toEqual(['paddingBottom']);
  });
});

describe('visibleAreaIn', () => {
  /** iOS Safari on an iPhone 17: a window 714 px tall, 384 px of it above the keyboard. */
  const WINDOW = 714;

  it('is the whole window without a keyboard, or without a browser that says', () => {
    const whole = { top: 0, bottom: WINDOW, keyboard: false };
    expect(visibleAreaIn(WINDOW, 0, { pageTop: 0, height: WINDOW, scale: 1 })).toEqual(whole);
    expect(visibleAreaIn(WINDOW, 900, { pageTop: 900, height: WINDOW, scale: 1 })).toEqual(whole);
    expect(visibleAreaIn(WINDOW, 0, null)).toEqual(whole);
  });

  it('ends at the keyboard', () => {
    expect(visibleAreaIn(WINDOW, 0, { pageTop: 0, height: 384, scale: 1 })).toEqual({
      top: 0,
      bottom: 384,
      keyboard: true,
    });
  });

  it('counts the scroll Safari shows a field with once', () => {
    // Safari has scrolled the page 330 px, and says so in the page's scroll and in its own.
    expect(visibleAreaIn(WINDOW, 330, { pageTop: 330, height: 384, scale: 1 })).toEqual({
      top: 0,
      bottom: 384,
      keyboard: true,
    });
    // A moment earlier only the page's scroll says it.
    expect(visibleAreaIn(WINDOW, 330, { pageTop: 0, height: 384, scale: 1 })).toMatchObject({
      top: 0,
      bottom: 384,
    });
  });

  it('starts lower when the view moved down over a page that stayed', () => {
    expect(visibleAreaIn(WINDOW, 200, { pageTop: 300, height: 384, scale: 1 })).toEqual({
      top: 100,
      bottom: 484,
      keyboard: true,
    });
  });

  it('takes a bar of the browser for no keyboard', () => {
    expect(visibleAreaIn(WINDOW, 0, { pageTop: 0, height: 660, scale: 1 })).toEqual({
      top: 0,
      bottom: 660,
      keyboard: false,
    });
  });

  it('is the whole window while the page is zoomed in', () => {
    expect(visibleAreaIn(WINDOW, 0, { pageTop: 120, height: 357, scale: 2 })).toEqual({
      top: 0,
      bottom: WINDOW,
      keyboard: false,
    });
  });
});

describe('layerSpanOf', () => {
  const WINDOW = 714;
  const OPEN = { top: 0, bottom: WINDOW, keyboard: false };
  const KEYBOARD = { top: 0, bottom: 384, keyboard: true };

  it('is the part of the viewer in the window', () => {
    expect(layerSpanOf({ top: 0, bottom: WINDOW }, WINDOW, OPEN)).toEqual({
      top: 0,
      bottom: WINDOW,
      covered: 0,
    });
    expect(layerSpanOf({ top: -100, bottom: 500 }, WINDOW, OPEN)).toEqual({
      top: 0,
      bottom: 500,
      covered: 0,
    });
  });

  it('says how much of its end the keyboard covers', () => {
    expect(layerSpanOf({ top: 0, bottom: WINDOW }, WINDOW, KEYBOARD)).toEqual({
      top: 0,
      bottom: WINDOW,
      covered: 330,
    });
    // A viewer that ends above the keyboard isn't covered.
    expect(layerSpanOf({ top: 0, bottom: 300 }, WINDOW, KEYBOARD).covered).toBe(0);
  });

  it('reaches up over the page when the viewer has no room above the keyboard', () => {
    expect(layerSpanOf({ top: 400, bottom: 900 }, WINDOW, KEYBOARD)).toEqual({
      top: 64,
      bottom: WINDOW,
      covered: 330,
    });
  });

  it('leaves a viewer that is off screen where it is', () => {
    expect(layerSpanOf({ top: 800, bottom: 1200 }, WINDOW, KEYBOARD)).toEqual({
      top: 800,
      bottom: WINDOW,
      covered: 0,
    });
  });
});
