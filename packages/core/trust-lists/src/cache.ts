/**
 * Where fetched lists are kept between checks and between visits. A list never goes back: the
 * cache keeps the newer of what it holds and what it is given, in one step, so two pages that
 * write at once can't put an older list over a newer one. A copy that no longer checks, or one
 * that isn't a copy at all, holds nothing back. What a copy says beside its bytes is the cache's
 * word only: the page reads which list is newer from the lists, checked.
 */
import { bytesEqual } from './bytes';

/** A list as it was fetched, with what tells a newer copy from an older one. */
export interface TrustListCopy {
  /** The list's name, such as `'eu/DE'`. */
  list: string;
  /** The list, as it was fetched. It is checked again when it is read, and at each refresh. */
  bytes: Uint8Array;
  /** The list's own number. Null when it has none. */
  sequence: number | null;
  /** When the list was issued (ISO 8601). */
  issuedAt: string;
  /** When it was last fetched and found current (ISO 8601). */
  refreshedAt: string;
}

export interface TrustListCache {
  /** The copy held of `list`, or null. */
  read(list: string): Promise<TrustListCopy | null>;
  /**
   * Keep `copy` unless the copy held of its list is newer, in one step, and resolve with the
   * copy kept. `replacing` is a copy the caller found no longer checks: while it is the one
   * held, `copy` replaces it, newer or not.
   */
  keepNewer(copy: TrustListCopy, replacing?: TrustListCopy): Promise<TrustListCopy>;
}

/**
 * Whether `left` is newer than `right`: a higher `sequence`, then a later `issuedAt`, then a
 * later `refreshedAt`.
 */
export function isNewer(left: TrustListCopy, right: TrustListCopy): boolean {
  if (left.sequence !== null && right.sequence !== null && left.sequence !== right.sequence) {
    return left.sequence > right.sequence;
  }
  const issued = Date.parse(left.issuedAt) - Date.parse(right.issuedAt);
  if (issued !== 0) return issued > 0;
  return Date.parse(left.refreshedAt) > Date.parse(right.refreshedAt);
}

/**
 * Whether `value` is a copy as this code writes one. An entry another version wrote, or one cut
 * short, is not: it is read as none, and replaced.
 */
function isCopy(value: unknown): value is TrustListCopy {
  const copy = value as Partial<TrustListCopy> | null;
  return (
    typeof copy === 'object' &&
    copy !== null &&
    typeof copy.list === 'string' &&
    copy.bytes instanceof Uint8Array &&
    (copy.sequence === null || Number.isSafeInteger(copy.sequence)) &&
    typeof copy.issuedAt === 'string' &&
    !Number.isNaN(Date.parse(copy.issuedAt)) &&
    typeof copy.refreshedAt === 'string' &&
    !Number.isNaN(Date.parse(copy.refreshedAt))
  );
}

/** Whether a cache keeps `held` over `copy`: a copy, not the one being replaced, and not older. */
function keepsHeld(held: unknown, copy: TrustListCopy, replacing?: TrustListCopy): boolean {
  if (!isCopy(held)) return false;
  if (replacing && sameCopy(held, replacing)) return false;
  return !isNewer(copy, held);
}

function sameCopy(left: TrustListCopy, right: TrustListCopy): boolean {
  return (
    left.list === right.list &&
    left.sequence === right.sequence &&
    left.issuedAt === right.issuedAt &&
    left.refreshedAt === right.refreshedAt &&
    bytesEqual(left.bytes, right.bytes)
  );
}

/** A cache in the memory of the page or process, for as long as it runs. */
export function memoryTrustListCache(): TrustListCache {
  const copies = new Map<string, TrustListCopy>();
  return {
    read: async (list) => copies.get(list) ?? null,
    keepNewer: async (copy, replacing) => {
      const held = copies.get(copy.list);
      if (held && keepsHeld(held, copy, replacing)) return held;
      copies.set(copy.list, copy);
      return copy;
    },
  };
}

const STORE = 'lists';

/**
 * A cache in the browser's IndexedDB, in the database `name`. Each `keepNewer` is one
 * `readwrite` transaction, so two tabs that write at once keep the newer list.
 */
export function indexedDbTrustListCache(name = 'embedpdf-trust-lists'): TrustListCache {
  let opened: Promise<IDBDatabase> | null = null;
  const database = () =>
    (opened ??= new Promise<IDBDatabase>((resolve, reject) => {
      const request = indexedDB.open(name, 1);
      request.onupgradeneeded = () => {
        if (!request.result.objectStoreNames.contains(STORE)) {
          request.result.createObjectStore(STORE, { keyPath: 'list' });
        }
      };
      request.onsuccess = () => resolve(request.result);
      request.onerror = () => reject(request.error);
    }).catch((error: unknown) => {
      opened = null;
      throw error;
    }));

  return {
    read: async (list) => {
      const transaction = (await database()).transaction(STORE, 'readonly');
      const found = await requestResult<unknown>(transaction.objectStore(STORE).get(list));
      return isCopy(found) ? copyOf(found) : null;
    },
    keepNewer: async (copy, replacing) => {
      const transaction = (await database()).transaction(STORE, 'readwrite');
      const done = new Promise<void>((resolve, reject) => {
        transaction.oncomplete = () => resolve();
        transaction.onerror = () => reject(transaction.error);
        transaction.onabort = () =>
          reject(transaction.error ?? new Error('the transaction was aborted'));
      });
      const store = transaction.objectStore(STORE);
      const kept = await new Promise<TrustListCopy>((resolve, reject) => {
        const read = store.get(copy.list);
        read.onerror = () => reject(read.error);
        read.onsuccess = () => {
          const held: unknown = read.result;
          if (keepsHeld(held, copy, replacing)) {
            resolve(copyOf(held as TrustListCopy));
            return;
          }
          const write = store.put(copyOf(copy));
          write.onerror = () => reject(write.error);
          write.onsuccess = () => resolve(copy);
        };
      });
      await done;
      return kept;
    },
  };
}

function requestResult<T>(request: IDBRequest): Promise<T> {
  return new Promise((resolve, reject) => {
    request.onsuccess = () => resolve(request.result as T);
    request.onerror = () => reject(request.error);
  });
}

/** A plain copy, with the bytes in a `Uint8Array` of their own. */
function copyOf(copy: TrustListCopy): TrustListCopy {
  return {
    list: copy.list,
    bytes: new Uint8Array(copy.bytes),
    sequence: copy.sequence,
    issuedAt: copy.issuedAt,
    refreshedAt: copy.refreshedAt,
  };
}
