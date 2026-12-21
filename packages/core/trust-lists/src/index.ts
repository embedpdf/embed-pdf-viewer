/**
 * Trusted lists for EmbedPDF's signature checks. The root entry answers a signature check from
 * lists already read: a snapshot, or one loaded by name. `@embedpdf/core-trust-lists/eu` reads
 * the European Union's lists from the source, and `@embedpdf/core-trust-lists/server` is the
 * route a page fetches them through.
 */
export { trustList, type TrustListLoader } from './trust-list';
export type { TrustListOptions } from './port';
export {
  indexedDbTrustListCache,
  memoryTrustListCache,
  type TrustListCache,
  type TrustListCopy,
} from './cache';
export type {
  LocalizedText,
  TrustListFailure,
  TrustListPointer,
  TrustListRecord,
  TrustListSnapshot,
  TrustedIdentityRecord,
  TrustServiceCriteria,
  TrustServiceQualification,
  TrustServiceRecord,
  TrustServiceStatusRecord,
} from './snapshot';
