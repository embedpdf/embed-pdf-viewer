import {
  AbortablePromise,
  AbortError,
  EngineError,
  EngineErrorCode,
  assertSyncVersion,
  encodeSyncKey,
  SYNC_CHECKPOINT_FORMAT,
  SYNC_CHECKPOINT_VERSION,
  type SyncStorage,
  type SyncStorageSession,
  type SyncStorageBatch,
  type SyncCheckpoint,
  type SyncCheckpointHeader,
  type SyncCheckpointScope,
  type SyncBase,
  type SyncRecord,
  type ResourceId,
  type StoredSyncSubmission,
} from '@embedpdf/engine-core/runtime';

import { storageTimeouts } from './storageTimeouts';

/** Create a separate store binding for each authenticated account and document. */
export interface IndexedDBSyncStorageOptions {
  readonly workspaceId: string;
  readonly documentId: string;
  readonly userId: string;
  readonly requireExisting?: boolean;
  /** Per storage call, retry decision and normal worker mutation. Defaults to 30 seconds. */
  readonly timeoutMs?: number;
  /** Worker deadline in milliseconds for restoring the loaded checkpoint. Defaults to 120 seconds. */
  readonly restoreTimeoutMs?: number;
}

export interface IndexedDBSyncStorage extends SyncStorage {
  /** Return only the stored generation, including when document grants have been revoked. */
  inspect(base: SyncBase): AbortablePromise<string | null>;
  /** After explicit user confirmation, discard only the inspected generation of this account. */
  discard(base: SyncBase, generation: string): AbortablePromise<boolean>;
}

const databaseName = 'embedpdf-sync';
type Header = SyncCheckpointHeader & { owner: string };
type Entry = { slot: string; key: string } & (
  | { kind: 'effective' | 'keptAside'; value: SyncRecord }
  | { kind: 'pending'; value: StoredSyncSubmission }
  | { kind: 'resources'; key: ResourceId; value: Uint8Array }
);

function conflict(reason: string) {
  return new EngineError(EngineErrorCode.Conflict, 'sync: ' + reason, { details: { reason } });
}

function database(signal: AbortSignal): Promise<IDBDatabase> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) throw new AbortError();
    const cancel = () => reject(conflict('storage-timeout'));
    const req = indexedDB.open(databaseName, 1);
    signal.addEventListener('abort', cancel, { once: true });
    req.onupgradeneeded = () => {
      const db = req.result;
      db.createObjectStore('headers');
      // Replacing an entry reuses its primary key. A deletion and reinsertion appends it.
      const entries = db.createObjectStore('entries', { autoIncrement: true });
      entries.createIndex('slot', 'slot');
      entries.createIndex('identity', ['slot', 'kind', 'key'], { unique: true });
    };
    req.onerror = () => {
      signal.removeEventListener('abort', cancel);
      reject(req.error);
    };
    req.onsuccess = () => {
      signal.removeEventListener('abort', cancel);
      if (signal.aborted) {
        req.result.close();
        reject(new AbortError());
        return;
      }
      req.result.onversionchange = () => req.result.close();
      resolve(req.result);
    };
  });
}

/** All work, including the version and ownership checks, belongs to one transaction. */
function transaction<T>(
  db: IDBDatabase,
  slot: string,
  signal: AbortSignal,
  mode: IDBTransactionMode,
  work: (
    header: Header | undefined,
    headers: IDBObjectStore,
    entries: IDBObjectStore,
    finish: (value: T) => void,
    fail: (error: unknown) => void,
  ) => void,
): Promise<T> {
  return new Promise((resolve, reject) => {
    if (signal.aborted) throw new AbortError();
    const tx = db.transaction(['headers', 'entries'], mode, { durability: 'strict' });
    const abort = () => {
      try {
        tx.abort();
      } catch {
        /* Already committing. The completion event decides. */
      }
    };
    signal.addEventListener('abort', abort, { once: true });
    let result: T;
    let finished = false;
    let failure: unknown;
    tx.onabort = () => {
      signal.removeEventListener('abort', abort);
      reject(failure ?? tx.error ?? new AbortError());
    };
    tx.oncomplete = () => {
      signal.removeEventListener('abort', abort);
      if (finished) resolve(result);
      else reject(conflict('storage-unavailable'));
    };
    const headers = tx.objectStore('headers');
    const get = headers.get(slot);
    get.onsuccess = () => {
      try {
        const header: Header | undefined = get.result;
        if (header !== undefined) {
          if (header?.format !== SYNC_CHECKPOINT_FORMAT) throw conflict('invalid-checkpoint');
          assertSyncVersion('checkpoint', SYNC_CHECKPOINT_VERSION, header.version);
          if (!header.owner || !header.generation) throw conflict('invalid-checkpoint');
        }
        work(
          header,
          headers,
          tx.objectStore('entries'),
          (value) => {
            result = value;
            finished = true;
          },
          (error) => {
            failure = error;
            abort();
          },
        );
      } catch (error) {
        failure = error;
        abort();
      }
    };
  });
}

