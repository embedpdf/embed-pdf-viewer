import 'fake-indexeddb/auto';
import { describe, expect, test } from 'vitest';

import {
  indexedDbTrustListCache,
  memoryTrustListCache,
  type TrustListCache,
  type TrustListCopy,
} from '../src/cache';

const copy = (sequence: number | null, overrides: Partial<TrustListCopy> = {}): TrustListCopy => ({
  list: 'eu/DE',
  bytes: new TextEncoder().encode(`list ${sequence}`),
  sequence,
  issuedAt: '2026-12-01T00:00:00.000Z',
  refreshedAt: '2026-12-01T00:00:00.000Z',
  ...overrides,
});

let databases = 0;
const caches: Record<string, () => TrustListCache> = {
  memory: () => memoryTrustListCache(),
  IndexedDB: () => indexedDbTrustListCache(`test-${databases++}`),
};

describe.each(Object.keys(caches))('the %s cache', (kind) => {
  const make = caches[kind]!;

  test('holds nothing at first', async () => {
    expect(await make().read('eu/DE')).toBeNull();
  });

  test('keeps a newer list, and says which it kept', async () => {
    const cache = make();
    const first = copy(5);
    expect(await cache.keepNewer(first)).toBe(first);
    const second = copy(6);
    expect(await cache.keepNewer(second)).toBe(second);
    expect((await cache.read('eu/DE'))?.sequence).toBe(6);
  });

  test('never goes back to an older list', async () => {
    const cache = make();
    await cache.keepNewer(copy(6));
    const kept = await cache.keepNewer(copy(5));
    expect(kept.sequence).toBe(6);
    expect(new TextDecoder().decode(kept.bytes)).toBe('list 6');
    expect((await cache.read('eu/DE'))?.sequence).toBe(6);
  });

  test('the same list fetched again later is kept, with its new time', async () => {
    const cache = make();
    await cache.keepNewer(copy(6));
    const later = copy(6, { refreshedAt: '2026-12-02T00:00:00.000Z' });
    expect(await cache.keepNewer(later)).toBe(later);
    expect((await cache.read('eu/DE'))?.refreshedAt).toBe('2026-12-02T00:00:00.000Z');
  });

  test('a list with no number is newer when it was issued later', async () => {
    const cache = make();
    await cache.keepNewer(copy(null, { issuedAt: '2026-12-02T00:00:00.000Z' }));
    expect((await cache.keepNewer(copy(null))).issuedAt).toBe('2026-12-02T00:00:00.000Z');
  });

  test('keeps each list apart', async () => {
    const cache = make();
    await cache.keepNewer(copy(6));
    await cache.keepNewer(copy(2, { list: 'eu/FR' }));
    expect((await cache.read('eu/DE'))?.sequence).toBe(6);
    expect((await cache.read('eu/FR'))?.sequence).toBe(2);
  });

  test('replaces a newer copy the caller found no longer checks', async () => {
    const cache = make();
    const failing = await cache.keepNewer(copy(999));
    const genuine = copy(5);
    expect((await cache.keepNewer(genuine)).sequence).toBe(999);
    expect(await cache.keepNewer(genuine, failing)).toBe(genuine);
    expect((await cache.read('eu/DE'))?.sequence).toBe(5);
  });

  test('keeps a newer copy than the one the caller found failing, written since', async () => {
    const cache = make();
    const failing = await cache.keepNewer(copy(999));
    await cache.keepNewer(copy(1000));
    expect((await cache.keepNewer(copy(5), failing)).sequence).toBe(1000);
  });

  test('two writers at once keep the newer list, whichever writes first', async () => {
    for (const order of [
      [5, 6],
      [6, 5],
    ]) {
      const cache = make();
      await cache.keepNewer(copy(4));
      const kept = await Promise.all(order.map((sequence) => cache.keepNewer(copy(sequence))));
      // Each writer is told what was kept when it wrote: never older than what it gave.
      expect(kept.map((value) => value.sequence)).toEqual(order[0] === 5 ? [5, 6] : [6, 6]);
      expect((await cache.read('eu/DE'))?.sequence).toBe(6);
    }
  });
});

describe('an IndexedDB entry this code didn’t write', () => {
  test.each([
    ['without a number or dates', { list: 'eu/DE', bytes: new Uint8Array([1, 2, 3]) }],
    ['with dates that are no time', { ...copy(7), issuedAt: 'soon', refreshedAt: 'later' }],
    ['without bytes', { ...copy(7), bytes: 'list 7' }],
  ])('%s is read as none, and replaced', async (_name, entry) => {
    const name = `foreign-${databases++}`;
    await new Promise<void>((resolve, reject) => {
      const open = indexedDB.open(name, 1);
      open.onupgradeneeded = () => open.result.createObjectStore('lists', { keyPath: 'list' });
      open.onsuccess = () => {
        const transaction = open.result.transaction('lists', 'readwrite');
        transaction.objectStore('lists').put(entry);
        transaction.oncomplete = () => {
          open.result.close();
          resolve();
        };
        transaction.onerror = () => reject(transaction.error);
      };
    });
    const cache = indexedDbTrustListCache(name);
    expect(await cache.read('eu/DE')).toBeNull();
    const good = copy(5);
    expect(await cache.keepNewer(good)).toBe(good);
    expect((await cache.read('eu/DE'))?.sequence).toBe(5);
  });
});

describe('two pages with one IndexedDB database', () => {
  test('writing at once keep the newer list', async () => {
    const name = `shared-${databases++}`;
    // Two caches over one database, as two tabs each open it.
    const one = indexedDbTrustListCache(name);
    const two = indexedDbTrustListCache(name);
    await one.keepNewer(copy(4));
    const writes = [];
    // The newest first: a cache that read in one step and wrote in another would let the last
    // writer, with the oldest list, win.
    for (let i = 0; i < 10; i++) {
      writes.push(one.keepNewer(copy(24 - 2 * i)), two.keepNewer(copy(23 - 2 * i)));
    }
    await Promise.all(writes);
    expect((await one.read('eu/DE'))?.sequence).toBe(24);
    expect((await two.read('eu/DE'))?.sequence).toBe(24);
  });
});
