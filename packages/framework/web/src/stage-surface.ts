/**
 * Stage surface binding — everything DOM about attaching one element to one
 * stage lens, shared by every framework adapter (React, Angular, …) so the
 * binding can never drift between them:
 *
 *   • ResizeObserver → `setViewport` (the shell only reports; placement is the
 *     stage plugin's job)
 *   • device-pixel-ratio observation → `setDevicePixelRatio` (dppx changes
 *     re-subscribe, since the media query's value itself moves)
 *   • pointer-sample normalization — the one place a PointerEvent becomes a
 *     page-resolved, source-stamped sample for the interaction hub
 *   • the gesture controller (wheel, Safari trackpad gestures, synthesized
 *     touch physics) from `./stage-gestures`
 *
 * The framework adapters keep only their reactive glue: refs/effects, page
 * surfaces, cursor-style subscription, overlay slots.
 *
 * Dependency note: like the gesture controller, this module speaks to the
 * stage and the hub through structural interfaces ({@link StageSurfaceHost},
 * {@link StageSurfaceHub}) — satisfied by `StageCapability` and
 * `InteractionHostCapability`, imported by neither. @embedpdf/web stays free of
 * plugin imports, per the layering law.
 *
 * Browser-only by nature (ResizeObserver, matchMedia): call from a mounted
 * effect / browser platform check, exactly like the gesture controller.
 */
import { createStageGestureController } from './stage-gestures';
import type { StageGestureHost, StageGestureSink, StageWheelSample } from './stage-gestures';
import type { PageRef } from './page-ref';

interface SurfacePoint {
  x: number;
  y: number;
}

/** What the binding needs from the stage — `StageHostCapability` satisfies it. */
export interface StageSurfaceHost extends StageGestureHost {
  setViewportSize(size: { width: number; height: number }): void;
  setDevicePixelRatio(ratio: number): void;
  /** Viewport point → the page under it (with per-page display context), or null over a gap. */
  getPageAt(screen: SurfacePoint): {
    ref: PageRef;
    point: SurfacePoint;
    scale?: number;
    rotation?: 0 | 90 | 180 | 270;
    zoom?: number;
  } | null;
  /** Viewport point → a specific page's page space, unclamped (frame-stable projection). */
  viewportToPage(page: PageRef, screen: SurfacePoint): SurfacePoint | null;
}

/**
 * The page-resolved sample the binding hands the hub — structurally a
 * `PointerSample` (plugin-interaction). `source` carries the lens identity so
 * the hub can route lens-scoped handlers; with several stages on one document,
 * a drag on one lens must never be captured by another lens's handler.
 */
export interface StageSurfaceSample {
  phase: 'down' | 'move' | 'up' | 'cancel';
  viewport: SurfacePoint;
  /** The page under the pointer; absent over a gap, or once the pointer left the surface. */
  page?: {
    ref: PageRef;
    point: SurfacePoint;
    scale?: number;
    rotation?: 0 | 90 | 180 | 270;
    zoom?: number;
  };
  project: (page: PageRef) => SurfacePoint | null;
  modifiers: { shift: boolean; alt: boolean; ctrl: boolean; meta: boolean };
  clickCount: number;
  pointerType: 'mouse' | 'pen' | 'touch';
  gesture?: 'long-press';
  source?: string;
}

/** What the binding needs from the interaction hub — `InteractionHostCapability` satisfies it. */
export interface StageSurfaceHub {
  dispatchPointer(sample: StageSurfaceSample): void;
  getActiveTool(): { touch?: 'draw' | 'tap' };
  wouldClaimTouch(sample: StageSurfaceSample): boolean;
}

export interface StageSurfaceOptions {
  /** Route pointer input to the interaction hub (page-resolved samples) instead
   *  of built-in drag-to-pan. Omit/null for a hub-less stage. */
  hub?: StageSurfaceHub | null;
  /** The lens identity stamped on every sample (`StageHostCapability.getLensId()`),
   *  so lens-scoped handlers only see their own stage's input. */
  source?: string;
  /** Ambient zoom gestures (see {@link StageGestureOptions}). Default true. */
  zoomGestures?: boolean;
  /** Override the wheel → zoom-factor classifier (defaults to `./wheel`). */
  wheelZoomFactor?: (sample: StageWheelSample) => number;
}

