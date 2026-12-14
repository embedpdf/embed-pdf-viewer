import type {
  SyncStorage,
  SyncCheckpoint,
  SyncCheckpointChanges,
} from '@embedpdf/engine-core/runtime';

/** Open against one supplied generation and observe the writes that follow it. */
export function checkpointStorage(
  checkpoint: SyncCheckpoint | null = null,
  write?: (changes: SyncCheckpointChanges) => void,
): SyncStorage {
  return {
    async acquire() {
      return {
        async load() {
          return structuredClone(checkpoint);
        },
        async commit(batch) {
          if (batch.changes) write?.(batch.changes);
          return 'stored';
        },
        release() {},
      };
    },
  };
}
