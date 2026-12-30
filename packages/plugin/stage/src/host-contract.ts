import { createHostToken, type PageRef, type Unsubscribe } from '@embedpdf/core';
import type { Point, Rect } from '@embedpdf/core-geometry';
import type { Camera, ScrollMetrics, Size } from '@embedpdf/core-stage';
import type { StartedBy } from '@embedpdf/plugin-actions/contract/host';

import type {
  RevealOptions,
  StageCapability,
  StageViewState,
  ViewportPoint,
  ViewportRect,
} from './contract';
import { StageToken as PublicStageToken } from './token';

export * from './contract';
export type { StageModel } from './model';

/** Options for `endZoomDrag`. */
export interface EndZoomDragOptions {
  /** A click zooms out instead of in (the Alt or Option key). A box ignores it. */
  readonly zoomOut?: boolean;
}

/**
 * The host lens: what the surface binding, the gesture controller and sibling
 * plugins need. The same runtime token as the public contract, typed wider.
 */
export interface StageHostCapability extends StageCapability {
  /**
   * Report the container box (ResizeObserver); the first real size triggers placement. After
   * that, a box with no area (hidden, or taken out of the page) keeps the last real viewport.
   */
  setViewportSize(size: Size): void;
  /** Report the device pixel ratio so page transforms render crisp. */
  setDevicePixelRatio(ratio: number): void;
  /** Bracket a direct-manipulation gesture (touch pan / pinch); `elastic` enables rubber-band. */
  beginGesture(options?: { elastic?: boolean }): void;
  endGesture(): void;
  /** Momentum pan from a release velocity in viewport px/s. */
  fling(velocityX: number, velocityY: number): void;
  /**
   * Pan by a wheel's delta, in viewport px and signed like `panBy`. `timeMs`
   * is when the wheel happened, on a clock that only goes forward: it tells a
   * new push from a scroll that coasts. False: the view leaves this wheel to
   * the page around the viewer (the `scrollChaining` setting), so the binding
   * lets the browser have the event.
   */
  wheelBy(dxViewport: number, dyViewport: number, timeMs: number): boolean;
  /** The touch double-tap zoom ladder around a viewport point. */
  doubleTapZoom(point: ViewportPoint): void;
  /** Zoom by a factor holding a viewport point fixed — the pinch primitive. */
  zoomAround(point: ViewportPoint, factor: number): void;
  /**
   * Begin a drag of the `zoom` tool at a viewport point. Until it moves
   * {@link StageHostCapability.getZoomBox}'s threshold, it is a click.
   */
  beginZoomDrag(point: ViewportPoint): void;
  /** The zoom-tool drag moved to a viewport point; nothing without one. */
  moveZoomDrag(point: ViewportPoint): void;
  /**
   * End the zoom-tool drag: zoom so its box fills the view, or, for a click,
   * zoom one step around it (out with `zoomOut`). Nothing without a drag.
   */
  endZoomDrag(options?: EndZoomDragOptions): void;
  /** Drop the zoom-tool drag without zooming. */
  cancelZoomDrag(): void;
  /**
   * The box the zoom-tool drag would zoom to, in viewport px, for the adapter
   * to draw; null without a drag, and while the drag is shorter than 4 px on
   * both axes (a click). Reference-stable.
   */
  getZoomBox(): ViewportRect | null;
  /** The camera as a native scroller, in viewport px. Reference-stable. */
  getScrollMetrics(): ScrollMetrics;
  worldToViewport(world: Point): ViewportPoint;
  viewportToWorld(point: ViewportPoint): Point;
  pageToWorld(page: PageRef, point: Point): Point | null;
  /** Offer a candidate initial view; the highest-priority non-null wins at placement. */
  provideInitialView(priority: number, provider: () => StageViewState | null): Unsubscribe;
  /** Resolve the registered providers once (else reset). Called when the viewport is ready. */
  placeInitial(): void;
  /** Re-resolve the zoom intent against the current scene (wired to the page registry). */
  refit(): void;
  /**
   * `reveal()` for a script, or for the user or the app (no `view` in `startedBy`). `false`, and
   * the view stays, when what started it may not move the view (`mayMoveView`). A document that
   * opens says where its view starts, so its reveal lands at once.
   */
  revealFor(startedBy: StartedBy, page: PageRef, options?: RevealOptions): boolean;
  /**
   * Whether what set a script going may still move the view: a document that opens may until the
   * app or the user chose a place, and one that runs while someone may be reading never.
   */
  mayMoveView(startedBy: StartedBy): boolean;
  /** Whether a spot on a page (`rect`, in the page's units) is in view as a whole: revealing it moves nothing. */
  isInView(page: PageRef, rect: Rect): boolean;
  /** This lens's identity — the stage plugin id; pointer samples are stamped with it. */
  getLensId(): string;
}

export const StageToken = createHostToken<StageHostCapability>(PublicStageToken);
export type { Camera, Point, Rect, ScrollMetrics, Size };