function load(db: IDBDatabase, slot: string, signal: AbortSignal) {
  return transaction<SyncCheckpoint | null>(
    db,
    slot,
    signal,
    'readonly',
    (header, _headers, entries, finish, fail) => {
      if (!header) {
        const first = entries.index('slot').getKey(slot);
        first.onsuccess = () => {
          if (first.result !== undefined) fail(conflict('invalid-checkpoint'));
          else finish(null);
        };
        return;
      }
      const { owner: _, ...saved } = header;
      const effective: SyncRecord[] = [],
        keptAside: SyncRecord[] = [],
        pending: StoredSyncSubmission[] = [];
      const resources: Record<ResourceId, Uint8Array> = {};
      // Cursor order is insertion order. Read one entry at a time, never an unbounded getAll.
      const request = entries.index('slot').openCursor(slot);
      request.onsuccess = () => {
        try {
          const cursor = request.result;
          if (!cursor) {
            pending.sort((a, b) => a.position - b.position);
            finish({ ...saved, effective, keptAside, pending, resources });
            return;
          }
          const row: Entry = cursor.value;
          switch (row.kind) {
            case 'resources':
              if (!row.key.startsWith('sha256-')) throw conflict('invalid-checkpoint');
              resources[row.key] = row.value;
              break;
            case 'pending':
              if (row.key !== row.value.submissionId) throw conflict('invalid-checkpoint');
              pending.push(row.value);
              break;
            case 'effective':
            case 'keptAside':
              if (row.key !== encodeSyncKey(row.value.key)) throw conflict('invalid-checkpoint');
              (row.kind === 'effective' ? effective : keptAside).push(row.value);
              break;
            default:
              throw conflict('invalid-checkpoint');
          }
          cursor.continue();
        } catch {
          fail(conflict('invalid-checkpoint'));
        }
      };
    },
  );
}

function install(entries: IDBObjectStore, slot: string, batch: SyncStorageBatch) {
  const changes = batch.changes;
  if (!changes) return;
  const update = (kind: Entry['kind'], key: string, value: Entry['value'] | null) => {
    const find = entries.index('identity').getKey([slot, kind, key]);
    find.onsuccess = () => {
      if (value === null) {
        if (find.result !== undefined) entries.delete(find.result);
      } else entries.put({ slot, kind, key, value }, find.result);
    };
  };
  for (const kind of ['effective', 'keptAside', 'pending'] as const) {
    for (const [key, value] of changes[kind]) update(kind, key, value);
  }
  for (const [id, bytes] of Object.entries(changes.resources)) update('resources', id, bytes);
  for (const id of changes.released) update('resources', id, null);
}

// release() fences the old session immediately. Chromium finishes relinquishing
// the Web Lock asynchronously. Wait only for our own releases already in progress.
const releasing = new Map<string, Promise<unknown>>();

/** A Web Lock excludes live tabs. The durable owner token also fences late transactions. */
async function reserve(slot: string, signal: AbortSignal): Promise<(() => void) | null> {
  if (!globalThis.navigator?.locks || !globalThis.indexedDB) throw conflict('storage-unavailable');
  const previous = releasing.get(slot);
  if (previous) await previous;
  if (signal.aborted) throw new AbortError();
  return new Promise((resolve, reject) => {
    const request: Promise<unknown> = navigator.locks.request(
      databaseName + ':' + slot,
      { ifAvailable: true },
      (lock) => {
        if (!lock || signal.aborted) {
          resolve(null);
          return;
        }
        return new Promise<void>((release) => {
          resolve(() => {
            releasing.set(slot, request);
            release();
          });
        });
      },
    );
    void request.catch(reject).finally(() => {
      if (releasing.get(slot) === request) releasing.delete(slot);
    });
  });
}

/**
 * Local browser recovery with IndexedDB and Web Locks. Keep the original file offline separately.
 * An absent slot may also mean the browser evicted site data. Use requireExisting if known.
 */
