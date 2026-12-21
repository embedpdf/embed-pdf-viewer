/**
 * The European Union's trusted lists: fetched by name, checked against the certificates the
 * Official Journal printed, and answered as a `TrustPort`. The code that reads and checks a list
 * loads on the first check of a signature, not with the page.
 */
import type { TrustPort } from '@embedpdf/core-signature';

import { memoryTrustListCache, type TrustListCache } from './cache';
import { DAY_SECONDS } from './freshness';
import { listPort, type ListBook, type TrustListOptions } from './port';

export interface EuTrustedListsOptions extends TrustListOptions {
  /** Gets a list by its name (`'eu/list-of-lists'`, `'eu/DE'`, `'eu/DE.sha256'`). */
  fetch: (list: string) => Promise<Uint8Array>;
  /** Where lists are kept between checks. Default: in memory, for as long as the page is open. */
  cache?: TrustListCache;
  /** More certificates (DER) allowed to sign the list of lists. */
  publishers?: readonly Uint8Array[];
}

/** A `TrustPort` over the European Union's lists. */
export function euTrustedLists(options: EuTrustedListsOptions): TrustPort {
  let book: Promise<ListBook> | null = null;
  const load = () =>
    (book ??= import('./eu/client').then(({ euBook }) =>
      euBook({
        fetch: options.fetch,
        cache: options.cache ?? memoryTrustListCache(),
        publishers: options.publishers ?? [],
        refreshSeconds: options.refreshSeconds ?? DAY_SECONDS,
      }),
    ));
  return listPort(
    {
      publisherChecked: true,
      listOfLists: async () => (await load()).listOfLists(),
      territory: async (territory, listOfLists) => (await load()).territory(territory, listOfLists),
    },
    options,
  );
}

export { readEuTrustedLists, type ReadEuTrustedListsOptions } from './eu/read';
export {
  createTestTrustList,
  type TestTrustList,
  type TestTrustedService,
  type TestCriteria,
  type TestQualification,
  type TestTrustedServiceRecord,
} from './eu/test-list';
