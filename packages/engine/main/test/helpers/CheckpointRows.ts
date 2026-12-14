import type {
  ResourceId,
  StoredSyncSubmission,
  SyncCheckpoint,
  SyncCheckpointChanges,
  SyncRecord,
  SyncCheckpointHeader,
} from '@embedpdf/engine-core/runtime';

function install<T>(table: Map<string, T>, changes: ReadonlyMap<string, T | null>) {
  for (const [key, value] of changes) {
    if (value === null) table.delete(key);
    else table.set(key, value);
  }
}

/** A store that only sees each transaction's detached batch. */
export class CheckpointRows {
  readonly effective = new Map<string, SyncRecord>();
  readonly held = new Map<string, SyncRecord>();
  readonly pending = new Map<string, StoredSyncSubmission>();
  readonly resources: Record<ResourceId, Uint8Array> = {};
  readonly changes: SyncCheckpointChanges[] = [];

  commit(batch: SyncCheckpointChanges) {
    this.changes.push(batch);
    install(this.effective, batch.effective);
    install(this.held, batch.keptAside);
    install(this.pending, batch.pending);
    Object.assign(this.resources, batch.resources);
    for (const id of batch.released) delete this.resources[id];
  }

  read(header: SyncCheckpointHeader): SyncCheckpoint {
    return structuredClone({
      ...header,
      effective: [...this.effective.values()],
      keptAside: [...this.held.values()],
      pending: [...this.pending.values()].sort((a, b) => a.position - b.position),
      resources: this.resources,
    });
  }
}
