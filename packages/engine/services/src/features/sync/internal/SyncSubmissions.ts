import {
  EngineError,
  EngineErrorCode,
  SYNC_CHANGE_FORMAT,
  SYNC_CHANGE_VERSION,
  assertSyncInput,
  generateUuid,
  MAX_SYNC_SUBMISSIONS,
  syncSubmissionBytesOf,
  type PositionedSyncSubmission,
  type ResourceId,
  type SyncBase,
  type SyncChange,
  type SyncRecord,
  type SyncSubmission,
} from '@embedpdf/engine-core/runtime';

import { JournaledMap, type MapJournal } from '../../../shared/journaledMap';

interface Entry extends PositionedSyncSubmission {
  readonly manifestBytes: number;
}

/** The document's outstanding changes, independent of the history of local operation ids. */
export class SyncSubmissions {
  private readonly entries: Map<string, Entry>;
  private nextPosition = 0;

  constructor(journal: MapJournal) {
    this.entries = new JournaledMap(journal);
  }

  get size(): number {
    return this.entries.size;
  }

  /** Keep the exact rows of this write. Byte buffers are owned by the tracker's hash table. */
  add(
    opId: string,
    base: SyncBase,
    records: readonly SyncRecord[],
    resources: SyncChange['resources'],
  ): string {
    if (this.size >= MAX_SYNC_SUBMISSIONS)
      pendingFull('submissions', MAX_SYNC_SUBMISSIONS, this.size + 1);
    const submissionId = generateUuid();
    const change: SyncChange = {
      format: SYNC_CHANGE_FORMAT,
      version: SYNC_CHANGE_VERSION,
      base,
      opId,
      records: structuredClone(records),
      resources,
    };
    assertSyncInput(change);
    this.insert({ position: this.nextPosition, submissionId, change });
    return submissionId;
  }

  /** Install a validated queue in a fresh session without allocating replacement ids. */
  load(pending: readonly PositionedSyncSubmission[]): void {
    if (this.size) throw new Error('sync: pending queue already populated');
    if (pending.length > MAX_SYNC_SUBMISSIONS)
      pendingFull('submissions', MAX_SYNC_SUBMISSIONS, pending.length);
    for (const entry of pending) this.insert(entry);
  }

  private insert(entry: PositionedSyncSubmission): void {
    this.entries.set(entry.submissionId, { ...entry, manifestBytes: syncSubmissionBytesOf(entry) });
    this.nextPosition = entry.position + 1;
  }

  changes(journal: MapJournal) {
    return journal.changesOf(this.entries);
  }

  ordered(): readonly PositionedSyncSubmission[] {
    return [...this.entries.values()].sort((a, b) => a.position - b.position);
  }

  /** Rolling back a deletion reinserts the entry at the end of a Map. Its commit position survives. */
  pending(): SyncSubmission[] {
    // One clone preserves shared buffers across entries while isolating the worker's copy.
    return structuredClone(
      this.ordered().map(({ submissionId, change }) => ({ submissionId, change })),
    );
  }

  get(submissionId: string): SyncChange | undefined {
    return this.entries.get(submissionId)?.change;
  }

  remove(submissionId: string): void {
    this.entries.delete(submissionId);
  }

  /** Add the resources to the live set and return the size of the manifests alone. */
  retain(named: Set<ResourceId>): number {
    let bytes = 0;
    for (const { change, manifestBytes } of this.entries.values()) {
      bytes += manifestBytes;
      for (const id of Object.keys(change.resources)) named.add(id as ResourceId);
    }
    return bytes;
  }
}

export function pendingFull(
  limit: 'submissions' | 'bundleBytes',
  max: number,
  used: number,
): never {
  throw new EngineError(EngineErrorCode.Conflict, 'sync: no room for another pending edit', {
    details: { reason: 'pending-full', limit, max, used },
  });
}
