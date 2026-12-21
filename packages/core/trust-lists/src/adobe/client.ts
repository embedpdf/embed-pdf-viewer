/**
 * Adobe's files as a page or a server fetches them: kept and refreshed as every list is, and
 * each one checked here against the certificates allowed to sign Adobe's files.
 */
import type { TrustListCache } from '../cache';
import { fromBase64 } from '../bytes';
import { keptLists } from '../kept-lists';
import { checkAdobeTrustList, type AdobeTrustListEngine } from './check';
import type { AdobeBook } from './port';
import { PINNED_PUBLISHERS } from './publishers';

export interface AdobeBookOptions {
  fetch: (list: string) => Promise<Uint8Array>;
  cache: TrustListCache;
  engine: AdobeTrustListEngine;
  /** More certificates (DER) allowed to sign Adobe's files than the one this package carries. */
  publishers: readonly Uint8Array[];
  refreshSeconds: number;
  maxAgeSeconds: number;
}

export function adobeBook(options: AdobeBookOptions): AdobeBook {
  const kept = keptLists(options);
  const publishers = adobePublishers(options.publishers);
  return {
    publisherChecked: true,
    file: (list) =>
      kept.get(list, (bytes, refreshedAt) =>
        checkAdobeTrustList(bytes, { list, engine: options.engine, publishers, refreshedAt }),
      ),
  };
}

/** The certificates allowed to sign Adobe's files: the one this package carries, and `more`. */
export function adobePublishers(more: readonly Uint8Array[]): Uint8Array[] {
  return [...PINNED_PUBLISHERS.map((base64) => fromBase64(base64)), ...more];
}
