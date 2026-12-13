import {
  compareSyncRevisions,
  emptySyncState,
  encodeSyncKey,
  EngineError,
  EngineErrorCode,
  FILE_REVISION,
  type SyncKeyEntry,
  type SyncPlan,
  type SyncRecord,
  type SyncState,
} from '@embedpdf/engine-core/runtime';

/** The planner reads the revision and owner directly from the standing record. */
class Entry implements SyncKeyEntry {
  constructor(readonly record: SyncRecord) {}

  get rev() {
    return this.record.rev;
  }

  get deleted() {
    return this.record.data === null;
  }

  get owner() {
    return this.record.owner;
  }
}

/**
 * One record per changed key. The planner's waiting index points to the
 * same records, including file children at revision zero. A transaction
 * keeps its previous store until the PDF commits.
 */
export class SyncRecordStore {
  readonly state: SyncState;

  constructor(
    private readonly rows: ReadonlyMap<string, Entry> = new Map(),
    state: SyncState = emptySyncState(),
  ) {
    this.state = { ...state, keys: rows };
  }

  get(key: string): SyncRecord | undefined {
    return this.rows.get(key)?.record;
  }

  *records(): IterableIterator<SyncRecord> {
    for (const { record } of this.rows.values()) {
      if (record.rev.n !== FILE_REVISION.n) yield record;
    }
  }

  /** Keep only the winners, including cascaded children absent from the write's own records. */
  after(plan: SyncPlan, local: readonly SyncRecord[]): SyncRecordStore {
    const changed = new Map<string, SyncRecord>();
    for (const record of local) changed.set(encodeSyncKey(record.key), record);
    for (const record of plan.result.applied) changed.set(encodeSyncKey(record.key), record);
    const rows = new Map<string, Entry>();
    const waiting = new Map<string, SyncRecord>();
    for (const [key, next] of plan.state.keys) {
      let entry = this.rows.get(key);
      if (!entry || compareSyncRevisions(next.rev, entry.rev) !== 0) {
        const record = plan.state.waiting.get(key) ?? changed.get(key);
        if (!record || compareSyncRevisions(next.rev, record.rev) !== 0) {
          throw new EngineError(EngineErrorCode.Unknown, 'sync: missing winning record for ' + key);
        }
        // Inline transports share references with the app, including
        // change events and apply results. No caller owns the stored data.
        entry = new Entry(structuredClone(record));
      }
      rows.set(key, entry);
      if (plan.state.waiting.has(key)) waiting.set(key, entry.record);
    }
    return new SyncRecordStore(rows, { ...plan.state, waiting });
  }
}