/** Attach the full surface binding. Returns the detach fn. */
export function createStageSurface(
  element: HTMLElement,
  stage: StageSurfaceHost,
  options: StageSurfaceOptions = {},
): () => void {
  const hub = options.hub ?? null;
  const cleanups: Array<() => void> = [];

  // Only report the viewport size. Initial placement (home) is the stage
  // plugin's job — it places when it first learns a real size (and a
  // higher-priority initial-view provider can override). The shell stays dumb.
  const setViewport = () =>
    stage.setViewportSize({ width: element.clientWidth, height: element.clientHeight });
  const ro = new ResizeObserver(setViewport);
  ro.observe(element);
  setViewport();
  cleanups.push(() => ro.disconnect());

  // Report the device pixel ratio so page transforms render crisp. dppx changes
  // (browser zoom, dragging between monitors) fire the media query;
  // re-subscribe each time since the query value itself moves.
  let mq: MediaQueryList | null = null;
  const reportDpr = () => {
    stage.setDevicePixelRatio(window.devicePixelRatio || 1);
    mq?.removeEventListener('change', reportDpr);
    mq = window.matchMedia(`(resolution: ${window.devicePixelRatio}dppx)`);
    mq.addEventListener('change', reportDpr);
  };
  reportDpr();
  cleanups.push(() => mq?.removeEventListener('change', reportDpr));

  // The camera is the only scroll. The viewport clips (`overflow: hidden`), yet the browser
  // still scrolls it to show something inside: a field reached with Tab, an element code calls
  // `focus()` or `scrollIntoView()` on, the caret at a text box's edge. The camera never hears of
  // that offset, so the pages would stay shifted under it, out of reach of every scroll after.
  // Take what the browser scrolled, put the viewport back and pan the camera as far: the scroll
  // event comes before the frame is painted, so the target shows where the browser meant it to.
  const takeNativeScroll = () => {
    const dx = element.scrollLeft;
    const dy = element.scrollTop;
    if (dx === 0 && dy === 0) return;
    element.scrollLeft = 0;
    element.scrollTop = 0;
    stage.panBy(-dx, -dy);
  };
  element.addEventListener('scroll', takeNativeScroll);
  cleanups.push(() => element.removeEventListener('scroll', takeNativeScroll));

  // The sink is the hub bridge: it converts events to page-resolved samples
  // (`pageAt` per event, so a drag can cross pages) and stamps the lens source.
  const sampleOf = (
    phase: StageSurfaceSample['phase'],
    event: PointerEvent,
    clickCount = 1,
    gesture?: StageSurfaceSample['gesture'],
  ): StageSurfaceSample => {
    const rect = element.getBoundingClientRect();
    const viewport = { x: event.clientX - rect.left, y: event.clientY - rect.top };
    return {
      phase,
      viewport,
      page: stage.getPageAt(viewport) ?? undefined,
      // Page-anchored gestures (annotation move/resize) track the origin
      // page's frame through this even when the cursor is off that page.
      project: (page) => stage.viewportToPage(page, viewport),
      modifiers: {
        shift: event.shiftKey,
        alt: event.altKey,
        ctrl: event.ctrlKey,
        meta: event.metaKey,
      },
      clickCount,
      pointerType: (event.pointerType || 'mouse') as StageSurfaceSample['pointerType'],
      ...(gesture ? { gesture } : {}),
      ...(options.source ? { source: options.source } : {}),
    };
  };
  const forward = (
    phase: StageSurfaceSample['phase'],
    event: PointerEvent,
    clickCount = 1,
    gesture?: StageSurfaceSample['gesture'],
  ) => {
    hub?.dispatchPointer(sampleOf(phase, event, clickCount, gesture));
  };
  const sink: StageGestureSink | null = hub
    ? {
        down: (event, clickCount) => forward('down', event, clickCount),
        move: (event) => forward('move', event),
        up: (event) => forward('up', event),
        cancel: (event) => forward('cancel', event),
        hover: (event) => forward('move', event), // no owner → the hub routes to onHover
        // A hover over no page, whatever a hit test where the pointer left finds:
        // a page can reach past the surface's edge, clipped from view.
        leave: (event) => hub.dispatchPointer({ ...sampleOf('move', event), page: undefined }),
        // Touch long-press = a word-select down (clickCount 2 keeps the
        // word-selection contract; the `gesture` marker is the honest
        // long-press signal for haptics/pickup handlers).
        longPress: (event) => forward('down', event, 2, 'long-press'),
        // Touch consent: an armed drawing/markup tool takes fingers wholesale;
        // otherwise per-point claims (a selected annotation's body or handles)
        // decide. A pure pre-flight — nothing captures.
        claimsPoint: (event) =>
          hub.getActiveTool().touch === 'draw' || hub.wouldClaimTouch(sampleOf('down', event)),
      }
    : null;
  cleanups.push(
    createStageGestureController(element, stage, {
      zoomGestures: options.zoomGestures,
      wheelZoomFactor: options.wheelZoomFactor,
      sink,
    }),
  );

  return () => {
    for (const fn of cleanups) fn();
  };
}
