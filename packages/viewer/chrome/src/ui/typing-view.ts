/**
 * Keeping the field someone types in in view as the on-screen keyboard comes
 * and goes. The keyboard covers the end of what the field is in, which then
 * gets shorter, and a field that takes the cursor from code doesn't scroll
 * into view by itself, so the boxes around it that scroll are watched and
 * scrolled to show it. A sheet and a dialog hear from their layer how much is
 * covered (`viewer-layer.ts`); a panel beside or over the pages keeps clear
 * of the keyboard itself ({@link attachKeyboardRoom}).
 */
import { isFromTextField } from '@embedpdf/web';

import { observeVisibleArea, visibleAreaOf } from './screen-edges';

/**
 * Room under the field, in px: Safari floats a bar of its own above the keyboard, over the last
 * of what it says is visible.
 */
const ROOM_BELOW_PX = 64;

/** What `element` is in as the page shows it: a slotted element is in its slot. */
const shownParentOf = (element: Element): Element | null =>
  element.assignedSlot ??
  element.parentElement ??
  (element.getRootNode() as Partial<ShadowRoot>).host ??
  null;

/** The boxes from `field` up to `within` that scroll up and down, the closest to the field first. */
function scrollersOf(field: Element, within: Element): Element[] {
  const scrollers: Element[] = [];
  for (let box: Element | null = field; box && box !== within; ) {
    box = shownParentOf(box);
    if (box && /auto|scroll/.test(getComputedStyle(box).overflowY)) scrollers.push(box);
  }
  return scrollers;
}

/**
 * Scroll `field` to the middle of what the user sees of `scroller`, when it's out of it or right
 * at its end.
 */
function showIn(scroller: Element, field: Element): void {
  const visible = visibleAreaOf(scroller);
  const box = scroller.getBoundingClientRect();
  const top = Math.max(box.top, visible.top);
  const bottom = Math.min(box.bottom, visible.bottom);
  const at = field.getBoundingClientRect();
  if (at.top >= top && at.bottom + ROOM_BELOW_PX <= bottom) return;
  scroller.scrollTop += (at.top + at.bottom - top - bottom) / 2;
}

export interface TypingView {
  /**
   * Say whether the on-screen keyboard is up, each time what's visible changes. Without one, the
   * browser's own scrolling is enough.
   */
  update(keyboard: boolean): void;
  stop(): void;
}

/**
 * Keep the field inside `within` that's typed in with the on-screen keyboard in view. It stays in
 * view as the keyboard goes too, until the user presses something else.
 */
export function attachTypingView(within: HTMLElement): TypingView {
  let field: Element | null = null;
  let keyboard = false;
  let scrollers: Element[] = [];
  const show = () => {
    if (field) for (const scroller of scrollers) showIn(scroller, field);
  };
  // Also heard once when it starts watching, so a field focused with the keyboard up is shown.
  const resizes = new ResizeObserver(show);
  const watch = () => {
    resizes.disconnect();
    scrollers = field && keyboard ? scrollersOf(field, within) : [];
    for (const scroller of scrollers) resizes.observe(scroller);
  };
  const onFocusIn = (event: FocusEvent) => {
    field = isFromTextField(event) ? (event.composedPath()[0] as Element) : null;
    watch();
  };
  const onPointerDown = (event: PointerEvent) => {
    if (!field || event.composedPath().includes(field)) return;
    field = null;
    watch();
  };
  within.addEventListener('focusin', onFocusIn);
  within.addEventListener('pointerdown', onPointerDown);
  return {
    update: (up) => {
      const came = up && !keyboard;
      keyboard = up;
      if (came) watch();
      else if (up) show();
    },
    stop: () => {
      within.removeEventListener('focusin', onFocusIn);
      within.removeEventListener('pointerdown', onPointerDown);
      resizes.disconnect();
    },
  };
}

/**
 * Keep what's in `panel` above the on-screen keyboard: while it covers the panel's end, the panel
 * is that much padding shorter, and the field being typed in stays in view. Returns the stop.
 */
export function attachKeyboardRoom(panel: HTMLElement): () => void {
  const typing = attachTypingView(panel);
  const place = () => {
    const { bottom, keyboard } = visibleAreaOf(panel);
    const covered = keyboard ? panel.getBoundingClientRect().bottom - bottom : 0;
    panel.style.paddingBottom = covered > 0 ? `${covered}px` : '';
    typing.update(keyboard);
  };
  place();
  const stopVisible = observeVisibleArea(panel, place);
  return () => {
    stopVisible();
    typing.stop();
  };
}
