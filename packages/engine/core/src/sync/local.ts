import { encodeSyncKey } from './key';
import { deletedEntryOf, SyncPlanner, syncLinksOf, WAITS, type SyncPlan } from './plan';
import {
  localWritesOf,
  type SyncKeyAssignment,
  type SyncLocalChange,
  type SyncLocalContext,
} from './records';
import { nextSyncRevision } from './revision';
import { highestSeenOf, type SyncDocumentView, type SyncKeyEntry, type SyncState } from './state';
import type { Annotation } from '../annotation/kinds';
import type { DocumentEvent } from '../events/DocumentEvent';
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
  // The batch can write a child before deleting its parent. Only untouched
  // children inherit their previous revision. The others have their own final record.
  const removedKeys = new Set(input.change.removed.map(({ key }) => encodeSyncKey(key)));
  const written = new Set(input.change.records.map(({ key }) => encodeSyncKey(key)));
  for (const removed of input.change.removed) {
    const key = encodeSyncKey(removed.key);
    if (written.has(key)) continue;
    const record = planner.asItStands(key, removed.data, removed.resources);
    if (!record) continue;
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
      planner.server.submit(key, { opId: input.opId, rev: record.rev });
    }
    if (record.data && removedKeys.has(key) && !planner.overlay.isShown(key)) {
      planner.wait(key, record);
    } else if (record.data && planner.overlay.isShown(key)) {
      // An undo can bring an annotation back under a parent that has gone since.
      const placement = planner.placementOf(key, record.data);
      if (placement === WAITS) {
        planner.remove(key);
        planner.wait(key, record);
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

/** What a local change leaves when it needs no record: the state, and the keys it gave. */
export interface SyncKeysOnlyChange {
  readonly state: SyncState;
  readonly keys: readonly SyncKeyAssignment[];
}

/**
 * The state after a local change no server answers, from its keys alone,
 * with no record made: what {@link planLocalChange} leaves for the records
 * of {@link recordsOf} when all that changes is a revision per key the
 * change wrote. That holds when:
 *
 * - nothing waits, is unconfirmed, kept aside or unanswered: no record of
 *   another key can come to show;
 * - the change only makes and changes annotations: a delete can leave what
 *   went with it waiting, and an undo can bring an annotation back under a
 *   parent that has gone;
 * - none of them links to another (a reply, a popup): none can wait for
 *   its parent, or take another popup's place.
 *
 * `null` when any of these doesn't hold: the change needs its records.
 */
export function keysOnlyChangeOf(
  events: readonly DocumentEvent[],
  state: SyncState,
  context: Pick<SyncLocalContext, 'session' | 'keyOf' | 'engineMintedName' | 'mintName'>,
): SyncKeysOnlyChange | null {
  if (
    state.waiting.size > 0 ||
    state.unconfirmed.size > 0 ||
    state.keptAside.size > 0 ||
    state.unanswered.size > 0
  ) {
    return null;
  }
  for (const event of events) {
    switch (event.type) {
      case 'annotations.deleted':
      case 'annotations.restored':
        return null;
      case 'annotations.created':
      case 'annotations.updated':
        if (linksAnother(event.annotation)) return null;
        break;
      default:
        break;
    }
  }
  // Such a change reads no annotation but those it wrote, and no bytes.
  const written = localWritesOf(events, {
    ...context,
    annotationOf: () => null,
    resourcesOf: () => ({}),
  });
  const keys = new Map<string, SyncKeyEntry>(state.keys);
  for (const text of written.latest.keys()) {
    keys.set(text, {
      rev: nextSyncRevision(highestSeenOf(state, text), context.session),
      deleted: false,
    });
  }
  return { state: { ...state, keys }, keys: written.keys };
}

/** Whether `annotation` links to another: a reply, or a popup. */
function linksAnother(annotation: Annotation): boolean {
  return !!annotation.reply || annotation.subtype === 'popup';
}
