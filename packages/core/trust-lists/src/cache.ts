/**
 * Where fetched lists are kept between checks and between visits. A list never goes back: the
 * cache keeps the newer of what it holds and what it is given, in one step, so two pages that
 * write at once can't put an older list over a newer one.
 */

/** A list as it was fetched, with what tells a newer copy from an older one. */
export interface TrustListCopy {
  /** The list's name, such as `'eu/DE'`. */
  list: string;
  /** The list, as it was fetched. It is checked again each time it is used. */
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
   * copy kept.
   */
  keepNewer(copy: TrustListCopy): Promise<TrustListCopy>;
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

/** A cache in the memory of the page or process, for as long as it runs. */
export function memoryTrustListCache(): TrustListCache {
  const copies = new Map<string, TrustListCopy>();
  return {
    read: async (list) => copies.get(list) ?? null,
    keepNewer: async (copy) => {
      const held = copies.get(copy.list);
      if (held && !isNewer(copy, held)) return held;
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
      const found = await requestResult<TrustListCopy | undefined>(
        transaction.objectStore(STORE).get(list),
      );
      return found ? copyOf(found) : null;
    },
    keepNewer: async (copy) => {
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
          const held = read.result as TrustListCopy | undefined;
          if (held && !isNewer(copy, held)) {
            resolve(copyOf(held));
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
