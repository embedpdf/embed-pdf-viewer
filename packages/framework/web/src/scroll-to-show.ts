/** How far to scroll for `from` to `to` to show between `start` and `end`: no further than needed. */
function shortfall(from: number, to: number, start: number, end: number): number {
  if (from < start) return from - start;
  return to > end ? Math.min(to - end, from - start) : 0;
}

/**
 * Scroll whatever `element` is in until a part of it shows, the way the browser follows the caret
 * of someone typing: from the inside out, and no further than it takes. `partOf` gives the part's
 * box in the window, and is asked again after every scroll.
 *
 * `scrollIntoView()` can't do this: it takes a whole element, such as a paragraph taller than the
 * window.
 */
export function scrollToShow(element: Element, partOf: () => DOMRect): void {
  const page = element.ownerDocument.scrollingElement;
  let box: Element | null = element;
  while (box) {
    const { left, top } = box.getBoundingClientRect();
    // The page's own box is all of it, not the window it shows through.
    const x = box === page ? 0 : left + box.clientLeft;
    const y = box === page ? 0 : top + box.clientTop;
    const part = partOf();
    box.scrollBy({
      // A caret is measured without a width, but takes a pixel.
      left: shortfall(part.left, Math.max(part.right, part.left + 1), x, x + box.clientWidth),
      top: shortfall(part.top, part.bottom, y, y + box.clientHeight),
      behavior: 'instant',
    });
    box = box.parentElement ?? (box.getRootNode() as Partial<ShadowRoot>).host ?? null;
  }
}
