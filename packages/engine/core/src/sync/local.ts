import { encodeSyncKey } from './key';
import { deletedEntryOf, SyncPlanner, syncLinksOf, WAITS, type SyncPlan } from './plan';
import type { SyncLocalChange } from './records';
import { FILE_REVISION } from './revision';
import type { SyncDocumentView, SyncState } from './state';
import { DEFAULT_BUNDLE_LIMITS, type BundleLimits } from '../transfer/bundleLimits';

export interface SyncLocalChangeInput {
  readonly state: SyncState;
  /** What {@link recordsOf} made of the change. */
  readonly change: SyncLocalChange;
  readonly opId: string;
  /**
   * Whether a server answers the change. Its records then wait for the
   * answer; without one they stand at once.
   */
  readonly answered: boolean;
  /** The document after the change, its new keys included. */
  readonly document: SyncDocumentView;
  readonly limits?: BundleLimits;
}

/**
 * The state after a local change, and the writes that bring the document in
 * line with every device's: what a delete took with the annotation it named
 * waits for it; what an undo brought back with the annotation it named
 * shows what stands for it, which may be newer, deleted, or waiting; and
 * what waited for an annotation the change made is shown.
 */
export function planLocalChange(input: SyncLocalChangeInput): SyncPlan {
  const planner = new SyncPlanner(
    input.state,
    input.document,
    input.limits ?? DEFAULT_BUNDLE_LIMITS,
  );
  for (const removed of input.change.removed) {
    const key = encodeSyncKey(removed.key);
    const entry = planner.keys.get(key);
    if (entry?.deleted) continue;
    const record = {
      type: 'annotation' as const,
      key: removed.key,
      rev: entry?.rev ?? FILE_REVISION,
      data: removed.data,
      resources: removed.resources,
    };
    if (!planner.hasRoomToWait(key, record)) continue;
    planner.keys.set(key, { rev: record.rev, deleted: false });
    planner.wait(key, record);
  }
  for (const record of input.change.records) {
    const key = encodeSyncKey(record.key);
    planner.keys.set(
      key,
      record.data === null ? deletedEntryOf(record) : { rev: record.rev, deleted: false },
    );
    planner.unwait(key);
    if (input.answered) {
      const writes = planner.unanswered.get(key) ?? [];
      planner.unanswered.set(key, [...writes, { opId: input.opId, rev: record.rev }]);
    }
    // An undo can bring an annotation back under a parent that has gone since.
    if (record.data && planner.overlay.isShown(key)) {
      const placement = planner.placementOf(key, record.data);
      if (placement === WAITS) {
        planner.remove(key);
        if (planner.hasRoomToWait(key, record)) planner.wait(key, record);
      } else if (placement.holder) {
        planner.displace(placement.holder);
      }
    }
    planner.enqueue(key);
    // A popup in a new place may stand behind one that waits for it.
    for (const link of record.data ? syncLinksOf(record.data) : []) planner.enqueue(link);
  }
  for (const link of input.change.unlinked) planner.enqueue(encodeSyncKey(link));
  for (const restored of input.change.restored) {
    const key = encodeSyncKey(restored);
    if (planner.overlay.isShown(key)) planner.reconcile(key);
    planner.enqueue(key);
  }
  return planner.finish();
}
