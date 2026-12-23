/**
 * Which edges of the window the viewer reaches, and the padding that keeps
 * what sits at those edges clear of the notch, the rounded corners and the
 * home bar. The padding is the browser's `env(safe-area-inset-*)`, which is
 * zero unless the page lets content under those areas (`viewport-fit=cover`),
 * so it changes nothing on an ordinary page. The viewer reaches an edge when
 * its box is at that edge of the window or past it, as in full screen or as
 * the whole page of a phone app.
 *
 * And how much of the window the user sees while an on-screen keyboard covers
 * the rest of it ({@link visibleAreaOf}).
 */
import { observeClientGeometry } from '@embedpdf/web';

/** For each edge of the window, whether the viewer reaches it. */
export interface ScreenEdges {
  readonly top: boolean;
  readonly right: boolean;
  readonly bottom: boolean;
  readonly left: boolean;
}

export const NO_SCREEN_EDGES: ScreenEdges = {
  top: false,
  right: false,
  bottom: false,
  left: false,
};

/** A box in window px. */
export interface ScreenBox {
  readonly left: number;
  readonly top: number;
  readonly right: number;
  readonly bottom: number;
}

/** How close to the window's edge a box counts as reaching it, for rounding. */
const EDGE_TOLERANCE_PX = 1;

/** The edges of a `width` × `height` window that `box` reaches while some of it is on screen. */
export function screenEdgesOf(
  box: ScreenBox,
  view: { readonly width: number; readonly height: number },
): ScreenEdges {
  const across = box.right > 0 && box.left < view.width;
  const down = box.bottom > 0 && box.top < view.height;
  return {
    top: across && box.top <= EDGE_TOLERANCE_PX && box.bottom > 0,
    right: down && box.right >= view.width - EDGE_TOLERANCE_PX && box.left < view.width,
    bottom: across && box.bottom >= view.height - EDGE_TOLERANCE_PX && box.top < view.height,
    left: down && box.left <= EDGE_TOLERANCE_PX && box.right > 0,
  };
}

export const sameScreenEdges = (left: ScreenEdges, right: ScreenEdges): boolean =>
  left.top === right.top &&
  left.right === right.right &&
  left.bottom === right.bottom &&
  left.left === right.left;

/** The padding of each side in `sides` whose edge the viewer reaches. */
export interface SafeAreaPadding {
  paddingTop?: string;
  paddingRight?: string;
  paddingBottom?: string;
  paddingLeft?: string;
}

const PADDING: Readonly<Record<keyof ScreenEdges, keyof SafeAreaPadding>> = {
  top: 'paddingTop',
  right: 'paddingRight',
  bottom: 'paddingBottom',
  left: 'paddingLeft',
};

/** The safe-area padding for the reached edges among `sides` (default all four), as style properties. */
export function safeAreaPaddingOf(
  edges: ScreenEdges,
  sides: readonly (keyof ScreenEdges)[] = ['top', 'right', 'bottom', 'left'],
): SafeAreaPadding {
  const padding: SafeAreaPadding = {};
  for (const side of sides) {
    if (edges[side]) padding[PADDING[side]] = `env(safe-area-inset-${side}, 0px)`;
  }
  return padding;
}

/** The window's size, without its scrollbars. */
export function windowSizeOf(element: Element): { width: number; height: number } {
  const { clientWidth, clientHeight } = element.ownerDocument.documentElement;
  return { width: clientWidth, height: clientHeight };
}

/** The part of the window the user sees, as top and bottom in window px. */
export interface VisibleArea {
  readonly top: number;
  readonly bottom: number;
  /** Whether the on-screen keyboard covers the rest. */
  readonly keyboard: boolean;
}

/** What the browser says is visible: the numbers of `visualViewport` that {@link visibleAreaIn} reads. */
export interface VisualView {
  readonly pageTop: number;
  readonly height: number;
  readonly scale: number;
}

/** How much of the window has to be covered for it to be a keyboard, not a bar of the browser's. */
const KEYBOARD_MIN_PX = 120;

/**
 * The part of a window `height` px tall, scrolled by `scrollY`, that `view` says is visible. An
 * on-screen keyboard covers the window without making it smaller, so only `view` tells. Its top is
 * counted from the page (`pageTop`), not from the window (`offsetTop`): Safari scrolls the page
 * to show a field above the keyboard, and then says that same move in both. Zoomed in by a pinch,
 * what's visible is where the user looks, not what's free, so it's the whole window.
 */
export function visibleAreaIn(
  height: number,
  scrollY: number,
  view: VisualView | null | undefined,
): VisibleArea {
  if (!view || Math.abs(view.scale - 1) > 0.01) return { top: 0, bottom: height, keyboard: false };
  const top = Math.max(0, view.pageTop - scrollY);
  const bottom = Math.min(height, top + view.height);
  return { top, bottom, keyboard: height - (bottom - top) >= KEYBOARD_MIN_PX };
}

/**
 * Run `callback` whenever the part of the window around `element` the user sees may have changed:
 * the window resized or something scrolled, or the keyboard came or went, which changes only what
 * the browser says is visible. Returns the stop.
 */
export function observeVisibleArea(element: Element, callback: () => void): () => void {
  const view = element.ownerDocument.defaultView?.visualViewport;
  view?.addEventListener('resize', callback);
  view?.addEventListener('scroll', callback);
  const stopGeometry = observeClientGeometry(callback);
  return () => {
    view?.removeEventListener('resize', callback);
    view?.removeEventListener('scroll', callback);
    stopGeometry();
  };
}

/** The part of the window around `element` the user sees now. */
export function visibleAreaOf(element: Element): VisibleArea {
  const window = element.ownerDocument.defaultView;
  return visibleAreaIn(windowSizeOf(element).height, window?.scrollY ?? 0, window?.visualViewport);
}
