/** Telling a key or a copy meant for a text field from one meant for the viewer around it. */

/**
 * Whether an event comes from a text field: an input, a text area, a select or editable
 * content. Read from the event's first target, so a field inside a shadow root counts too
 * (a listener on the document sees the shadow host as the target).
 */
export function isFromTextField(event: Event): boolean {
  const element = (event.composedPath?.()[0] ?? event.target) as HTMLElement | null;
  if (!element || !element.tagName) return false;
  return (
    element.tagName === 'INPUT' ||
    element.tagName === 'TEXTAREA' ||
    element.tagName === 'SELECT' ||
    element.isContentEditable
  );
}

const CONTROLS =
  'button, a[href], summary, [role="button"], [role="link"], [role="menuitem"], ' +
  '[role="menuitemcheckbox"], [role="menuitemradio"], [role="tab"], [role="option"], ' +
  '[role="checkbox"], [role="radio"], [role="switch"], [role="treeitem"], [role="slider"]';

/**
 * Whether a key press is one its target acts on by itself: Space or Enter, alone or with
 * Shift, on a button, a link or another control. A shortcut on such a key (Space scrolling a
 * screen down) leaves it to the control. Read from the event's first target, as
 * {@link isFromTextField} does.
 */
export function isPressOfControl(event: KeyboardEvent): boolean {
  if (event.ctrlKey || event.metaKey || event.altKey) return false;
  if (event.key !== ' ' && event.key !== 'Enter' && event.code !== 'Space') return false;
  const element = (event.composedPath?.()[0] ?? event.target) as HTMLElement | null;
  return !!element && typeof element.closest === 'function' && element.closest(CONTROLS) !== null;
}
