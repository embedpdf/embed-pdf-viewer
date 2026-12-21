/**
 * Lists as a page or a server fetches them: by name, checked here, kept in a cache that never
 * goes back to an older list, and refreshed on a schedule of their own. A list that can't be
 * refreshed keeps working until it runs out. Whose lists they are is the caller's: it says how
 * each one is checked. A list held is checked again at each refresh, and of a copy in the cache
 * only the bytes count: which list is newer is read from the lists, checked.
 */
import type { TrustListCache, TrustListCopy } from './cache';
import { isDue, isOlderList, messageOf } from './freshness';
import { digestList } from './names';
import type { HeldList } from './port';
import type { TrustListFailure, TrustListRecord } from './snapshot';
import { ListRefused } from './xml/signature';

/** A list that couldn't be had at all: its gap reads `not-loaded`. */
export class ListNotLoaded extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'ListNotLoaded';
  }
}

export interface KeptListsOptions {
  /** Gets a list, or its `.sha256`, by name. */
  fetch: (list: string) => Promise<Uint8Array>;
  cache: TrustListCache;
  refreshSeconds: number;
  /** How long one of Adobe's files counts after Adobe signed it. */
  maxAgeSeconds?: number;
}

/** How a list is checked: its record, or a {@link ListRefused}. */
export type ListCheck = (bytes: Uint8Array, refreshedAt: string) => Promise<TrustListRecord>;

export interface KeptLists {
  /** `list`, as fresh as its schedule says, checked with `check`. */
  get(list: string, check: ListCheck): Promise<HeldList>;
  /** The record of `list` held now, without asking for it, or null. */
  held(list: string): TrustListRecord | null;
  /** Drop the copy held of `list`, so the next {@link KeptLists.get} fetches it again. */
  drop(list: string): void;
}

interface ListState {
  held: { record: TrustListRecord; copy: TrustListCopy } | null;
  failure: TrustListFailure | null;
  /** When the list was last asked for (ms), whatever came of it. */
  askedAt: number;
  cacheRead: boolean;
  pending: Promise<HeldList> | null;
}

