/**
 * Scrolling the page around the viewer. A viewer is often a part of a website: some of it can be
 * off screen, or behind the on-screen keyboard, and only the page around it can bring that into
 * view. What the user can't scroll isn't scrolled either.
 */
import { visibleAreaOf } from './screen-edges';

/** What `element` is in as the page shows it: a slotted element is in its slot. */
export const shownParentOf = (element: Element): Element | null =>
  element.assignedSlot ??
  element.parentElement ??
  (element.getRootNode() as Partial<ShadowRoot>).host ??
  null;

const SCROLLS = /auto|scroll/;

/** Whether the user can scroll the window: a page that hides its overflow keeps it still. */
function windowScrolls(doc: Document): boolean {
  const { documentElement, body } = doc;
  const own = getComputedStyle(documentElement).overflowY;
  // The body's overflow stands for the window's when the root says nothing.
  const overflow = own === 'visible' && body ? getComputedStyle(body).overflowY : own;
  return overflow !== 'hidden' && overflow !== 'clip';
}

/**
 * What the user can scroll to move `element` over the screen, the closest first. Something fixed
 * to the window on the way, such as a website's own dialog, moves with nothing around it.
 */
function scrollersAround(element: Element): Element[] {
  const doc = element.ownerDocument;
  const scrollers: Element[] = [];
  for (let box: Element | null = element; box; ) {
    if (getComputedStyle(box).position === 'fixed') return scrollers;
    box = shownParentOf(box);
    if (!box || box === doc.body || box === doc.documentElement) break;
    if (SCROLLS.test(getComputedStyle(box).overflowY)) scrollers.push(box);
  }
  if (doc.scrollingElement && windowScrolls(doc)) scrollers.push(doc.scrollingElement);
  return scrollers;
}

/** Move `element` up over the screen by `by` px (down when negative), as far as the page allows. */
export function scrollPageAround(element: Element, by: number): void {
  let left = by;
  for (const scroller of scrollersAround(element)) {
    if (Math.abs(left) < 1) return;
    const { scrollTop, scrollHeight, clientHeight } = scroller;
    const move = Math.max(-scrollTop, Math.min(left, scrollHeight - clientHeight - scrollTop));
    // At once, whatever the page's own `scroll-behavior`: what's measured next counts on it.
    scroller.scrollBy({ top: move, behavior: 'instant' });
    left -= move;
  }
}

/** Px to have above the on-screen keyboard at least, where the window has them. */
export const ROOM_TO_TYPE_PX = 320;

/** Scroll the page until enough of `element` is above the on-screen keyboard to type in. */
export function makeRoomToType(element: Element): void {
  const visible = visibleAreaOf(element);
  const box = element.getBoundingClientRect();
  const room = Math.min(ROOM_TO_TYPE_PX, box.height, visible.bottom - visible.top);
  if (box.top + room > visible.bottom) {
    scrollPageAround(element, box.top + room - visible.bottom);
  } else if (box.bottom - room < visible.top) {
    scrollPageAround(element, box.bottom - room - visible.top);
  }
}
