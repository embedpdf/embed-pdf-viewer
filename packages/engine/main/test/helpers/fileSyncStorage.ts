import { createHash } from 'node:crypto';
import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { serialize, deserialize } from 'node:v8';

import type {
  SyncStorage,
  SyncCheckpointHeader,
  SyncCheckpointChanges,
} from '@embedpdf/engine-core/runtime';
import { CheckpointRows } from './CheckpointRows';

const reservations = new Set<string>();
interface FileData {
  header: SyncCheckpointHeader;
  owner: string;
  log: SyncCheckpointChanges[];
}

/** A single-process Node test adapter. Rebuild the rows from an atomically replaced file. */
export function fileSyncStorage(directory: string): SyncStorage {
  return {
    async acquire({ userId, base }) {
      const key = createHash('sha256')
        .update(JSON.stringify([userId, base.sha256, base.sizeBytes, base.layerSha256]))
        .digest('hex');
      const file = join(directory, key);
      if (reservations.has(file)) return null;
      reservations.add(file);
      let active = true;
      const read = (): FileData | null =>
        existsSync(file) ? deserialize(readFileSync(file)) : null;
      return {
        async load() {
          const saved = read();
          if (!saved) return null;
          const rows = new CheckpointRows();
          for (const changes of saved.log) rows.commit(changes);
          return rows.read(saved.header);
        },
        async commit(batch, signal) {
          if (!active || signal.aborted) return 'aborted';
          const previous = read();
          if (previous && previous.header.version !== batch.version) return 'stale';
          if (batch.changes && previous?.owner !== batch.owner) return 'stale';
          if (previous?.owner === batch.owner && previous.header.generation === batch.generation)
            return 'stored';
          if ((previous?.header.generation ?? null) !== batch.expected) return 'stale';
          const log = previous?.log ?? [];
          if (batch.changes) log.push(batch.changes);
          const data: FileData = {
            header: {
              format: 'embedpdf/sync-checkpoint',
              version: batch.version,
              userId,
              base,
              generation: batch.generation,
            },
            owner: batch.owner,
            log,
          };
          writeFileSync(file + '.next', serialize(data), { flush: true });
          renameSync(file + '.next', file);
          return 'stored';
        },
        release() {
          if (active) {
            active = false;
            reservations.delete(file);
          }
        },
      };
    },
  };
}
