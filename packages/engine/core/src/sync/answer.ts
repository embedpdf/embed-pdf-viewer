/**
 * Where a server decides the order, its answer to a local change is taken
 * as the truth for that change's keys. While a write has no answer the
 * device keeps showing it, and keeps aside what arrives for its annotation;
 * once every write to the annotation is answered, it shows the later of
 * the answer and what was kept aside. A refusal is an answer like any
 * other: the server's own row, or no row.
 */
import { decodeSyncKey, encodeSyncKey } from './key';
import { problemOf, SyncPlanner, type SyncPlan } from './plan';
import { FILE_REVISION, isLaterRevision } from './revision';
import type { SyncDocumentView, SyncState } from './state';
import type { SyncAnswer, SyncKey, SyncRecord } from './types';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import { DEFAULT_BUNDLE_LIMITS, type BundleLimits } from '../transfer/bundleLimits';

export interface SyncAnswerInput {
  readonly state: SyncState;
  /** The change answered: its `opId` and the keys of its records. */
  readonly opId: string;
  readonly keys: readonly SyncKey[];
  readonly answer: SyncAnswer;
  readonly document: SyncDocumentView;
  readonly limits?: BundleLimits;
}

/**
 * Of what a server answered for a key and what was kept aside for it, the
 * one to show: the later by revision. `row` is the server's record; for a
 * key it has no row for, the file's own state, or `null` for an annotation
 * the file doesn't hold.
 */
export function answeredRecordOf(
  row: SyncRecord | null,
  keptAside: SyncRecord | null,
): SyncRecord | null {
  if (!row) return keptAside;
  if (!keptAside) return row;
  return isLaterRevision(keptAside.rev, row.rev) ? keptAside : row;
}

/**
 * Plan taking a server's answer to the local change `opId`. For each key
 * of the change the write is answered; a key with a later unanswered write
 * keeps showing it, and keeps the answer aside. Every other key shows
 * {@link answeredRecordOf}: where the server has no row, an annotation the
 * change made is removed, and one that came with the file goes back to
 * how the file has it.
 *
 * `InvalidArg` before anything changes when the answer leaves a key of
 * the change out, or holds a record that isn't valid. Rows for other keys
 * are ignored, and so is a key whose write was answered already.
 */
export function planSyncAnswer(input: SyncAnswerInput): SyncPlan {
  const { answer, document } = input;
  const rows = new Map<string, SyncRecord>();
  for (const record of answer.records) {
    const problem = problemOf(record, document);
    if (problem) {
      throw new EngineError(EngineErrorCode.InvalidArg, `sync answer: a record is ${problem}`, {
        details: { reason: problem },
      });
    }
    rows.set(encodeSyncKey(record.key), record);
  }
  const none = new Set(answer.none.map(encodeSyncKey));
  const keys = [...new Set(input.keys.map(encodeSyncKey))];
  const missing = keys.filter((key) => !rows.has(key) && !none.has(key));
  if (missing.length > 0) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      `sync answer: no row and no "none" for ${missing.join(', ')}`,
      { details: { keys: missing } },
    );
  }

  const planner = new SyncPlanner(input.state, document, input.limits ?? DEFAULT_BUNDLE_LIMITS);
  for (const key of keys) {
    const unanswered = planner.unanswered.get(key) ?? [];
    // Answered already: an answer that arrives twice changes nothing.
    if (!unanswered.some((write) => write.opId === input.opId)) continue;
    const writes = unanswered.filter((write) => write.opId !== input.opId);
    if (writes.length > 0) planner.unanswered.set(key, writes);
    else planner.unanswered.delete(key);

    const row = rows.get(key) ?? fileRecordOf(key, document);
    const shown = answeredRecordOf(row, planner.keptAside.get(key) ?? null);
    if (writes.length > 0) {
      if (shown) planner.keptAside.set(key, shown);
      else planner.keptAside.delete(key);
      continue;
    }
    planner.keptAside.delete(key);
    if (shown) {
      planner.accept(key, shown, shown.rev.n === FILE_REVISION.n);
    } else {
      planner.keys.delete(key);
      planner.unwait(key);
      if (planner.overlay.isShown(key)) planner.remove(key);
    }
  }
  return planner.finish();
}

/** The file's own state of `key`, as a record; `null` when the file holds no annotation under it. */
function fileRecordOf(key: string, document: SyncDocumentView): SyncRecord | null {
  const file = document.fileOf(key);
  if (!file) return null;
  return { type: 'annotation', key: decodeSyncKey(key)!, rev: FILE_REVISION, ...file };
}
