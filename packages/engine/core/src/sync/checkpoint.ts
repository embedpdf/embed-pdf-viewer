import type { SyncState } from './state';
import type { SyncBase, SyncChange, SyncRecord, SyncSubmission } from './types';
import type { ResourceId } from '../transfer/bundle';
import { manifestBytesOf } from '../transfer/bundleLimits';

export const SYNC_CHECKPOINT_FORMAT = 'embedpdf/sync-checkpoint';
export const SYNC_CHECKPOINT_VERSION = 1;
export const MAX_SYNC_SUBMISSIONS = 1000;

export interface SyncCheckpointScope {
  readonly base: SyncBase;
  readonly userId: string;
}

export interface SyncCheckpointHeader extends SyncCheckpointScope {
  readonly format: typeof SYNC_CHECKPOINT_FORMAT;
  readonly version: typeof SYNC_CHECKPOINT_VERSION;
  readonly generation: string;
}

/** Apply each list in order. A null value removes the entry, a row with null data is a deletion. */
export interface SyncCheckpointChanges {
  readonly effective: ReadonlyMap<string, SyncRecord | null>;
  readonly keptAside: ReadonlyMap<string, SyncRecord | null>;
  readonly pending: ReadonlyMap<string, StoredSyncSubmission | null>;
  readonly resources: SyncChange['resources'];
  readonly released: readonly ResourceId[];
}

/** A submission's place survives removals and retries, even when two edits reuse an operation id. */
export interface PositionedSyncSubmission extends SyncSubmission {
  readonly position: number;
}

/** Preserve the order of the resource keys in the original request, even for shared bytes. */
export interface StoredSyncSubmission {
  readonly position: number;
  readonly submissionId: string;
  readonly change: Omit<SyncChange, 'resources'> & { readonly resources: readonly ResourceId[] };
}

/**
 * One complete generation in local storage. Effective rows keep insertion order across updates.
 * An answer can leave the visible row different from both the pending and the confirmed row.
 * Waiting indexes, file originals and local undo history do not belong in storage.
 */
export interface SyncCheckpoint extends SyncCheckpointHeader {
  readonly effective: readonly SyncRecord[];
  readonly keptAside: readonly SyncRecord[];
  readonly pending: readonly StoredSyncSubmission[];
  readonly resources: SyncChange['resources'];
}

export function storedSyncSubmissionOf(entry: PositionedSyncSubmission): StoredSyncSubmission {
  const { position, submissionId, change } = entry;
  return {
    position,
    submissionId,
    change: { ...change, resources: Object.keys(change.resources) as ResourceId[] },
  };
}

/** The pending budget counts the request once and its resource bytes separately by hash. */
export function syncSubmissionBytesOf({ submissionId, change }: SyncSubmission): number {
  return manifestBytesOf({
    submissionId,
    change: { ...change, resources: Object.keys(change.resources) },
  });
}

/** Read the three views at the same instant. The caller can resolve visible resources from the PDF. */
export function syncCheckpointOf(
  scope: SyncCheckpointScope,
  generation: string,
  state: SyncState,
  submissions: readonly PositionedSyncSubmission[],
  bytesOf: (records: readonly SyncRecord[]) => SyncChange['resources'],
  order: Iterable<string> = state.records.keys(),
): SyncCheckpoint {
  if (!state.server) throw new Error('sync: a checkpoint requires server ordering');
  const effective: SyncRecord[] = [];
  for (const key of order) {
    const row = state.records.get(key)!;
    if (row.rev.n > 0) effective.push(row);
  }
  const keptAside = [...state.server.keptAside.values()];
  const pending = submissions.map(storedSyncSubmissionOf);
  const resources = bytesOf([
    ...effective,
    ...keptAside,
    ...pending.flatMap(({ change }) => change.records),
  ]);
  // Copy the worker's rows and buffers together. A storage adapter can transfer this copy.
  return structuredClone({
    format: SYNC_CHECKPOINT_FORMAT,
    version: SYNC_CHECKPOINT_VERSION,
    base: scope.base,
    userId: scope.userId,
    generation,
    effective,
    keptAside,
    pending,
    resources,
  });
}
