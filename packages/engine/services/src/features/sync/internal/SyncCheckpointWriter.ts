import {
  storedSyncSubmissionOf,
  syncCheckpointOf,
  type ResourceId,
  type StoredSyncSubmission,
  type SyncChange,
  type SyncCheckpoint,
  type SyncCheckpointScope,
  type SyncRecord,
  type SyncState,
} from '@embedpdf/engine-core/runtime';

import type { SyncRecordStore } from './SyncRecordStore';
import { JournaledMap, type MapJournal } from '../../../shared/journaledMap';

/** Apply each list in order. A null value removes the entry, a row with null data is a deletion. */
export interface SyncCheckpointChanges {
  readonly effective: ReadonlyMap<string, SyncRecord | null>;
  readonly keptAside: ReadonlyMap<string, SyncRecord | null>;
  readonly pending: ReadonlyMap<string, StoredSyncSubmission | null>;
  readonly resources: SyncChange['resources'];
  readonly released: readonly ResourceId[];
}

type ReadBytes = (records: readonly SyncRecord[]) => SyncChange['resources'];

/**
 * Only a document with storage counts the resources in its complete checkpoint. The worker's
 * separate byte cache can let go of a visible attachment as soon as the PDF can supply it.
 */
export class SyncCheckpointWriter {
  private readonly references: Map<ResourceId, number>;
  /** A rollback can reinsert a deleted row at the end of the live map. Only committed changes move keys here. */
  private readonly order = new Set<string>();

  constructor(
    private readonly journal: MapJournal,
    private readonly store: SyncRecordStore,
    private readonly bytesOf: ReadBytes,
  ) {
    const { state, submissions } = store;
    if (!state.server || !submissions)
      throw new Error('sync: a checkpoint requires server ordering');
    this.references = new JournaledMap(journal);
    for (const [key, row] of state.records) {
      if (!row.rev.n) continue;
      this.order.add(key);
      this.count(row, 1);
    }
    for (const row of state.server.keptAside.values()) this.count(row, 1);
    for (const { change } of submissions.ordered()) {
      for (const row of change.records) this.count(row, 1);
    }
  }

  full(scope: SyncCheckpointScope, generation: string): SyncCheckpoint {
    return syncCheckpointOf(
      scope,
      generation,
      this.store.state,
      this.store.submissions!.ordered(),
      this.bytesOf,
      this.order,
    );
  }

  /** A pending delete keeps its place even when there is no PDF object to capture at open. */
  *following(key: string): Iterable<string> {
    let found = false;
    for (const other of this.order) {
      if (found) yield other;
      else if (other === key) found = true;
    }
  }

  committed(changes: SyncCheckpointChanges): void {
    for (const [key, row] of changes.effective) {
      if (row) this.order.add(key);
      else this.order.delete(key);
    }
  }

  private count(row: SyncRecord, delta: number): void {
    for (const id of Object.values(row.resources)) {
      if (!id) continue;
      const n = (this.references.get(id) ?? 0) + delta;
      if (n) this.references.set(id, n);
      else this.references.delete(id);
    }
  }

  /** Prepare once before committing a job. Rollback restores the counts along with the rows. */
  changes(before: SyncState): SyncCheckpointChanges | null {
    const { state, submissions } = this.store;
    const effective = new Map<string, SyncRecord | null>();
    const keptAside = new Map<string, SyncRecord | null>();
    const pending = new Map<string, StoredSyncSubmission | null>();
    const sources = new Map<ResourceId, SyncRecord>();
    const add = (row: SyncRecord) => {
      this.count(row, 1);
      for (const id of Object.values(row.resources)) if (id) sources.set(id, row);
    };
    for (const { key, before: old, after } of this.journal.changesOf(state.records)) {
      const was = old?.rev.n ? old : null;
      const now = after?.rev.n ? after : null;
      if (was === now) continue;
      if (was) this.count(was, -1);
      if (now) add(now);
      effective.set(key, now);
    }
    // Confirmations use a copy-on-write map bounded by the outstanding queue.
    const previous = before.server!.keptAside;
    const current = state.server!.keptAside;
    if (previous !== current) {
      for (const [key, old] of previous) {
        if (current.get(key) === old) continue;
        this.count(old, -1);
        keptAside.set(key, null);
      }
      for (const [key, row] of current) {
        if (previous.get(key) === row) continue;
        add(row);
        keptAside.set(key, row);
      }
    }
    for (const { key, before: old, after } of submissions!.changes(this.journal)) {
      if (old === after) continue;
      if (old) for (const row of old.change.records) this.count(row, -1);
      if (after) for (const row of after.change.records) add(row);
      pending.set(key, after ? storedSyncSubmissionOf(after) : null);
    }
    if (!effective.size && !keptAside.size && !pending.size) return null;

    const released: ResourceId[] = [];
    const read = new Set<SyncRecord>();
    for (const { key, before: old, after } of this.journal.changesOf(this.references)) {
      if (old && !after) released.push(key);
      if (!old && after) read.add(sources.get(key)!);
      else sources.delete(key);
    }
    const resources: Record<ResourceId, Uint8Array> = {};
    if (read.size) {
      const bytes = this.bytesOf([...read]);
      for (const id of sources.keys()) resources[id] = bytes[id]!;
    }
    return structuredClone({ effective, keptAside, pending, resources, released });
  }
}
