/** How far to scroll for `from` to `to` to show in a view of `size`: no further than needed. */
function shortfall(from: number, to: number, size: number): number {
  if (from < 0) return from;
  return to > size ? Math.min(to - size, from) : 0;
}

/** What `box` is in, also when that is around a shadow tree. */
const around = (box: Element): Element | null =>
  box.parentElement ?? (box.getRootNode() as Partial<ShadowRoot>).host ?? null;

/** How CSS scales and turns `box`, with everything it is in. */
function scaleAndTurnOf(box: Element): DOMMatrix {
  const own = new DOMMatrix(getComputedStyle(box).transform);
  const outer = around(box);
  return outer ? scaleAndTurnOf(outer).multiply(own) : own;
}

/**
 * Where `part` of the window is in the view of `box`, in the pixels `box` scrolls by. A place in
 * the window counts how CSS scales and turns the box; its own sizes and its scrolling don't.
 */
function inViewOf(box: HTMLElement, part: DOMRect): DOMRect {
  const { a, b, c, d } = scaleAndTurnOf(box).inverse();
  // Measured from the middle of the box: that stays the middle, however the box is turned.
  const drawn = box.getBoundingClientRect();
  const dx = part.left + part.width / 2 - (drawn.left + drawn.width / 2);
  const dy = part.top + part.height / 2 - (drawn.top + drawn.height / 2);
  const width = Math.abs(a) * part.width + Math.abs(c) * part.height;
  const height = Math.abs(b) * part.width + Math.abs(d) * part.height;
  return new DOMRect(
    a * dx + c * dy - width / 2 + box.offsetWidth / 2 - box.clientLeft,
    b * dx + d * dy - height / 2 + box.offsetHeight / 2 - box.clientTop,
    width,
    height,
  );
}

/**
 * Scroll whatever `element` is in until a part of it shows, the way the browser follows the caret
 * of someone typing: from the inside out, and no further than it takes. `partOf` gives the part's
 * box in the window, and is asked again after every scroll.
 *
 * `scrollIntoView()` can't do this: it takes a whole element, such as a paragraph taller than the
 * window.
 */
export function scrollToShow(element: HTMLElement, partOf: () => DOMRect): void {
  const page = element.ownerDocument.scrollingElement;
  for (let box: Element | null = element; box; box = around(box)) {
    // The page's own box is all of it, not the window it shows through.
    const part = box === page ? partOf() : inViewOf(box as HTMLElement, partOf());
    box.scrollBy({
      // A caret is measured without a width, but takes a pixel.
      left: shortfall(part.left, Math.max(part.right, part.left + 1), box.clientWidth),
      top: shortfall(part.top, part.bottom, box.clientHeight),
      behavior: 'instant',
    });
  }
}
