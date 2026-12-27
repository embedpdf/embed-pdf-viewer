/**
 * The placement latch: what is known about the first view. `started` flips
 * when initial placement starts, while `StageModel.placed` is the
 * render-commit latch that flips only after placement finishes. Camera
 * behavior keys on this one; renderers key on `placed`, so partial geometry
 * is never observable.
 *
 * It also knows whose page shows: a PDF names the page it opens on, and that
 * page counts only while neither the app nor the user chose one.
 */
import type { ScrollBehaviorKind } from '../contract';

export interface PlacementLatch {
  started: boolean;
  /** The last navigation asked for before placement; placement applies it last. */
  pending: { readonly run: () => void; readonly byDocument: boolean } | null;
  /**
   * Whether the app or the user chose where the view is: a view that was
   * restored, a page someone went to, a scroll.
   */
  chosen: boolean;
  /** Whether the navigation under way is the document's own, as it opens. */
  byDocument: boolean;
}

export const createPlacementLatch = (): PlacementLatch => ({
  started: false,
  pending: null,
  chosen: false,
  byDocument: false,
});

/**
 * Run a navigation verb now, or, before the first placement, when it happens.
 * Before placement there is no viewport to move a camera in, and placement
 * would reset it anyway, so the last call waits and lands instantly after the
 * initial view: an app that reveals something as the document opens sees it
 * on the first frame.
 */
export function whenPlaced<Options extends { behavior?: ScrollBehaviorKind }>(
  latch: PlacementLatch,
  options: Options | undefined,
  run: (options: Options | undefined) => void,
): void {
  if (!latch.byDocument) latch.chosen = true;
  if (latch.started) {
    run(options);
    return;
  }
  latch.pending = {
    run: () => run({ ...options, behavior: 'instant' } as Options),
    byDocument: latch.byDocument,
  };
}

/**
 * Run a navigation the document itself asks for as it opens: the page it opens
 * on, or its open action's. Answers false, and does nothing, once the app or
 * the user chose where the view is.
 */
export function navigateForDocument(latch: PlacementLatch, navigate: () => void): boolean {
  if (latch.chosen) return false;
  latch.byDocument = true;
  try {
    navigate();
  } finally {
    latch.byDocument = false;
  }
  return true;
}
