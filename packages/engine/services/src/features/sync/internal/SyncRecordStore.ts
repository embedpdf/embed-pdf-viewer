import {
  commitSyncPlan,
  emptySyncState,
  FILE_REVISION,
  type ResourceId,
  type SyncPlan,
  type SyncRecord,
  type SyncState,
  type SyncTables,
} from '@embedpdf/engine-core/runtime';

import { SyncCheckpointWriter } from './SyncCheckpointWriter';
import type { SyncOriginal } from './syncOriginal';
import { SyncSubmissions } from './SyncSubmissions';
import { JournaledMap, type MapJournal } from '../../../shared/journaledMap';

/**
 * Only changed entries join the worker's transaction. On rollback its
 * journal restores these maps and the tracker restores the prior counters.
 */
export class SyncRecordStore {
  private readonly tables: SyncTables;
  /** How many waiting records name each buffer. Shared bytes count once. */
  private readonly references: Map<ResourceId, number>;
  state: SyncState;

  /** Private to this layer. Undo eviction cannot discard an unanswered edit's original. */
  readonly originals?: Map<string, SyncOriginal>;
  readonly submissions?: SyncSubmissions;

  constructor(
    private readonly journal: MapJournal,
    order: 'client' | 'server' = 'client',
  ) {
    if (order === 'server') {
      this.originals = new JournaledMap(journal);
      this.submissions = new SyncSubmissions(journal);
    }
    this.tables = {
      records: new JournaledMap(journal),
      waiting: new JournaledMap(journal),
      waitingByLink: new JournaledMap(journal),
      unconfirmed: new JournaledMap(journal),
      unresolved: new JournaledMap(journal),
      waitingUsage: new JournaledMap(journal),
      waitingReferences: new JournaledMap(journal),
    };
    this.references = new JournaledMap(journal);
    this.state = { ...emptySyncState(order), ...this.tables };
  }

  /** Start once on the clean or restored state, before the next write transaction. */
  trackCheckpoints(
    bytesOf: (records: readonly SyncRecord[]) => Readonly<Record<ResourceId, Uint8Array>>,
  ): SyncCheckpointWriter {
    return new SyncCheckpointWriter(this.journal, this, bytesOf);
  }

  get(key: string): SyncRecord | undefined {
    return this.tables.records.get(key);
  }

  *records(): IterableIterator<SyncRecord> {
    const { server } = this.state;
    for (const [key, record] of this.tables.records) {
      // Only a confirmed row belongs in a snapshot, even while the user sees a newer local edit.
      const confirmed = server?.unanswered.has(key) ? server.keptAside.get(key) : record;
      if (confirmed && confirmed.rev.n !== FILE_REVISION.n) yield confirmed;
    }
  }

  waitingResources(): IterableIterator<ResourceId> {
    return this.references.keys();
  }

  commit(plan: SyncPlan): void {
    for (const [key, next] of plan.waiting) {
      const previous = this.tables.waiting.get(key);
      if (previous) this.count(previous, -1);
      if (next) this.count(next, 1);
    }
    for (const [key, held] of plan.unconfirmed) {
      for (const { record } of this.tables.unconfirmed.get(key) ?? []) this.count(record, -1);
      for (const { record } of held) this.count(record, 1);
    }
    this.state = commitSyncPlan(this.tables, plan);
  }

  private count(record: SyncRecord, delta: 1 | -1): void {
    for (const id of Object.values(record.resources)) {
      if (!id) continue;
      const n = (this.references.get(id) ?? 0) + delta;
      if (n) this.references.set(id, n);
      else this.references.delete(id);
    }
  }
}
