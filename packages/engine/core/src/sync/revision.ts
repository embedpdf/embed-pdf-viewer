import type { SyncRevision } from './types';

/** The revision of the file's own state: every annotation as the file was opened with it. */
export const FILE_REVISION: SyncRevision = Object.freeze({ n: 0, session: '' });

/**
 * The order of two revisions: the higher `n` is later, and with equal `n`
 * the greater `session`, compared by UTF-16 code units, as every engine
 * compares it. Negative when `left` is earlier, positive when it is later.
 */
export function compareSyncRevisions(left: SyncRevision, right: SyncRevision): number {
  if (left.n !== right.n) return left.n < right.n ? -1 : 1;
  if (left.session === right.session) return 0;
  return left.session < right.session ? -1 : 1;
}

/** Whether `left` is later than `right`; anything is later than nothing. */
export function isLaterRevision(left: SyncRevision, right: SyncRevision | null): boolean {
  return right === null || compareSyncRevisions(left, right) > 0;
}

/** Of two revisions, the later; `null` only when both are. */
export function laterRevision(
  left: SyncRevision | null,
  right: SyncRevision | null,
): SyncRevision | null {
  if (left === null) return right;
  return isLaterRevision(left, right) ? left : right;
}

/**
 * Whether a record may carry `rev`: a positive whole number JavaScript holds
 * exactly, and a session. Anything else is dropped, so no record can carry
 * a number past which nothing is later.
 */
export function isValidSyncRevision(rev: unknown): rev is SyncRevision {
  if (typeof rev !== 'object' || rev === null) return false;
  const { n, session } = rev as Record<string, unknown>;
  return (
    typeof n === 'number' &&
    Number.isSafeInteger(n) &&
    n > 0 &&
    typeof session === 'string' &&
    session.length > 0
  );
}

/**
 * The revision a local write stamps: one more than the highest `n` this
 * device has seen for the key, its own unanswered writes included, so two
 * quick edits send 5, then 6. Where a server decides the order it sets its
 * own `n` and this one only says what the writer had seen.
 *
 * Past `Number.MAX_SAFE_INTEGER` there is no higher number; the write then
 * keeps that `n`, and the session compare decides between equal ones.
 */
export function nextSyncRevision(highestSeen: number, session: string): SyncRevision {
  return { n: Math.min(highestSeen + 1, Number.MAX_SAFE_INTEGER), session };
}
