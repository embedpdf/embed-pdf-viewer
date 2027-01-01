/**
 * Which view of a document the user pressed last. What the plugins keep (such as the text box
 * someone types in) is one state for the document, however many views show it: what may happen
 * in one view only, such as taking the caret, asks here which one the user is in. The pointer
 * sources note a press before they hand it on, so what the press starts finds it.
 */

/** Each pressed view's latest press, by number: the higher, the later. */
const presses = new WeakMap<Node, number>();
let latest = 0;

/** Note a press in the view `element` holds: a Stage's viewport, or a page on its own. */
export function noteViewPress(element: Node): void {
  latest += 1;
  presses.set(element, latest);
}

/** Whether `element` is in the view of the latest press; also true before any press. */
export function isInPressedView(element: Node): boolean {
  if (latest === 0) return true;
  // Out of a shadow tree through its host.
  for (
    let node: Node | null = element;
    node;
    node = node.parentNode ?? (node as Partial<ShadowRoot>).host ?? null
  ) {
    if (presses.get(node) === latest) return true;
  }
  return false;
}
