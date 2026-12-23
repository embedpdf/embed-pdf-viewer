/** What of the browser window there is to use: its size, and whether a keyboard covers part of it. */

/**
 * The window's size, without its scrollbars. The root element has it, and on a page without a
 * doctype the body: the root is then as tall as the page.
 */
export function windowSizeOf(doc: Document): { width: number; height: number } {
  const root = doc.compatMode === 'BackCompat' && doc.body ? doc.body : doc.documentElement;
  return { width: root.clientWidth, height: root.clientHeight };
}

/** How much of the window has to be covered for it to be a keyboard, not a bar of the browser's. */
const KEYBOARD_MIN_PX = 120;

/**
 * Whether the on-screen keyboard covers part of a window `height` px tall. It covers the window
 * without making it smaller, so only `view`, the window's `visualViewport`, tells. That of a frame
 * never does.
 */
export function isKeyboardOver(
  height: number,
  view: { readonly height: number; readonly scale: number } | null | undefined,
): boolean {
  // Zoomed in by a pinch, `view` is the smaller part the user looks at.
  return !!view && height - view.height * view.scale >= KEYBOARD_MIN_PX;
}
