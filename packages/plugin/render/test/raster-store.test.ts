import { describe, expect, it } from 'vitest';
import type { PageImageHandle } from '@embedpdf/core';

import { RasterStore } from '../src/raster-store';

const handle = (id: string) => ({ id }) as unknown as PageImageHandle;
const ready = (id: string) => () => Promise.resolve(handle(id));

describe('RasterStore', () => {
  it('singleflight: concurrent acquires of one key run the fetch once', async () => {
    const store = new RasterStore();
    let fetches = 0;
    let resolveFetch!: (image: PageImageHandle) => void;
    const fetch = () => {
      fetches += 1;
      return new Promise<PageImageHandle>((resolve) => {
        resolveFetch = resolve;
      });
    };
    const first = store.acquire('k', fetch);
    const second = store.acquire('k', fetch);
    expect(fetches).toBe(1);
    resolveFetch(handle('one'));
    expect(await first).toBe(await second);
  });

  it('resolved entries serve synchronously via peek and survive aborts', async () => {
    const store = new RasterStore();
    await store.acquire('k', ready('one'));
    expect(store.peek('k')).toEqual(handle('one'));
    // An abort after resolution is a no-op — the cache keeps the raster.
    const controller = new AbortController();
    const again = store.acquire('k', ready('two'), controller.signal);
    controller.abort();
    expect(store.peek('k')).toEqual(handle('one'));
    await again.catch(() => {}); // wrapper may reject; entry must survive
    expect(store.peek('k')).toEqual(handle('one'));
  });

  it('a failed fetch is not sticky — the next acquire retries', async () => {
    const store = new RasterStore();
    await expect(store.acquire('k', () => Promise.reject(new Error('boom')))).rejects.toThrow(
      'boom',
    );
    expect(await store.acquire('k', ready('retry'))).toEqual(handle('retry'));
  });

  it('LRU eviction: oldest consumer-free resolved entries go first, capacity holds', async () => {
    const store = new RasterStore(3);
    await store.acquire('a', ready('a'));
    await store.acquire('b', ready('b'));
    await store.acquire('c', ready('c'));
    store.peek('a'); // freshen 'a' — 'b' is now the LRU candidate
    await store.acquire('d', ready('d'));
    expect(store.size).toBe(3);
    expect(store.peek('b')).toBeUndefined();
    expect(store.peek('a')).toEqual(handle('a'));
    expect(store.peek('d')).toEqual(handle('d'));
  });

  it('setMaxCost trims oldest consumer-free entries immediately', async () => {
    const store = new RasterStore(3);
    await store.acquire('a', ready('a'));
    await store.acquire('b', ready('b'));
    await store.acquire('c', ready('c'));
    store.setMaxCost(1);
    expect(store.size).toBe(1);
    expect(store.peek('a')).toBeUndefined();
    expect(store.peek('b')).toBeUndefined();
    expect(store.peek('c')).toEqual(handle('c'));
  });

  it('in-flight entries are never evicted, even over capacity', async () => {
    const store = new RasterStore(1);
    let resolveFetch!: (image: PageImageHandle) => void;
    const pending = store.acquire(
      'slow',
      () =>
        new Promise<PageImageHandle>((resolve) => {
          resolveFetch = resolve;
        }),
    );
    await store.acquire('fast', ready('fast'));
    resolveFetch(handle('slow'));
    expect(await pending).toEqual(handle('slow'));
  });
});
