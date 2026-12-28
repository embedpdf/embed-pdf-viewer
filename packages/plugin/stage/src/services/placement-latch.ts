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
import type { StartedBy } from '@embedpdf/plugin-actions/contract/host';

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
 * Whether what set an action or a script going may still move the view: a
 * document that opens may until the app or the user chose where the view is.
 */
export const mayMoveView = (latch: PlacementLatch, { view }: StartedBy): boolean =>
  view === 'opening' ? !latch.chosen : view !== 'stays';

/**
 * Run a navigation an action or a script asks for. Answers false, and does
 * nothing, when what started it may not move the view. A document that opens
 * says where its view starts, so its navigation lands at once.
 */
export function navigateFor(
  latch: PlacementLatch,
  startedBy: StartedBy,
  navigate: (options?: { behavior: ScrollBehaviorKind }) => void,
): boolean {
  if (!mayMoveView(latch, startedBy)) return false;
  if (startedBy.view !== 'opening') {
    navigate();
    return true;
  }
  latch.byDocument = true;
  try {
    navigate({ behavior: 'instant' });
  } finally {
    latch.byDocument = false;
  }
  return true;
}
