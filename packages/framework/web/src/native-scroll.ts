/**
 * The scrolls the browser makes in a Stage's viewport, handed to the camera.
 *
 * The camera is the only scroll. The viewport clips (`overflow: hidden`), yet the browser still
 * scrolls it to show something inside: a field reached with Tab, an element code calls `focus()`
 * or `scrollIntoView()` on, the caret of a field someone types in. The camera never hears of that
 * offset, so the pages would stay shifted under it, out of reach of every scroll after.
 */
import { isFromTextField } from './text-field-event';

/** The keys that move the caret, which the browser then scrolls to as it does for typing. */
const CARET_KEYS = new Set([
  'ArrowLeft',
  'ArrowRight',
  'ArrowUp',
  'ArrowDown',
  'Home',
  'End',
  'PageUp',
  'PageDown',
]);

type Move = [box: Element, style: PropertyIndexedKeyframes];

/** What moves everything in `parent`, a Stage's viewport, by (x, y) in the layout. */
function movesIn(parent: Element, x: number, y: number): Move[] {
  return [...parent.children].flatMap((box): Move[] => {
    const style = getComputedStyle(box);
    const { display, position, transform } = style;
    if (display === 'contents') return movesIn(box, x, y);
    // Fixed to the window: no scroll of the viewport moves it either.
    if (position === 'fixed') return [];

    // Margins, not a transform: that would change what a fixed box inside stands on.
    const by = (margin: string, px: number) => `${(parseFloat(margin) || 0) + px}px`;
    const margins = {
      marginLeft: by(style.marginLeft, x),
      marginRight: by(style.marginRight, -x),
      marginTop: by(style.marginTop, y),
      marginBottom: by(style.marginBottom, -y),
    };
    // Without height, the margins of a box in the flow run into those of the next one.
    const flat = position !== 'absolute' && box.clientHeight === 0;
    if (position !== 'static' || transform !== 'none') {
      return [[box, flat ? { translate: `${x}px ${y}px`, composite: 'add' } : margins]];
    }
    // A plain box takes along all but its absolute boxes: the viewport places those as well.
    const absolute = movesIn(box, x, y).filter(
      ([inside]) => getComputedStyle(inside).position === 'absolute',
    );
    return flat ? absolute : [[box, margins], ...absolute];
  });
}

/**
 * Pan the camera by what the browser scrolls `viewport`, and let the browser scroll it up and to
 * the left too, for the caret of a field that's out of view there. Returns the detach fn.
 */
export function attachNativeScroll(
  viewport: HTMLElement,
  panBy: (dxViewport: number, dyViewport: number) => void,
): () => void {
  /** How far the viewport is scrolled when the browser scrolled nothing: past the room, if any. */
  let rest = { left: 0, top: 0 };
  /** Takes the room before the pages away; null while there is none. */
  let closeRoom: (() => void) | null = null;

  const scrollTo = (left: number, top: number) =>
    viewport.scrollTo({ left, top, behavior: 'instant' });

  // Put the viewport back and pan the camera as far: the scroll event comes before the frame is
  // painted, so the target shows where the browser meant it to.
  const takeScroll = () => {
    const dx = viewport.scrollLeft - rest.left;
    const dy = viewport.scrollTop - rest.top;
    closeRoom?.();
    scrollTo(0, 0);
    if (dx !== 0 || dy !== 0) panBy(-dx, -dy);
  };
  const endRoom = () => {
    if (closeRoom) takeScroll();
  };

  // A box scrolls only towards its end, never above its start. For the caret of a field above the
  // viewport, the browser would scroll the website around it instead, and the viewer with it. So
  // while the browser looks for the caret there is room before the pages: everything in the
  // viewport is moved on, and the viewport is scrolled as far, which looks the same.
  const makeRoom = (field: Element) => {
    const box = field.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    // In a right-to-left viewport, the start is on the right.
    const forward = getComputedStyle(viewport).direction === 'rtl' ? -1 : 1;
    const before = forward === 1 ? view.left - box.left : box.right - view.right;
    const above = view.top - box.top;
    if (before <= 0 && above <= 0) return;

    const roomFor = (px: number, size: number) => (px > 0 ? Math.ceil(px + size) : 0);
    const x = roomFor(before, view.width) * forward;
    const y = roomFor(above, view.height);
    const moves = movesIn(viewport, x, y).map(([element, style]) =>
      // An animation starts no transition, and holds while a framework writes the box's style.
      element.animate(style, { duration: 0, fill: 'forwards' }),
    );
    // The pages may not reach far enough to scroll this far.
    const room = viewport.ownerDocument.createElement('div');
    Object.assign(room.style, {
      position: 'absolute',
      insetInlineStart: '0',
      top: '0',
      width: `${Math.abs(x) + view.width}px`,
      height: `${y + view.height}px`,
      visibility: 'hidden',
    });
    viewport.append(room);
    scrollTo(x, y);
    rest = { left: viewport.scrollLeft, top: viewport.scrollTop };

    const close = () => {
      moves.forEach((move) => move.cancel());
      room.remove();
      rest = { left: 0, top: 0 };
      closeRoom = null;
    };
    closeRoom = close;
    // The scroll is made by the next frame, so the room is gone before that is painted: at some
    // zooms of the browser its text would look a little different. Only Safari, which alone has
    // `GestureEvent`, scrolls while it draws that frame. With the caret in view nothing scrolls.
    const finish = () => {
      if (closeRoom === close) takeScroll();
    };
    requestAnimationFrame('GestureEvent' in window ? () => requestAnimationFrame(finish) : finish);
  };

  const onEdit = (event: Event) => {
    endRoom();
    makeRoom(event.composedPath()[0] as Element);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const field = event.composedPath()[0] as Element;
    // A dropdown has no caret.
    if (CARET_KEYS.has(event.key) && isFromTextField(event) && field.tagName !== 'SELECT') {
      onEdit(event);
    }
  };
  const onScroll = () => {
    // Scrolling past the room gives an event too.
    if (viewport.scrollLeft !== rest.left || viewport.scrollTop !== rest.top) takeScroll();
  };

  // Captured: a field keeps its keys from the viewer around it by stopping them.
  viewport.addEventListener('beforeinput', onEdit, true);
  // A comment's editor puts in what is pasted by itself, which gives no `beforeinput`.
  viewport.addEventListener('paste', onEdit, true);
  viewport.addEventListener('keydown', onKeyDown, true);
  // The next field can be on the other side.
  viewport.addEventListener('focusout', endRoom);
  viewport.addEventListener('scroll', onScroll);
  return () => {
    endRoom();
    viewport.removeEventListener('beforeinput', onEdit, true);
    viewport.removeEventListener('paste', onEdit, true);
    viewport.removeEventListener('keydown', onKeyDown, true);
    viewport.removeEventListener('focusout', endRoom);
    viewport.removeEventListener('scroll', onScroll);
  };
}
