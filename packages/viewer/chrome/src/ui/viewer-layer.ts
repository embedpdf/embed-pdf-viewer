/**
 * What opens over the whole viewer: a layer the size of the viewer's box on
 * screen, in the browser's top layer, where sheets and dialogs open. In the
 * top layer nothing the viewer draws covers it, and what opens later (a menu
 * from a sheet, a dialog from a panel) sits above what opened before. It says
 * how much of its end the on-screen keyboard covers, for what's in it to keep
 * clear of, and keeps the field being typed in in view (`typing-view.ts`). And
 * what holds the keyboard while it's open (a sheet, a dialog): it takes
 * focus, keeps Tab inside it, closes on Escape, and gives focus back to what
 * had it before, the button that opened it. An overlay panel takes focus the
 * same way but lets Tab move on, so the rest of the viewer stays in reach.
 */
import {
  attachFocusTrap,
  deepActiveElementOf,
  focusBeforeHold,
  moveFocusInto,
  windowSizeOf,
} from '@embedpdf/web';

import { ROOM_TO_TYPE_PX, makeRoomToType } from './page-scroll';
import {
  observeVisibleArea,
  screenEdgesOf,
  visibleAreaOf,
  type ScreenBox,
  type ScreenEdges,
  type VisibleArea,
} from './screen-edges';
import { attachTypingView } from './typing-view';

/** The `popover` attribute, which React's types don't list yet. */
export const POPOVER = { popover: 'manual' } as Record<string, string>;

/**
 * The classes every layer starts from. It clips what overflows it rather than hiding it: a box
 * with hidden overflow still scrolls, and Safari scrolls it to show a control that takes focus
 * while the sheet holding it still slides in from below.
 */
export const LAYER_CLASS = 'text-fg m-0 overflow-clip border-0 bg-transparent';

/** The custom element's root: the viewer's box. */
export const VIEWER_ROOT_SELECTOR = '[data-embedpdf-root]';

/** What another surface that holds focus is marked with: a press in it is not a press outside. */
export const MODAL_SELECTOR = '[aria-modal="true"]';

/**
 * What the viewer's root is marked with: it takes focus on a press that lands on nothing that
 * takes focus itself (the pages), so the viewer's keys reach it from there.
 */
export const FOCUS_ROOT_ATTRIBUTE = 'data-epdf-focus-root';

/** Whether the browser shows `element` full screen, read in its own tree so a shadow root counts. */
export const isFullscreenElement = (element: Element): boolean =>
  (element.getRootNode() as Document | ShadowRoot).fullscreenElement === element;

/** Whether the browser shows `element` full screen, or an element around it, across shadow roots. */
function isInFullscreen(element: Element): boolean {
  for (let node: Element | null = element; node; ) {
    if (isFullscreenElement(node)) return true;
    node = node.parentElement ?? (node.getRootNode() as Partial<ShadowRoot>).host ?? null;
  }
  return false;
}

/** Place `element` (`position: fixed`) at a box in window px. */
function placeFixed(
  element: HTMLElement,
  box: { left: number; top: number; width: number; height: number },
): void {
  element.style.left = `${box.left}px`;
  element.style.top = `${box.top}px`;
  element.style.width = `${box.width}px`;
  element.style.height = `${box.height}px`;
  // Without the top layer, `position: fixed` starts at the viewer's box (its `contain`): move by
  // however far from the window's origin the layer landed.
  const landed = element.getBoundingClientRect();
  if (Math.abs(landed.left - box.left) > 0.5 || Math.abs(landed.top - box.top) > 0.5) {
    element.style.left = `${2 * box.left - landed.left}px`;
    element.style.top = `${2 * box.top - landed.top}px`;
  }
}

/** Where a layer starts and ends, in window px, and how much of its end the keyboard covers. */
export interface LayerSpan {
  readonly top: number;
  readonly bottom: number;
  readonly covered: number;
}

/**
 * The span of the layer over a viewer at `viewer`, in a window `height` px tall of which the user
 * sees `visible`: the part of the viewer in the window. Where the page can't scroll, a viewer low
 * on it can have little or nothing left above the keyboard: the layer then reaches up over the
 * page, so there is room to type.
 */
export function layerSpanOf(
  viewer: Pick<ScreenBox, 'top' | 'bottom'>,
  height: number,
  visible: VisibleArea,
): LayerSpan {
  const top = Math.max(visible.top, viewer.top);
  const bottom = Math.min(height, viewer.bottom);
  const covered = Math.max(0, bottom - visible.bottom);
  if (covered === 0 || bottom <= top) return { top, bottom, covered: 0 };
  const highest = Math.max(visible.top, visible.bottom - ROOM_TO_TYPE_PX);
  return { top: Math.min(top, highest), bottom, covered };
}

/** Where a layer was placed: what's in it keeps clear of these. */
export interface LayerPlace {
  /** The edges of the window the viewer reaches. */
  readonly edges: ScreenEdges;
  /** Whether the on-screen keyboard is up. */
  readonly keyboard: boolean;
  /** Px at the layer's end under the keyboard: 0 when it covers none of it. */
  readonly covered: number;
}

