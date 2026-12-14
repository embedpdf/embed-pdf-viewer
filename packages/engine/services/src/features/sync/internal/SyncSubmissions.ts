import {
  EngineError,
  EngineErrorCode,
  SYNC_CHANGE_FORMAT,
  SYNC_CHANGE_VERSION,
  assertSyncInput,
  generateUuid,
  manifestBytesOf,
  type ResourceId,
  type SyncBase,
  type SyncChange,
  type SyncRecord,
  type SyncSubmission,
} from '@embedpdf/engine-core/runtime';

import { JournaledMap, type MapJournal } from '../../../shared/journaledMap';

const MAX_SUBMISSIONS = 1000;

interface Entry {
  readonly position: number;
  readonly manifestBytes: number;
  readonly submission: SyncSubmission;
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
    if (this.size >= MAX_SUBMISSIONS) pendingFull('submissions', MAX_SUBMISSIONS, this.size + 1);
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
    this.entries.set(submissionId, {
      position: this.nextPosition++,
      manifestBytes: manifestBytesOf({
        submissionId,
        change: { ...change, resources: Object.keys(resources) },
      }),
      submission: { submissionId, change },
    });
    return submissionId;
  }

  /** Rolling back a deletion reinserts the entry at the end of a Map. Its commit position survives. */
  pending(): SyncSubmission[] {
    const ordered = [...this.entries.values()].sort((a, b) => a.position - b.position);
    // One clone preserves shared buffers across entries while isolating the worker's copy.
    return structuredClone(ordered.map((entry) => entry.submission));
  }

  get(submissionId: string): SyncChange | undefined {
    return this.entries.get(submissionId)?.submission.change;
  }

  remove(submissionId: string): void {
    this.entries.delete(submissionId);
  }

  /** Add the resources to the live set and return the size of the manifests alone. */
  retain(named: Set<ResourceId>): number {
    let bytes = 0;
    for (const { submission, manifestBytes } of this.entries.values()) {
      bytes += manifestBytes;
      for (const id of Object.keys(submission.change.resources)) named.add(id as ResourceId);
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