export function indexedDBSyncStorage(options: IndexedDBSyncStorageOptions): IndexedDBSyncStorage {
  const { workspaceId, documentId, userId, requireExisting } = options;
  const { timeoutMs, restoreTimeoutMs } = storageTimeouts(options);
  if ([workspaceId, documentId, userId].some((id) => typeof id !== 'string' || !id.trim()))
    throw new EngineError(EngineErrorCode.InvalidArg, 'sync: invalid storage identifiers');
  const key = (base: SyncBase) =>
    JSON.stringify([
      workspaceId,
      documentId,
      userId,
      base.sha256,
      base.sizeBytes,
      base.layerSha256 ?? null,
    ]);

  function manage<T>(
    base: SyncBase,
    operation: (db: IDBDatabase, slot: string, signal: AbortSignal) => Promise<T>,
  ) {
    const slot = key(base);
    return AbortablePromise.run(async (signal) => {
      const controller = new AbortController();
      const cancel = () => controller.abort();
      signal.addEventListener('abort', cancel, { once: true });
      const timer = setTimeout(cancel, timeoutMs);
      try {
        const db = await database(controller.signal);
        try {
          return await operation(db, slot, controller.signal);
        } finally {
          db.close();
        }
      } finally {
        clearTimeout(timer);
        signal.removeEventListener('abort', cancel);
      }
    });
  }

  return {
    timeoutMs,
    restoreTimeoutMs,
    requireExisting,
    async acquire(
      input: SyncCheckpointScope,
      signal: AbortSignal,
    ): Promise<SyncStorageSession | null> {
      if (input.userId !== userId)
        throw new EngineError(
          EngineErrorCode.Forbidden,
          'sync: storage belongs to another account',
        );
      const base = { ...input.base };
      const slot = key(base);
      const unlock = await reserve(slot, signal);
      if (!unlock) return null;
      let db: IDBDatabase;
      try {
        db = await database(signal);
      } catch (error) {
        unlock();
        throw error;
      }
      let active = true;

      // A closed connection cannot start a transaction. Keep the Web Lock and
      // run the same checks on a fresh connection, once, within the original deadline.
      async function connected<T>(signal: AbortSignal, run: () => Promise<T>): Promise<T> {
        try {
          return await run();
        } catch (error) {
          if (
            !active ||
            signal.aborted ||
            !(error instanceof DOMException) ||
            error.name !== 'InvalidStateError'
          )
            throw error;
          const fresh = await database(signal);
          if (!active || signal.aborted) {
            fresh.close();
            throw new AbortError();
          }
          db.close();
          db = fresh;
          return run();
        }
      }
      return {
        load: (signal) => connected(signal, () => load(db, slot, signal)),
        async commit(batch, signal) {
          if (!active) return 'stale';
          return connected(signal, () =>
            transaction<'stale' | 'stored'>(
              db,
              slot,
              signal,
              'readwrite',
              (old, headers, entries, finish) => {
                if (
                  !active ||
                  batch.version !== SYNC_CHECKPOINT_VERSION ||
                  (batch.changes !== null && old?.owner !== batch.owner)
                ) {
                  finish('stale');
                  return;
                }
                if (old?.owner === batch.owner && old.generation === batch.generation) {
                  finish('stored');
                  return;
                }
                if ((old?.generation ?? null) !== batch.expected) {
                  finish('stale');
                  return;
                }
                headers.put(
                  {
                    format: SYNC_CHECKPOINT_FORMAT,
                    version: batch.version,
                    base,
                    userId,
                    owner: batch.owner,
                    generation: batch.generation,
                  },
                  slot,
                );
                install(entries, slot, batch);
                finish('stored');
              },
            ),
          );
        },
        release() {
          if (active) {
            active = false;
            db.close();
            unlock();
          }
        },
      };
    },
    inspect(base) {
      return manage(base, (db, slot, signal) =>
        transaction<string | null>(
          db,
          slot,
          signal,
          'readonly',
          (header, _headers, _entries, finish) => finish(header?.generation ?? null),
        ),
      );
    },
    discard(base, generation) {
      return manage(base, async (db, slot, signal) => {
        const unlock = await reserve(slot, signal);
        if (!unlock) throw conflict('storage-busy');
        try {
          return await transaction<boolean>(
            db,
            slot,
            signal,
            'readwrite',
            (old, headers, entries, finish) => {
              if (!old || old.generation !== generation) {
                finish(false);
                return;
              }
              headers.delete(slot);
              const request = entries.index('slot').openKeyCursor(slot);
              request.onsuccess = () => {
                const cursor = request.result;
                if (cursor) {
                  entries.delete(cursor.primaryKey);
                  cursor.continue();
                } else finish(true);
              };
            },
          );
        } finally {
          unlock();
        }
      });
    },
  };
}
