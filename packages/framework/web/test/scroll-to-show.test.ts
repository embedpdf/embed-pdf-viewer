// @vitest-environment happy-dom
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { scrollToShow } from '../src/scroll-to-show';

/** Two boxes that scroll, one in the other, in a page that doesn't. */
let outer: HTMLElement;
let inner: HTMLElement;

/** Lay a box out at (left, top) of what it is in, `width` by `height`. */
function layOut(element: HTMLElement, left: number, top: number, width: number, height: number) {
  const parent = element.parentElement!;
  element.getBoundingClientRect = () => {
    const at = parent === document.body ? { left: 0, top: 0 } : parent.getBoundingClientRect();
    return new DOMRect(
      at.left + left - parent.scrollLeft,
      at.top + top - parent.scrollTop,
      width,
      height,
    );
  };
  Object.defineProperties(element, {
    offsetWidth: { value: width },
    offsetHeight: { value: height },
    clientWidth: { value: width },
    clientHeight: { value: height },
  });
  element.scrollBy = ((by: ScrollToOptions) => {
    element.scrollLeft += by.left!;
    element.scrollTop += by.top!;
  }) as typeof element.scrollBy;
}

/** A caret 20 px tall at (x, y) of the inner box's contents. */
const caretAt = (x: number, y: number) => () => {
  const { left, top } = inner.getBoundingClientRect();
  return new DOMRect(left + x - inner.scrollLeft, top + y - inner.scrollTop, 0, 20);
};

const scrolled = (element: HTMLElement) => [element.scrollLeft, element.scrollTop];

beforeEach(() => {
  document.body.innerHTML = '<div><div></div></div>';
  outer = document.body.firstElementChild as HTMLElement;
  inner = outer.firstElementChild as HTMLElement;
  layOut(outer, 0, 0, 500, 400);
  Object.assign(outer, { scrollLeft: 1000, scrollTop: 1000 });
});

afterEach(() => {
  document.body.innerHTML = '';
});

describe('scrollToShow', () => {
  // The inner box is larger than the outer one, and all of it is laid out: only the outer scrolls.
  it.each([
    ['shows', [150, 200], [0, 0]],
    ['is above', [150, 50], [0, -50]],
    ['is below', [150, 700], [0, 220]],
    ['is to the left', [40, 200], [-60, 0]],
    ['is to the right', [900, 200], [301, 0]],
    ['is above and to the left', [40, 50], [-60, -50]],
  ])('scrolls no further than it takes when the caret %s', (_, [x, y], [dx, dy]) => {
    layOut(inner, 900, 900, 1500, 1500);
    scrollToShow(inner, caretAt(x!, y!));
    expect(scrolled(inner)).toEqual([0, 0]);
    expect(scrolled(outer)).toEqual([1000 + dx!, 1000 + dy!]);
  });

  it('scrolls the inner box first, and the outer one for what is left', () => {
    // The outer box shows the last 50 px of the inner one.
    layOut(inner, 1100, 850, 300, 200);
    scrollToShow(inner, caretAt(10, 600));
    expect(scrolled(inner)).toEqual([0, 420]);
    expect(scrolled(outer)).toEqual([1000, 1000]);
    scrollToShow(inner, caretAt(10, 420));
    expect(scrolled(inner)).toEqual([0, 420]);
    expect(scrolled(outer)).toEqual([1000, 850]);
  });

  it('starts at the top of a part taller than the box', () => {
    layOut(inner, 900, 900, 1500, 1500);
    scrollToShow(inner, () => {
      const { x, y } = caretAt(150, 300)();
      return new DOMRect(x, y, 0, 800);
    });
    expect(scrolled(outer)).toEqual([1000, 1200]);
  });
});
