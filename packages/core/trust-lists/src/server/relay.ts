/**
 * What the route serves: the European Union's lists by name, fetched from the addresses a
 * checked list of lists gives, and Adobe's files, when the app gives an engine to check them
 * with. Each is checked as a page checks it, and refreshed on a schedule of the relay's own. The
 * last good list is served when a newer one can't be had, and a list is never replaced by an
 * older one. Of a checked list it keeps the bytes and the few facts it reads, never the whole
 * record.
 */
import type { AdobeTrustListEngine } from '../adobe/check';
import { sha256Of } from '../bytes';
import { authenticateListOfLists, checkNationalList, pinnedPublisherSet } from '../eu/check';
import { isOlderList, messageOf, RETRY_SECONDS } from '../freshness';
import { LIST_OF_LISTS, parseListName, pivotList } from '../names';
import type { TrustListRecord } from '../snapshot';
import { ListRefused } from '../xml/signature';
import {
  ADOBE_ADDRESSES,
  directoryOf,
  LIST_OF_LISTS_ADDRESS,
  pivotFileAddress,
  schemeUrisOf,
  sequenceOf,
  territoryAddress,
} from './addresses';
import { fetchPublic, RelayRefusal, type PublicFetchOptions } from './fetch-public';

/** Where a relay keeps lists between processes. */
export interface TrustListRouteCache {
  get(key: string): Promise<Uint8Array | null> | Uint8Array | null;
  set(key: string, bytes: Uint8Array): Promise<void> | void;
}

/** What the relay checks Adobe's files with. */
export interface TrustListRouteAdobeOptions {
  /** The engine a file is opened with, or a function that makes one for each file it reads. */
  engine: AdobeTrustListEngine;
  /** More certificates (DER) that may sign Adobe's files. */
  publishers?: readonly Uint8Array[];
}

export interface RelayOptions extends PublicFetchOptions {
  publishers: readonly Uint8Array[];
  refreshSeconds: number;
  cache: TrustListRouteCache | null;
  /** Null: Adobe's files aren't served. */
  adobe: TrustListRouteAdobeOptions | null;
}

/**
 * What the relay reads of a list it checked: how new it is, and, for the list of lists, where
 * the others are. Only a list of lists has `pointers`.
 */
export type KeptFacts = Pick<
  TrustListRecord,
  'sequence' | 'issuedAt' | 'pointers' | 'schemeInformationUris'
>;

interface Held {
  bytes: Uint8Array;
  /** Null for a pivot file asked for on its own, which the page checks against the set before it. */
  facts: KeptFacts | null;
  /** When it was fetched (ms). */
  fetchedAt: number;
}

/**
 * The facts the relay keeps of `record`. They are copied, so that no string of them keeps the
 * text the list was read from.
 */
export function keptFactsOf(record: TrustListRecord): KeptFacts {
  return structuredClone({
    sequence: record.sequence,
    issuedAt: record.issuedAt,
    pointers: record.pointers,
    schemeInformationUris: record.schemeInformationUris,
  });
}

export interface Relay {
  /** The bytes for `name`: a list, or a list's SHA-256 as hex text. Rejects with {@link RelayRefusal}. */
  get(name: string): Promise<Uint8Array>;
}

interface FailedFetch {
  error: unknown;
  retryAt: number;
}

// Leave room for the national lists and publisher changes within a retry window.
const MAX_FAILED_FETCHES = 256;

/** Failures expire in insertion order. Clean them up on use without keeping a server timer alive. */
export function pruneFailures(failed: Map<string, FailedFetch>, now: number): void {
  for (const [name, failure] of failed) {
    if (failure.retryAt > now && failed.size <= MAX_FAILED_FETCHES) break;
    failed.delete(name);
  }
}

