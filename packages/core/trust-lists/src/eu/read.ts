/**
 * Reading the European Union's lists at once, on a server, into a snapshot: plain data a page
 * can be given instead of checking the lists itself.
 */
import { messageOf } from '../freshness';
import { LIST_OF_LISTS, territoryOf } from '../names';
import type { TrustListFailure, TrustListRecord, TrustListSnapshot } from '../snapshot';
import { ListRefused } from '../xml/signature';
import { checkListOfLists, checkNationalList } from './check';

export interface ReadEuTrustedListsOptions {
  /** Gets a list by its name, as for `euTrustedLists()`. */
  fetch: (list: string) => Promise<Uint8Array>;
  /** `'all'`, or the countries to read. Default `'all'`. */
  countries?: 'all' | readonly string[];
  /** More certificates (DER) allowed to sign the list of lists. */
  publishers?: readonly Uint8Array[];
}

/**
 * Fetch and check the list of lists and the national lists, one at a time, and return what they
 * say. A list that can't be read is left out of `lists` and named in `failed`.
 */
export async function readEuTrustedLists(
  options: ReadEuTrustedListsOptions,
): Promise<TrustListSnapshot> {
  const lists: TrustListRecord[] = [];
  const failed: TrustListFailure[] = [];
  const read = async (
    list: string,
    check: (bytes: Uint8Array, now: string) => Promise<TrustListRecord>,
  ) => {
    let bytes: Uint8Array;
    try {
      bytes = await options.fetch(list);
    } catch (error) {
      failed.push({ list, reason: 'not-loaded', detail: messageOf(error) });
      return null;
    }
    try {
      const record = await check(bytes, new Date().toISOString());
      lists.push(record);
      return record;
    } catch (error) {
      failed.push(
        error instanceof ListRefused
          ? { list, reason: error.reason, detail: error.message }
          : { list, reason: 'other', detail: messageOf(error) },
      );
      return null;
    }
  };

  const listOfLists = await read(LIST_OF_LISTS, (bytes, refreshedAt) =>
    checkListOfLists(bytes, {
      publishers: options.publishers ?? [],
      fetch: options.fetch,
      refreshedAt,
    }),
  );
  if (listOfLists) {
    const wanted =
      options.countries === undefined || options.countries === 'all'
        ? null
        : new Set(options.countries.map((country) => territoryOf(country)));
    const seen = new Set<string>();
    for (const pointer of listOfLists.pointers) {
      if (pointer.list === LIST_OF_LISTS || seen.has(pointer.list)) continue;
      seen.add(pointer.list);
      if (wanted && !wanted.has(pointer.territory)) continue;
      await read(pointer.list, (bytes, refreshedAt) =>
        checkNationalList(bytes, listOfLists, pointer.territory, refreshedAt),
      );
    }
  }
  return { version: 1, lists, failed };
}