/**
 * Show `layer` in the top layer over the part of the viewer in the window, and keep it there as
 * the viewer or the window resizes or scrolls. `onPlace` hears where, each time the layer is
 * placed and as the on-screen keyboard comes and goes. Returns the stop, which hides the layer.
 */
export function attachViewerLayer(
  layer: HTMLElement,
  onPlace?: (place: LayerPlace) => void,
): () => void {
  const root = layer.parentElement?.closest(VIEWER_ROOT_SELECTOR) ?? null;
  if (typeof layer.showPopover === 'function') layer.showPopover();
  const typing = attachTypingView(layer);
  let placed = '';
  let keyboard = false;
  const place = () => {
    const cameUp = !keyboard && visibleAreaOf(layer).keyboard;
    // Once, as it comes: the user can scroll the website while typing.
    if (root && cameUp) makeRoomToType(root);
    const view = windowSizeOf(layer.ownerDocument);
    const visible = visibleAreaOf(layer);
    keyboard = visible.keyboard;
    const rect = root?.getBoundingClientRect() ?? {
      left: 0,
      top: 0,
      right: view.width,
      bottom: view.height,
    };
    const left = Math.max(0, rect.left);
    const { top, bottom, covered } = layerSpanOf(rect, view.height, visible);
    const box = {
      left,
      top,
      width: Math.max(0, Math.min(view.width, rect.right) - left),
      height: Math.max(0, bottom - top),
    };
    // Scrolling inside the layer reaches here too: only a move of the viewer changes anything.
    const key = `${box.left},${box.top},${box.width},${box.height},${view.width},${view.height},${covered},${visible.keyboard}`;
    if (key === placed) return;
    placed = key;
    placeFixed(layer, box);
    onPlace?.({ edges: screenEdgesOf(rect, view), keyboard: visible.keyboard, covered });
    typing.update(visible);
  };
  place();
  const resizes = new ResizeObserver(place);
  if (root) resizes.observe(root);
  const stopVisible = observeVisibleArea(layer, place);
  // The viewer going into the top layer (full screen, or over the window) covers what opened
  // before it: show the layer again, over the viewer, with the focus where it was. Each open
  // layer listens from when it opened, so they come back in the order they opened.
  const doc = layer.ownerDocument;
  const raise = () => {
    if (typeof layer.showPopover !== 'function' || !layer.matches(':popover-open')) return;
    const focused = deepActiveElementOf(doc) as HTMLElement | null;
    layer.hidePopover();
    layer.showPopover();
    if (focused && focused !== deepActiveElementOf(doc)) focused.focus({ preventScroll: true });
  };
  const onFullscreenChange = () => {
    if (root && isInFullscreen(root)) raise();
  };
  const onRootToggle = (event: Event) => {
    if ((event as ToggleEvent).newState === 'open') raise();
  };
  doc.addEventListener('fullscreenchange', onFullscreenChange);
  root?.addEventListener('toggle', onRootToggle);
  return () => {
    doc.removeEventListener('fullscreenchange', onFullscreenChange);
    root?.removeEventListener('toggle', onRootToggle);
    stopVisible();
    resizes.disconnect();
    typing.stop();
    if (typeof layer.hidePopover === 'function' && layer.matches(':popover-open')) {
      layer.hidePopover();
    }
  };
}

export interface HeldFocus {
  /** Stop holding focus, leaving it where it is. */
  standDown(): void;
  /** Stop holding focus, and give it back to what had it before when it's still in `container`. */
  release(): void;
}

/**
 * Hold the keyboard in `container` until released: focus moves into it unless it's there
 * already (to `initialFocus`, else its first control), so a field that took the cursor as it
 * appeared keeps it; Tab and Shift+Tab stay inside it, and Escape calls `onEscape`. With
 * `trap: false` Tab moves on past it, as it does past anything else in the viewer. Releasing
 * gives focus back to what had it before, unless the user has moved it elsewhere: a press on
 * the pages, which puts focus on the viewer's root, doesn't count.
 */
export function holdFocus(
  container: HTMLElement,
  options: {
    readonly onEscape: () => void;
    readonly initialFocus?: HTMLElement | null;
    readonly trap?: boolean;
  },
): HeldFocus {
  const doc = container.ownerDocument;
  const before = focusBeforeHold(doc);
  const onKeyDown = (event: KeyboardEvent) => {
    if (event.key !== 'Escape' || event.defaultPrevented) return;
    event.preventDefault();
    // Escape closes this, not what it opened over.
    event.stopPropagation();
    options.onEscape();
  };
  container.addEventListener('keydown', onKeyDown);
  let releaseTrap: (() => void) | null = null;
  if (options.trap === false) {
    moveFocusInto(container, options.initialFocus);
  } else {
    releaseTrap = attachFocusTrap(container, {
      initialFocus: options.initialFocus,
      returnFocus: false,
    });
  }
  const standDown = () => {
    releaseTrap?.();
    releaseTrap = null;
    container.removeEventListener('keydown', onKeyDown);
  };
  return {
    standDown,
    release: () => {
      standDown();
      const active = deepActiveElementOf(doc);
      const nowhere =
        active === null || container.contains(active) || active.hasAttribute(FOCUS_ROOT_ATTRIBUTE);
      if (before?.isConnected && nowhere) before.focus();
    },
  };
}