export function createRelay(options: RelayOptions): Relay {
  const held = new Map<string, Held>();
  const pending = new Map<string, Promise<Held>>();
  const failed = new Map<string, FailedFetch>();
  /**
   * Where the publishers of the list of lists start. Once a list that checked led to a newer
   * set, every later list is checked from there, never again from an older set.
   */
  let publishers = pinnedPublisherSet(options.publishers);

  const list = (name: string): Promise<Held> => {
    const now = Date.now();
    pruneFailures(failed, now);
    const kept = held.get(name);
    if (kept && now - kept.fetchedAt < options.refreshSeconds * 1000) {
      return Promise.resolve(kept);
    }
    const failure = failed.get(name);
    if (!kept && failure) return Promise.reject(failure.error);
    let promise = pending.get(name);
    if (!promise) {
      promise = refresh(name).finally(() => pending.delete(name));
      pending.set(name, promise);
    }
    return promise;
  };

  /**
   * Fetch `name` again; the last good copy stands when that fails or gives an older list, as
   * long as it still checks.
   */
  const refresh = async (name: string): Promise<Held> => {
    const kept = (await stillChecking(name)) ?? (await fromCache(name));
    let address: string | undefined;
    try {
      address = await addressOf(name);
      const fresh = await fetchAndCheck(name, address);
      if (kept?.facts && fresh.facts && isOlderList(fresh.facts, kept.facts)) {
        // A publisher serving an older list than the relay has seen: keep the newer.
        kept.fetchedAt = Date.now();
        return kept;
      }
      held.set(name, fresh);
      failed.delete(name);
      try {
        await options.cache?.set(name, fresh.bytes);
      } catch {
        // The checked copy in memory is current even if storage is unavailable.
      }
      return fresh;
    } catch (error) {
      if (kept) {
        // Asked again on the schedule, not on every request.
        kept.fetchedAt = Date.now();
        held.set(name, kept);
        return kept;
      }
      // An unlisted name or an unavailable directory has no publisher to back off.
      // The list of lists has its own retry window.
      if (address !== undefined) {
        const now = Date.now();
        failed.set(name, { error, retryAt: now + RETRY_SECONDS * 1000 });
        pruneFailures(failed, now);
      }
      throw error;
    }
  };

  /**
   * The copy held of `name`, checked again against what it is checked against now. One that no
   * longer checks is dropped: it is not served, and it keeps no list out for being older.
   */
  const stillChecking = async (name: string): Promise<Held | null> => {
    const kept = held.get(name);
    if (!kept) return null;
    try {
      kept.facts = await check(name, kept.bytes);
      return kept;
    } catch {
      held.delete(name);
      return null;
    }
  };

  /** A copy another process kept, checked again; null when there is none that checks. */
  const fromCache = async (name: string): Promise<Held | null> => {
    if (!options.cache) return null;
    try {
      const bytes = await options.cache.get(name);
      if (!bytes) return null;
      return { bytes, facts: await check(name, bytes), fetchedAt: 0 };
    } catch {
      return null;
    }
  };

  const fetchAndCheck = async (name: string, address: string): Promise<Held> => {
    const bytes = await fetchPublic(address, options);
    try {
      return { bytes, facts: await check(name, bytes), fetchedAt: Date.now() };
    } catch (error) {
      throw new RelayRefusal(
        502,
        'not-a-list',
        `the list fetched for ${name} fails its check: ${messageOf(error)}`,
      );
    }
  };

  /** Check `bytes` as the list `name` asks for, as a page will. Null for a pivot file. */
  const check = async (name: string, bytes: Uint8Array): Promise<KeptFacts | null> => {
    const asked = parseListName(name)!;
    const now = new Date().toISOString();
    if (asked.kind === 'adobe') {
      const [{ checkAdobeTrustList }, { adobePublishers }] = await Promise.all([
        import('../adobe/check'),
        import('../adobe/client'),
      ]);
      return keptFactsOf(
        await checkAdobeTrustList(bytes, {
          list: asked.list,
          engine: options.adobe!.engine,
          publishers: adobePublishers(options.adobe!.publishers ?? []),
          refreshedAt: now,
        }),
      );
    }
    if (asked.kind === 'list-of-lists') {
      const pivots = new Map<string, Uint8Array>();
      const directory = directoryOf(listOfListsAddress());
      const checked = await authenticateListOfLists(bytes, {
        set: publishers,
        refreshedAt: now,
        // The pivot files leading to a newer set, from the list of lists' own directory only.
        fetch: async (pivot) => {
          const sequence = Number(pivot.slice('eu/pivot-'.length));
          const address = pivotFileAddress(schemeUrisOf(bytes), sequence, directory);
          const pivotBytes = await fetchPublic(address, options);
          pivots.set(pivotList(sequence), pivotBytes);
          return pivotBytes;
        },
      });
      publishers = checked.set;
      const record = checked.record;
      // The pivot files the list was checked through passed their own check on the way.
      for (const [pivot, pivotBytes] of pivots) {
        held.set(pivot, { bytes: pivotBytes, facts: null, fetchedAt: Date.now() });
      }
      return keptFactsOf(record);
    }
    const listOfLists = await checkedListOfLists();
    if (asked.kind === 'territory') {
      return keptFactsOf(await checkNationalList(bytes, listOfLists, asked.territory, now));
    }
    // A pivot file asked for on its own: the page checks its signature against the set before
    // it. Here it must be a list of lists with the number its name says.
    if (sequenceOf(bytes) !== asked.sequence) {
      throw new ListRefused('not-understood', `${name} is not pivot file ${asked.sequence}`);
    }
    return null;
  };

  const checkedListOfLists = async (): Promise<KeptFacts> => {
    const { facts } = await list(LIST_OF_LISTS);
    return facts!;
  };

  /**
   * Where the list of lists is: where the last one that checked says it is (ETSI TS 119 615,
   * clause 4.1.4), or where the Commission publishes it.
   */
  const listOfListsAddress = (): string => {
    const own = held
      .get(LIST_OF_LISTS)
      ?.facts?.pointers.find((pointer) => pointer.list === LIST_OF_LISTS);
    return own && URL.canParse(own.address) && new URL(own.address).protocol === 'https:'
      ? own.address
      : LIST_OF_LISTS_ADDRESS;
  };

  const addressOf = async (name: string): Promise<string> => {
    const asked = parseListName(name)!;
    if (asked.kind === 'adobe') return ADOBE_ADDRESSES[asked.list];
    if (asked.kind === 'list-of-lists') return listOfListsAddress();
    const listOfLists = await checkedListOfLists();
    if (asked.kind === 'territory') return territoryAddress(listOfLists, asked.territory);
    return pivotFileAddress(
      listOfLists.schemeInformationUris,
      asked.sequence,
      directoryOf(listOfListsAddress()),
    );
  };

  return {
    get: async (name) => {
      const asked = parseListName(name);
      if (!asked) throw new RelayRefusal(400, 'bad-request', `there is no list named ${name}`);
      if (asked.kind === 'adobe' && !options.adobe) {
        throw new RelayRefusal(
          404,
          'not-listed',
          `this route doesn't serve Adobe's files: give it an engine to check them with`,
        );
      }
      const { bytes } = await list(asked.list);
      return asked.digest ? new TextEncoder().encode(await sha256Of(bytes)) : bytes;
    },
  };
}
