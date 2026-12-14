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

import type { SyncOriginal } from './syncOriginal';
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

  constructor(journal: MapJournal, order: 'peer' | 'server' = 'peer') {
    if (order === 'server') this.originals = new JournaledMap(journal);
    this.tables = {
      records: new JournaledMap(journal),
      waiting: new JournaledMap(journal),
      waitingByLink: new JournaledMap(journal),
      unconfirmed: new JournaledMap(journal),
    };
    this.references = new JournaledMap(journal);
    this.state = { ...emptySyncState(order), ...this.tables };
  }

  get(key: string): SyncRecord | undefined {
    return this.tables.records.get(key);
  }

  *records(): IterableIterator<SyncRecord> {
    for (const record of this.tables.records.values()) {
      if (record.rev.n !== FILE_REVISION.n) yield record;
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
