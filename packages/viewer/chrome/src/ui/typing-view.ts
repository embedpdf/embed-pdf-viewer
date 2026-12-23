/**
 * Keeping the field someone types in in view as the on-screen keyboard comes
 * and goes. The keyboard covers the end of what the field is in, which then
 * gets shorter, and a field that takes the cursor from code doesn't scroll
 * into view by itself, so the boxes around it that scroll are watched and
 * scrolled to show it. A sheet and a dialog hear from their layer how much is
 * covered (`viewer-layer.ts`), and always open in the part of the window the
 * user sees. A panel beside or over the pages is where the viewer is, which
 * can be anywhere on a website: it keeps clear of the keyboard itself, and the
 * page around the viewer scrolls to show it ({@link attachKeyboardRoom}).
 */
import { isFromTextField } from '@embedpdf/web';

import { makeRoomToType, scrollPageAround, shownParentOf } from './page-scroll';
import { observeVisibleArea, visibleAreaOf, type VisibleArea } from './screen-edges';

/**
 * Room under the field, in px: Safari floats a bar of its own above the keyboard, over the last
 * of what it says is visible.
 */
const ROOM_BELOW_PX = 64;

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
 * Scroll `field` to the middle of what the user sees of `scroller`, when it's out of it or less
 * than `below` px from its end. With too little of the scroller in view it's scrolled to the
 * middle of the scroller, for the page to bring that into view.
 */
function showIn(scroller: Element, field: Element, below: number): void {
  const visible = visibleAreaOf(scroller);
  const box = scroller.getBoundingClientRect();
  const at = field.getBoundingClientRect();
  let top = Math.max(box.top, visible.top);
  let bottom = Math.min(box.bottom, visible.bottom);
  if (bottom - top < at.height) ({ top, bottom } = box);
  if (at.top >= top && at.bottom + below <= bottom) return;
  scroller.scrollTop += (at.top + at.bottom - top - bottom) / 2;
}

export interface TypingView {
  /** Say what the user sees, each time it may have changed. */
  update(visible: VisibleArea): void;
  stop(): void;
}

/** How the page around the viewer helps to show a field, for a panel that's where the viewer is. */
export interface PageHelp {
  /** The keyboard is up: scroll the page so that there is room above it to type in. */
  makeRoom(): void;
  /** The field is as far in view as the boxes in the viewer can bring it: scroll for the rest. */
  show(field: Element): void;
}

/**
 * Keep the field inside `within` that's typed in with the on-screen keyboard in view. It stays in
 * view as the keyboard goes too, until the user presses something else. The page around the viewer
 * helps (`page`) as the keyboard comes and as code puts the cursor in the field, and not after
 * that: the user can scroll the website while typing.
 */
export function attachTypingView(within: HTMLElement, page?: PageHelp): TypingView {
  let field: Element | null = null;
  let keyboard = false;
  let seen = 0;
  let pressed: EventTarget | undefined;
  let scrollers: Element[] = [];
  const show = () => {
    if (!field) return;
    for (const scroller of scrollers) showIn(scroller, field, keyboard ? ROOM_BELOW_PX : 0);
  };
  // Also heard once when it starts watching, so a field focused with the keyboard up is shown.
  const resizes = new ResizeObserver(show);
  const watch = () => {
    resizes.disconnect();
    scrollers = field ? scrollersOf(field, within) : [];
    if (keyboard) for (const scroller of scrollers) resizes.observe(scroller);
  };
  const reveal = () => {
    if (!field || !page) return;
    if (keyboard) page.makeRoom();
    show();
    page.show(field);
  };
  const onFocusIn = (event: FocusEvent) => {
    field = isFromTextField(event) ? (event.composedPath()[0] as Element) : null;
    watch();
    // A field the user presses is in view, and nothing moves under the press.
    if (keyboard || field !== pressed) reveal();
  };
  const onPointerDown = (event: PointerEvent) => {
    pressed = event.composedPath()[0];
    if (!field || event.composedPath().includes(field)) return;
    field = null;
    watch();
  };
  within.addEventListener('focusin', onFocusIn);
  within.addEventListener('pointerdown', onPointerDown);
  return {
    update: (visible) => {
      const height = visible.bottom - visible.top;
      const cameUp = visible.keyboard && !keyboard;
      const resized = Math.abs(height - seen) > 1;
      keyboard = visible.keyboard;
      seen = height;
      if (cameUp) {
        watch();
        reveal();
      } else if (keyboard && resized) {
        show();
      }
    },
    stop: () => {
      within.removeEventListener('focusin', onFocusIn);
      within.removeEventListener('pointerdown', onPointerDown);
      resizes.disconnect();
    },
  };
}

/** Room around a field the page scrolls into view, in px, without a keyboard. */
const ROOM_AROUND_PX = 16;

/**
 * Keep what's in `panel` above the on-screen keyboard: while it covers the panel's end, the panel
 * is that much padding shorter, and the field being typed in stays in view. Where the viewer is
 * low on the screen, or partly off it, the page around it scrolls as far as it takes. Returns the
 * stop.
 */
export function attachKeyboardRoom(panel: HTMLElement): () => void {
  const pad = (visible: VisibleArea) => {
    const covered = visible.keyboard ? panel.getBoundingClientRect().bottom - visible.bottom : 0;
    panel.style.paddingBottom = covered > 0 ? `${covered}px` : '';
  };
  const typing = attachTypingView(panel, {
    makeRoom: () => {
      makeRoomToType(panel);
      pad(visibleAreaOf(panel));
    },
    show: (field) => {
      const { top, bottom, keyboard } = visibleAreaOf(panel);
      const at = field.getBoundingClientRect();
      const below = keyboard ? ROOM_BELOW_PX : ROOM_AROUND_PX;
      if (at.bottom > bottom) scrollPageAround(panel, at.bottom + below - bottom);
      else if (at.top < top) scrollPageAround(panel, at.top - ROOM_AROUND_PX - top);
    },
  });
  const place = () => {
    const visible = visibleAreaOf(panel);
    pad(visible);
    typing.update(visible);
  };
  place();
  const stopVisible = observeVisibleArea(panel, place);
  return () => {
    stopVisible();
    typing.stop();
  };
}
