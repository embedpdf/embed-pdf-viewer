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

/** Where in a field's text a point of the window is, or null when the browser can't say. */
function textIndexAt(field: Element, x: number, y: number): number | null {
  const root = field.getRootNode();
  const shadowRoots = root instanceof ShadowRoot ? [root] : [];
  const position = field.ownerDocument.caretPositionFromPoint?.(x, y, { shadowRoots });
  return position?.offsetNode === field ? position.offset : null;
}

/**
 * Whether the caret of a text field that covers `view` from one side to the other is nearer to the
 * top of it (`y`) or to the left (`x`) than to the other side. False when the browser can't say.
 */
function isCaretNearStart(field: Element, view: DOMRect, axis: 'x' | 'y'): boolean {
  // On another line of a text area, the caret can be anywhere from left to right.
  if (axis === 'x' && field.tagName !== 'INPUT') return false;
  const box = field.getBoundingClientRect();
  const middleX = (Math.max(box.left, view.left) + Math.min(box.right, view.right)) / 2;
  const middleY = (Math.max(box.top, view.top) + Math.min(box.bottom, view.bottom)) / 2;
  // Two points well inside the view: something can lie over its edges.
  const textAt = (part: number) =>
    axis === 'x'
      ? textIndexAt(field, view.left + view.width * part, middleY)
      : textIndexAt(field, middleX, view.top + view.height * part);
  const first = textAt(0.25);
  const last = textAt(0.75);
  if (first === null || last === null) return false;
  const caret = (field as HTMLInputElement | HTMLTextAreaElement).selectionEnd ?? 0;
  // The same at both: the text ends before them, and the caret is in it.
  return Math.abs(caret - first) <= Math.abs(caret - last);
}

/**
 * Pan the camera by what the browser scrolls `viewport`, and let the browser scroll it up and to
 * the left too, for the caret of a field that's out of view there. Returns the detach fn.
 */
export function attachNativeScroll(
  viewport: HTMLElement,
  panBy: (dxViewport: number, dyViewport: number) => void,
): () => void {
  /** Puts a reversed viewport back; null while it isn't reversed. */
  let endReverse: (() => void) | null = null;

  // Put the viewport back and pan the camera as far: the scroll event comes before the frame is
  // painted, so the target shows where the browser meant it to.
  const takeScroll = () => {
    const dx = viewport.scrollLeft;
    const dy = viewport.scrollTop;
    if (dx === 0 && dy === 0) return;
    viewport.scrollLeft = 0;
    viewport.scrollTop = 0;
    panBy(-dx, -dy);
  };

  // A box scrolls only as far as its content goes past its end, never above its start. For the
  // caret of a field above the viewport, the browser would scroll the website around it instead,
  // and the viewer with it. A reversed flex box scrolls the other way, so the viewport is one
  // while the browser looks for the caret.
  const reverseFor = (field: Element) => {
    const box = field.getBoundingClientRect();
    const view = viewport.getBoundingClientRect();
    const up =
      box.top < view.top && (box.bottom <= view.bottom || isCaretNearStart(field, view, 'y'));
    const left =
      box.left < view.left && (box.right <= view.right || isCaretNearStart(field, view, 'x'));
    if (!up && !left) return;

    const { display, flexFlow } = viewport.style;
    viewport.style.display = 'flex';
    viewport.style.flexFlow = `${up ? 'column-reverse' : 'column'} ${left ? 'wrap-reverse' : 'nowrap'}`;
    // Safari scrolls no further than what is in the flow, and the pages are out of it.
    const room = viewport.ownerDocument.createElement('div');
    room.style.flex = 'none';
    room.style.width = `${view.width + (left ? view.right - box.left : 0)}px`;
    room.style.height = `${view.height + (up ? view.bottom - box.top : 0)}px`;
    room.style.visibility = 'hidden';
    viewport.append(room);
    // Firefox scrolls by the layout it already has: reading a size makes it the new one.
    void viewport.scrollHeight;

    const end = () => {
      if (endReverse !== end) return;
      endReverse = null;
      takeScroll();
      viewport.style.display = display;
      viewport.style.flexFlow = flexFlow;
      room.remove();
    };
    endReverse = end;
    // A scroll ends it. When the caret is in view there is none, and Safari scrolls only as it
    // draws the next frame.
    requestAnimationFrame(() => requestAnimationFrame(end));
  };

  const onEdit = (event: Event) => {
    endReverse?.();
    reverseFor(event.composedPath()[0] as Element);
  };
  const onKeyDown = (event: KeyboardEvent) => {
    const field = event.composedPath()[0] as Element;
    // A dropdown has no caret.
    if (CARET_KEYS.has(event.key) && isFromTextField(event) && field.tagName !== 'SELECT') {
      onEdit(event);
    }
  };
  const onScroll = () => (endReverse ?? takeScroll)();
  // The next field can be on the other side.
  const onFocusOut = () => endReverse?.();

  // Captured: a field keeps its keys from the viewer around it by stopping them.
  viewport.addEventListener('beforeinput', onEdit, true);
  viewport.addEventListener('keydown', onKeyDown, true);
  viewport.addEventListener('focusout', onFocusOut);
  viewport.addEventListener('scroll', onScroll);
  return () => {
    endReverse?.();
    viewport.removeEventListener('beforeinput', onEdit, true);
    viewport.removeEventListener('keydown', onKeyDown, true);
    viewport.removeEventListener('focusout', onFocusOut);
    viewport.removeEventListener('scroll', onScroll);
  };
}
