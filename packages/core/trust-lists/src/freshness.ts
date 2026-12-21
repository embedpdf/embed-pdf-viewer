/**
 * When a kept list is asked for again. Refreshing and running out are two clocks: a list is
 * checked for a newer one on a schedule of its own, and one that has run out, or one that failed
 * to load, is asked for again soon, though not on every check.
 */
import type { HeldList } from './port';
import type { TrustListRecord } from './snapshot';

export const DAY_SECONDS = 24 * 3600;

/** How long after Adobe signed it one of Adobe's files counts, by default: 30 days. */
export const ADOBE_MAX_AGE_SECONDS = 30 * DAY_SECONDS;

/** How soon a list that failed to load, or has run out, is asked for again. */
export const RETRY_SECONDS = 60;

/**
 * Whether a held list is to be asked for again, the last time having been `askedAt` (ms).
 * `maxAgeSeconds` is how long one of Adobe's files counts.
 */
export function isDue(
  held: HeldList | null,
  askedAt: number,
  refreshSeconds: number,
  maxAgeSeconds = ADOBE_MAX_AGE_SECONDS,
): boolean {
  const now = Date.now();
  if (!held) return true;
  if (!held.record || hasRunOut(held.record, maxAgeSeconds)) {
    return now - askedAt >= RETRY_SECONDS * 1000;
  }
  // A refresh time later than now is nobody's to give, such as a cache entry's that was written
  // to put refreshes off: it counts as no refresh at all.
  const refreshed = Date.parse(held.record.refreshedAt);
  const last = refreshed > now ? askedAt : Math.max(askedAt, refreshed);
  return now - last >= refreshSeconds * 1000;
}

/**
 * When `record` runs out (ISO 8601), or null when it doesn't: one of the EU's lists at its next
 * update, one of Adobe's files, which gives none, `maxAgeSeconds` after Adobe signed it.
 */
export function runsOutAt(record: TrustListRecord, maxAgeSeconds: number): string | null {
  if (record.source.kind === 'adobe-approved' || record.source.kind === 'adobe-eu') {
    return new Date(Date.parse(record.issuedAt) + maxAgeSeconds * 1000).toISOString();
  }
  return record.nextUpdate;
}

export function hasRunOut(record: TrustListRecord, maxAgeSeconds: number): boolean {
  const end = runsOutAt(record, maxAgeSeconds);
  return end !== null && Date.now() >= Date.parse(end);
}

/** Whether `left` is an older list than `right`: a lower number, or issued earlier. */
export function isOlderList(
  left: Pick<TrustListRecord, 'sequence' | 'issuedAt'>,
  right: Pick<TrustListRecord, 'sequence' | 'issuedAt'>,
): boolean {
  if (left.sequence !== null && right.sequence !== null && left.sequence !== right.sequence) {
    return left.sequence < right.sequence;
  }
  return Date.parse(left.issuedAt) < Date.parse(right.issuedAt);
}

export function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
