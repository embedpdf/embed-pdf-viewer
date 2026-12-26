// @vitest-environment happy-dom
import { describe, expect, it } from 'vitest';
import { isKeyboardOver, windowSizeOf } from '../src/window-view';

describe("the window's size", () => {
  const page = (compatMode: string) =>
    ({
      compatMode,
      documentElement: { clientWidth: 805, clientHeight: compatMode === 'CSS1Compat' ? 800 : 2103 },
      body: { clientWidth: 805, clientHeight: compatMode === 'CSS1Compat' ? 2103 : 800 },
    }) as Document;

  it('is what the root element says', () => {
    expect(windowSizeOf(page('CSS1Compat'))).toEqual({ width: 805, height: 800 });
  });

  it('is what the body says on a page without a doctype, whose root is as tall as the page', () => {
    expect(windowSizeOf(page('BackCompat'))).toEqual({ width: 805, height: 800 });
  });
});

describe('the keyboard over the window', () => {
  it('covers a good part of it', () => {
    expect(isKeyboardOver(714, { height: 384, scale: 1 })).toBe(true);
    expect(isKeyboardOver(714, { height: 714, scale: 1 })).toBe(false);
  });

  it("is not a bar of the browser's", () => {
    expect(isKeyboardOver(754, { height: 714, scale: 1 })).toBe(false);
  });

  it('is not a pinch that zooms in', () => {
    expect(isKeyboardOver(800, { height: 400, scale: 2 })).toBe(false);
    expect(isKeyboardOver(800, { height: 210, scale: 2 })).toBe(true);
  });

  it('is unknown without `visualViewport`', () => {
    expect(isKeyboardOver(714, null)).toBe(false);
  });
});