export function keptLists(options: KeptListsOptions): KeptLists {
  const states = new Map<string, ListState>();
  const due = (held: HeldList, askedAt: number) =>
    isDue(held, askedAt, options.refreshSeconds, options.maxAgeSeconds);

  const heldOf = (list: string, state: ListState): HeldList =>
    state.held
      ? { record: state.held.record, failure: null }
      : {
          record: null,
          failure: state.failure ?? { list, reason: 'not-loaded', detail: null },
        };

  const get = (list: string, check: ListCheck): Promise<HeldList> => {
    let state = states.get(list);
    if (!state) {
      state = { held: null, failure: null, askedAt: 0, cacheRead: false, pending: null };
      states.set(list, state);
    }
    const current = state;
    if (current.cacheRead && !due(heldOf(list, current), current.askedAt)) {
      return Promise.resolve(heldOf(list, current));
    }
    current.pending ??= refresh(list, current, check).then(() => {
      current.pending = null;
      return heldOf(list, current);
    });
    return current.pending;
  };

  const refresh = async (list: string, state: ListState, check: ListCheck): Promise<void> => {
    let checked = false;
    if (!state.cacheRead) {
      state.cacheRead = true;
      checked = true;
      let copy: TrustListCopy | null = null;
      try {
        copy = await options.cache.read(list);
      } catch {
        // Storage can fail before the cache returns a promise. Fetch the list instead.
      }
      if (copy) {
        // A kept copy is checked again like any other: where the bytes come from doesn't matter.
        const record = await checkStored(copy, check);
        if (record) state.held = { record, copy };
      }
      // A copy stored as refreshed later than now is due: that time is no one's to give.
      const claimsLater = copy !== null && !(Date.parse(copy.refreshedAt) <= Date.now());
      if (state.held && !claimsLater && !due(heldOf(list, state), 0)) return;
    }
    state.askedAt = Date.now();
    const now = new Date().toISOString();
    if (state.held && !checked) {
      // The copy held is checked again first, against what it is checked against now. One that
      // no longer checks is dropped: it is not used, and it keeps no list out for being older.
      const copy = state.held.copy;
      const record = await checkStored(copy, check);
      state.held = record ? { record, copy } : null;
    }
    const held = state.held;
    try {
      if (held && (await digestOf(list)) === held.record.sha256) {
        // The list hasn't changed: the copy held, checked again just now, is current as of now.
        await adopt(
          state,
          { ...held.copy, refreshedAt: now },
          { ...held.record, refreshedAt: now },
          check,
        );
        return;
      }
      let bytes: Uint8Array;
      try {
        bytes = await options.fetch(list);
      } catch (error) {
        state.failure = { list, reason: 'not-loaded', detail: messageOf(error) };
        return;
      }
      const record = await check(bytes, now);
      // A list never goes back: an older one than the one held is refused, and the held one stays.
      if (held && isOlderList(record, held.record)) {
        state.failure = {
          list,
          reason: 'not-authentic',
          detail: olderInWords(record, held.record),
        };
        return;
      }
      await adopt(
        state,
        { list, bytes, sequence: record.sequence, issuedAt: record.issuedAt, refreshedAt: now },
        record,
        check,
      );
    } catch (error) {
      state.failure = failureOf(list, error);
    }
  };

  /**
   * A copy from the cache, checked again. What the cache stored beside the bytes is its word
   * only: the record is read from the bytes, and a refresh time later than now is read as the
   * list's issue date.
   */
  const checkStored = async (copy: TrustListCopy, check: ListCheck) => {
    const record = await check(copy.bytes, copy.refreshedAt).catch(() => null);
    if (!record || Date.parse(record.refreshedAt) <= Date.now()) return record;
    return { ...record, refreshedAt: record.issuedAt };
  };

  /**
   * Keep `copy` in the cache, and hold what the cache kept: ours, or a newer one another page
   * wrote. Which is newer is read from the lists themselves, checked, never from what the cache
   * stored beside them: one that doesn't check, or isn't newer than ours, is replaced by ours.
   */
  const adopt = async (
    state: ListState,
    copy: TrustListCopy,
    record: TrustListRecord,
    check: ListCheck,
  ): Promise<void> => {
    let replacing: TrustListCopy | undefined;
    for (let attempt = 0; attempt < 2; attempt++) {
      let kept: TrustListCopy;
      try {
        kept = await options.cache.keepNewer(copy, replacing);
      } catch {
        // Keep the verified copy in memory even when it could not be saved.
        break;
      }
      if (kept === copy) break;
      const keptRecord = await checkStored(kept, check);
      if (keptRecord && isOlderList(record, keptRecord)) {
        state.held = { record: keptRecord, copy: kept };
        state.failure = null;
        return;
      }
      replacing = kept;
    }
    state.held = { record, copy };
    state.failure = null;
  };

  /** The SHA-256 the route says a list has now (hex), or null when it doesn't say. */
  const digestOf = async (list: string): Promise<string | null> => {
    try {
      const text = new TextDecoder()
        .decode(await options.fetch(digestList(list)))
        .trim()
        .toLowerCase();
      return /^[0-9a-f]{64}$/.test(text) ? text : null;
    } catch {
      return null;
    }
  };

  return {
    get,
    held: (list) => states.get(list)?.held?.record ?? null,
    drop: (list) => {
      const state = states.get(list);
      if (!state) return;
      state.held = null;
      state.failure = null;
      state.askedAt = 0;
    },
  };
}

/** Why `list` couldn't be had, from what a check threw. */
export function failureOf(list: string, error: unknown): TrustListFailure {
  if (error instanceof ListRefused) return { list, reason: error.reason, detail: error.message };
  if (error instanceof ListNotLoaded) return { list, reason: 'not-loaded', detail: error.message };
  return { list, reason: 'other', detail: messageOf(error) };
}

/** Why `fetched` is refused for `held`, in words. */
function olderInWords(fetched: TrustListRecord, held: TrustListRecord): string {
  if (fetched.sequence !== null && held.sequence !== null) {
    return `the list fetched is number ${fetched.sequence}, older than number ${held.sequence} already held`;
  }
  return `the list fetched was issued at ${fetched.issuedAt}, before the one already held (${held.issuedAt})`;
}
