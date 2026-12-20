import type { PageImageHandle } from '@embedpdf/core';

/**
 * The client-side counterpart of the server's read-through cache: per-key
 * singleflight + cost-budgeted LRU over encoded page images.
 *
 * The key is the raster's canonical identity (for page rasters: width,
 * annotations flag, epoch and format, built by `rasterKey` in the
 * controller; for tiles: `TileManager`'s tile key), so the render points do
 * the caching work: every ask at one point is the same key, and
 * re-crossings (zoom 1280 → 2560 → back) resolve instantly from the LRU
 * instead of re-rendering. Epoch bumps mint new keys; stale-epoch entries
 * age out through the LRU (they are never re-requested).
 *
 * The budget is cost, approximately bytes: an entry costs its encoded byte
 * length when the handle carries bytes (local), its pixel count as a
 * decoded-order estimate otherwise (URL-backed cloud handles), and 1 when
 * neither is known. Entry counts lie — a 512² webp tile and a BMP full page
 * differ by 100× — and long deep-zoom sessions cycle hundreds of tile keys,
 * so the budget is what actually bounds memory.
 *
 * Consumer aborts are refcounted: a caller abandoning a fetch (camera moved,
 * layer unmounted) detaches without killing it for other consumers; the
 * underlying engine call aborts only when the last in-flight consumer leaves.
 * Resolved entries are kept (evictable by LRU) — an abort after resolution
 * is a no-op by design.
 */
export class RasterStore {
  private readonly entries = new Map<string, Entry>();
  private tick = 0;
  private total = 0;

  constructor(private maxCost = 128 * 1024 * 1024) {}

  /** Update the cost budget and evict oldest consumer-free entries until within it. */
  setMaxCost(maxCost: number): void {
    this.maxCost = maxCost;
    this.evict();
  }

  acquire(
    key: string,
    fetch: (signal: AbortSignal) => Promise<PageImageHandle>,
    signal?: AbortSignal,
  ): Promise<PageImageHandle> {
    const existing = this.entries.get(key);
    if (existing) {
      existing.used = ++this.tick;
      return this.attach(key, existing, signal);
    }

    const abort = new AbortController();
    const entry: Entry = {
      promise: undefined as unknown as Promise<PageImageHandle>,
      refs: 0,
      abort,
      used: ++this.tick,
    };
    entry.promise = fetch(abort.signal).then(
      (handle) => {
        entry.handle = handle;
        entry.cost = costOf(handle);
        this.total += entry.cost;
        this.evict(); // cost is known only now — budget check at resolution
        return handle;
      },
      (error) => {
        // Failed fetches must not be sticky — drop so the next ask retries.
        this.drop(key, entry);
        throw error;
      },
    );
    // Swallow the shared promise's rejection when no consumer is attached
    // (everyone aborted) — each consumer observes it via its own attachment.
    entry.promise.catch(() => {});
    this.entries.set(key, entry);
    this.evict();
    return this.attach(key, entry, signal);
  }

  /** Resolved handle if present — synchronous peek for paint-time reuse. */
  peek(key: string): PageImageHandle | undefined {
    const entry = this.entries.get(key);
    if (entry?.handle) entry.used = ++this.tick;
    return entry?.handle;
  }

  get size(): number {
    return this.entries.size;
  }

  /** Total cost (~bytes) of resolved entries — the budgeted quantity. */
  get costUsed(): number {
    return this.total;
  }

  private attach(key: string, entry: Entry, signal?: AbortSignal): Promise<PageImageHandle> {
    if (signal?.aborted) return Promise.reject(abortReason(signal));
    // Every consumer holds a ref while the fetch is in flight — including
    // signal-less ones ("I never abandon"), otherwise a signal-bearing
    // sibling's abort could kill a fetch someone else is still awaiting.
    entry.refs += 1;
    if (!signal) {
      const release = () => {
        entry.refs -= 1;
      };
      entry.promise.then(release, release);
      return entry.promise;
    }
    let settled = false;
    return new Promise<PageImageHandle>((resolve, reject) => {
      const onAbort = () => {
        if (settled) return;
        settled = true;
        entry.refs -= 1;
        // Last live consumer walking away from an unresolved fetch kills it;
        // resolved entries stay for the LRU (that's the cache).
        if (entry.refs <= 0 && entry.handle === undefined) {
          entry.abort.abort(abortReason(signal));
          this.drop(key, entry);
        }
        reject(abortReason(signal));
      };
      signal.addEventListener('abort', onAbort, { once: true });
      entry.promise.then(
        (handle) => {
          if (settled) return;
          settled = true;
          entry.refs -= 1;
          signal.removeEventListener('abort', onAbort);
          resolve(handle);
        },
        (error) => {
          if (settled) return;
          settled = true;
          entry.refs -= 1;
          signal.removeEventListener('abort', onAbort);
          reject(error);
        },
      );
    });
  }

  /** Remove an entry, keeping the cost ledger honest. */
  private drop(key: string, entry: Entry): void {
    if (this.entries.get(key) !== entry) return;
    this.entries.delete(key);
    if (entry.cost !== undefined) this.total -= entry.cost;
  }

  private evict(): void {
    if (this.total <= this.maxCost) return;
    // Oldest-first over evictable entries: resolved and consumer-free.
    const candidates = [...this.entries.entries()]
      .filter(([, entry]) => entry.refs <= 0 && entry.handle !== undefined)
      .sort((left, right) => left[1].used - right[1].used);
    for (const [key, entry] of candidates) {
      if (this.total <= this.maxCost) return;
      this.drop(key, entry);
    }
  }
}

interface Entry {
  promise: Promise<PageImageHandle>;
  handle?: PageImageHandle;
  /** Approximate bytes; set at resolution (see class doc). */
  cost?: number;
  refs: number;
  abort: AbortController;
  used: number;
}

/** Approximate memory cost: encoded bytes when known, pixel count as a
 *  decoded-order estimate for URL handles, 1 when nothing is known. */
function costOf(handle: PageImageHandle): number {
  if (handle.source?.kind === 'bytes') return handle.source.bytes.byteLength;
  if (handle.width !== undefined && handle.height !== undefined) {
    return handle.width * handle.height;
  }
  return 1;
}

function abortReason(signal: AbortSignal): unknown {
  return signal.reason ?? new DOMException('aborted', 'AbortError');
}
