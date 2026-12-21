/**
 * The European Union's lists as a page or a server fetches them: kept and refreshed as every
 * list is, and checked here, the list of lists against its publishers and each national list
 * against the list of lists.
 */
import type { TrustListCache } from '../cache';
import { keptLists } from '../kept-lists';
import { LIST_OF_LISTS, territoryList } from '../names';
import { signerNamed, type ListBook } from '../port';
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

export function euBook(options: EuBookOptions): ListBook {
  const kept = keptLists(options);
  /**
   * Where the publishers of the list of lists start. Once a list that checked led to a newer
   * set, every later list is checked from there, never again from an older set.
   */
  let publishers = pinnedPublisherSet(options.publishers);
  return {
    publisherChecked: true,
    listOfLists: () =>
      kept.get(LIST_OF_LISTS, async (bytes, refreshedAt) => {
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
      const held = kept.held(list);
      // A list held is used only while the list of lists still names the certificate that
      // signed it. Otherwise it is dropped, and fetched again now.
      if (held && !(await signerNamed(listOfLists, held))) kept.drop(list);
      return kept.get(list, (bytes, refreshedAt) =>
        checkNationalList(bytes, listOfLists, territory, refreshedAt),
      );
    },
  };
}
