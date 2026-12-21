/**
 * Fetching the European Union's lists on a server, straight from their publishers, for
 * `readEuTrustedLists()`. It goes where the route goes, with the same limits, but keeps
 * nothing: each list is fetched when asked for, and what the publisher sent is returned for
 * the caller to check.
 */
import type { HostLookup } from '@embedpdf/core-signature/server';
import { runtimeLookup } from '@embedpdf/core-signature/server';

import { checkListOfLists } from '../eu/check';
import { LIST_OF_LISTS, parseListName } from '../names';
import type { TrustListRecord } from '../snapshot';
import { DEFAULT_LIMITS } from '../xml/parse';
import {
  LIST_OF_LISTS_ADDRESS,
  pivotFileAddress,
  schemeUrisOf,
  territoryAddress,
} from './addresses';
import { fetchPublic, type PublicFetchOptions } from './fetch-public';

export interface PublisherFetchOptions {
  /** The `fetch` the publishers are called with. Default: the global one. */
  fetch?: typeof globalThis.fetch;
  /** Resolves a host name, as for `trustListRoute()`. Default: the runtime's resolver. */
  lookup?: HostLookup | null;
  /** The largest list it reads, in bytes. Default 32 MiB. */
  maxBytes?: number;
  /** How long a publisher may take, in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** More certificates (DER) allowed to sign the list of lists. */
  publishers?: readonly Uint8Array[];
}

/**
 * Gets a list by its name from its publisher. A country's list is fetched from the address the
 * list of lists gives, checked; a pivot file from the address the list of lists names, in the
 * Commission's directory.
 */
export function publisherFetch(
  options: PublisherFetchOptions = {},
): (list: string) => Promise<Uint8Array> {
  let lookup: Promise<HostLookup | null> | null = null;
  const fetchOptions: PublicFetchOptions = {
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    lookup: () =>
      (lookup ??= options.lookup === undefined ? runtimeLookup() : Promise.resolve(options.lookup)),
    maxBytes: options.maxBytes ?? DEFAULT_LIMITS.maxBytes,
    timeoutMs: options.timeoutMs ?? 30_000,
  };
  /** The last list of lists fetched, and that list checked, for the addresses it gives. */
  let listOfListsBytes: Promise<Uint8Array> | null = null;
  let listOfLists: Promise<TrustListRecord> | null = null;

  const fetchListOfLists = () => {
    listOfListsBytes = fetchPublic(LIST_OF_LISTS_ADDRESS, fetchOptions);
    listOfLists = null;
    return listOfListsBytes;
  };

  const get = async (list: string): Promise<Uint8Array> => {
    const asked = parseListName(list);
    if (!asked || asked.digest) throw new Error(`there is no list named ${list}`);
    if (asked.kind === 'list-of-lists') return fetchListOfLists();
    const bytes = await (listOfListsBytes ?? fetchListOfLists());
    if (asked.kind === 'pivot') {
      return fetchPublic(pivotFileAddress(schemeUrisOf(bytes), asked.sequence), fetchOptions);
    }
    listOfLists ??= checkListOfLists(bytes, {
      publishers: options.publishers ?? [],
      fetch: get,
      refreshedAt: new Date().toISOString(),
    });
    return fetchPublic(territoryAddress(await listOfLists, asked.territory), fetchOptions);
  };
  return get;
}
