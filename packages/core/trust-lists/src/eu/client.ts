/**
 * The European Union's lists as a page or a server fetches them: by name, checked here, kept in
 * a cache that never goes back to an older list, and refreshed on a schedule of their own. A
 * list that can't be refreshed keeps working until its next update.
 */
import type { TrustListCache, TrustListCopy } from '../cache';
import { isDue, isOlderList, messageOf } from '../freshness';
import { digestList, LIST_OF_LISTS, territoryList } from '../names';
import { signerNamed, type HeldList, type ListBook } from '../port';
import type { TrustListFailure, TrustListRecord } from '../snapshot';
import { ListRefused } from '../xml/signature';
import {
  authenticateListOfLists,
  checkNationalList,
  pinnedPublisherSet,
  type ListFetch,
} from './check';

export interface EuBookOptions {
  fetch: ListFetch;
  cache: TrustListCache;
  publishers: readonly Uint8Array[];
  refreshSeconds: number;
}

type Check = (bytes: Uint8Array, refreshedAt: string) => Promise<TrustListRecord>;

interface ListState {
  held: { record: TrustListRecord; copy: TrustListCopy } | null;
  failure: TrustListFailure | null;
  /** When the list was last asked for (ms), whatever came of it. */
  askedAt: number;
  cacheRead: boolean;
  pending: Promise<HeldList> | null;
}

export function euBook(options: EuBookOptions): ListBook {
  const states = new Map<string, ListState>();
  /**
   * Where the publishers of the list of lists start. Once a list that checked led to a newer
   * set, every later list is checked from there, never again from an older set.
   */
  let publishers = pinnedPublisherSet(options.publishers);

  const heldOf = (list: string, state: ListState): HeldList =>
    state.held
      ? { record: state.held.record, failure: null }
      : {
          record: null,
          failure: state.failure ?? { list, reason: 'not-loaded', detail: null },
        };

  const get = (list: string, check: Check): Promise<HeldList> => {
    let state = states.get(list);
    if (!state) {
      state = { held: null, failure: null, askedAt: 0, cacheRead: false, pending: null };
      states.set(list, state);
    }
    const current = state;
    if (
      current.cacheRead &&
      !isDue(heldOf(list, current), current.askedAt, options.refreshSeconds)
    ) {
      return Promise.resolve(heldOf(list, current));
    }
    current.pending ??= refresh(list, current, check).then(() => {
      current.pending = null;
      return heldOf(list, current);
    });
    return current.pending;
  };

  const refresh = async (list: string, state: ListState, check: Check): Promise<void> => {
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
      if (state.held && !claimsLater && !isDue(heldOf(list, state), 0, options.refreshSeconds)) {
        return;
      }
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
          detail: `the list fetched is number ${record.sequence}, older than number ${held.record.sequence} already held`,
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
      state.failure =
        error instanceof ListRefused
          ? { list, reason: error.reason, detail: error.message }
          : { list, reason: 'other', detail: messageOf(error) };
    }
  };

  /**
   * A copy from the cache, checked again. What the cache stored beside the bytes is its word
   * only: the record is read from the bytes, and a refresh time later than now is read as the
   * list's issue date.
   */
  const checkStored = async (copy: TrustListCopy, check: Check) => {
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
    check: Check,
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
    publisherChecked: true,
    listOfLists: () =>
      get(LIST_OF_LISTS, async (bytes, refreshedAt) => {
        const checked = await authenticateListOfLists(bytes, {
          set: publishers,
          fetch: options.fetch,
          refreshedAt,
        });
        publishers = checked.set;
        return checked.record;
      }),
    territory: async (territory, listOfLists) => {
      const list = territoryList(territory);
      const state = states.get(list);
      // A list held is used only while the list of lists still names the certificate that
      // signed it. Otherwise it is dropped, and fetched again now.
      if (state?.held && !(await signerNamed(listOfLists, state.held.record))) {
        state.held = null;
        state.failure = null;
        state.askedAt = 0;
      }
      return get(list, (bytes, refreshedAt) =>
        checkNationalList(bytes, listOfLists, territory, refreshedAt),
      );
    },
  };
}
