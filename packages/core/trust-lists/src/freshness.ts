/**
 * When a kept list is asked for again. Refreshing and running out are two clocks: a list is
 * checked for a newer one on a schedule of its own, and one past its next update, or one that
 * failed to load, is asked for again soon, though not on every check.
 */
import type { HeldList } from './port';
import type { TrustListRecord } from './snapshot';

export const DAY_SECONDS = 24 * 3600;

/** How soon a list that failed to load, or is past its next update, is asked for again. */
export const RETRY_SECONDS = 60;

/** Whether a held list is to be asked for again, the last time having been `askedAt` (ms). */
export function isDue(held: HeldList | null, askedAt: number, refreshSeconds: number): boolean {
  const now = Date.now();
  if (!held) return true;
  if (!held.record || isPastNextUpdate(held.record)) return now - askedAt >= RETRY_SECONDS * 1000;
  // A refresh time later than now is nobody's to give, such as a cache entry's that was written
  // to put refreshes off: it counts as no refresh at all.
  const refreshed = Date.parse(held.record.refreshedAt);
  const last = refreshed > now ? askedAt : Math.max(askedAt, refreshed);
  return now - last >= refreshSeconds * 1000;
}

export function isPastNextUpdate(record: TrustListRecord): boolean {
  return record.nextUpdate !== null && Date.now() >= Date.parse(record.nextUpdate);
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
