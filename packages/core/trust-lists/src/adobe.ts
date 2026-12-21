/**
 * Adobe's lists: the Adobe Approved Trust List and Adobe's copy of the European Union's lists,
 * fetched by name, checked against the certificate Adobe signs them with, and answered as a
 * `TrustPort`. Each file is a PDF, so reading one takes an engine. The engine, the code that
 * reads a file, and the files load on the first check of a signature, not with the page.
 */
import type { TrustPort } from '@embedpdf/core-signature';

import { memoryTrustListCache, type TrustListCache } from './cache';
import { ADOBE_MAX_AGE_SECONDS, DAY_SECONDS } from './freshness';
import { ADOBE_LISTS, type AdobeTrustListName } from './names';
import type { AdobeTrustListEngine } from './adobe/check';
import { adobePort, type AdobeBook } from './adobe/port';
import type { TrustListSnapshot } from './snapshot';

export interface AdobeTrustListsOptions {
  /** Gets a file by its name (`'adobe/approved'`, `'adobe/approved.sha256'`). */
  fetch: (list: string) => Promise<Uint8Array>;
  /** The engine a file is opened with, or a function that makes one for each file it reads. */
  engine: AdobeTrustListEngine;
  /** Which files are read. Default: both. */
  lists?: readonly AdobeTrustListName[];
  /** Where files are kept between checks. Default: in memory, for as long as the page is open. */
  cache?: TrustListCache;
  /** How often a kept file is checked for a newer one, in seconds. Default 86400. */
  refreshSeconds?: number;
  /** How long after Adobe signed it a file counts, in seconds. Default 2592000 (30 days). */
  maxAgeSeconds?: number;
  /** More certificates (DER) that may sign Adobe's files. */
  publishers?: readonly Uint8Array[];
}

/** A `TrustPort` over Adobe's lists. */
export function adobeTrustLists(options: AdobeTrustListsOptions): TrustPort {
  const maxAgeSeconds = options.maxAgeSeconds ?? ADOBE_MAX_AGE_SECONDS;
  let book: Promise<AdobeBook> | null = null;
  const load = () =>
    (book ??= import('./adobe/client').then(({ adobeBook }) =>
      adobeBook({
        fetch: options.fetch,
        cache: options.cache ?? memoryTrustListCache(),
        engine: options.engine,
        publishers: options.publishers ?? [],
        refreshSeconds: options.refreshSeconds ?? DAY_SECONDS,
        maxAgeSeconds,
      }),
    ));
  return adobePort(
    { publisherChecked: true, file: async (list) => (await load()).file(list) },
    { lists: options.lists ?? ADOBE_LISTS, maxAgeSeconds },
  );
}

export interface ReadAdobeTrustListOptions {
  /** Which file it is. */
  list: AdobeTrustListName;
  /** The engine the file is opened with, or a function that makes one. */
  engine: AdobeTrustListEngine;
  /** More certificates (DER) that may sign Adobe's files. */
  publishers?: readonly Uint8Array[];
}

/**
 * Check one of Adobe's files as `adobeTrustLists()` does, and return what it says as a snapshot
 * with one record. A file it refuses is named in `failed`.
 */
export async function readAdobeTrustList(
  bytes: Uint8Array,
  options: ReadAdobeTrustListOptions,
): Promise<TrustListSnapshot> {
  const [{ checkAdobeTrustList }, { adobePublishers }, { failureOf }] = await Promise.all([
    import('./adobe/check'),
    import('./adobe/client'),
    import('./kept-lists'),
  ]);
  try {
    const record = await checkAdobeTrustList(bytes, {
      list: options.list,
      engine: options.engine,
      publishers: adobePublishers(options.publishers ?? []),
      refreshedAt: new Date().toISOString(),
    });
    return { version: 1, lists: [record], failed: [] };
  } catch (error) {
    return { version: 1, lists: [], failed: [failureOf(options.list, error)] };
  }
}

export type { AdobeTrustListEngine } from './adobe/check';
export type { AdobeTrustListName } from './names';
export {
  createTestAdobeTrustList,
  type CreateTestAdobeTrustListOptions,
  type TestAdobeTrustList,
  type TestAdobeTrustListEntry,
} from './adobe/test-list';
