import {
  commitSyncPlan,
  emptySyncState,
  FILE_REVISION,
  type SyncPlan,
  type SyncRecord,
  type SyncState,
} from '@embedpdf/engine-core/runtime';

/** The worker and the planner share the same standing records. */
export class SyncRecordStore {
  constructor(readonly state: SyncState = emptySyncState()) {}

  get(key: string): SyncRecord | undefined {
    return this.state.records.get(key);
  }

  *records(): IterableIterator<SyncRecord> {
    for (const record of this.state.records.values()) {
      if (record.rev.n !== FILE_REVISION.n) yield record;
    }
  }

  after(plan: SyncPlan): SyncRecordStore {
    return new SyncRecordStore(commitSyncPlan(new Map(this.state.records), plan));
  }
}
