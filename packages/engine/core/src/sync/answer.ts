/**
 * Where a server decides the order, its answer to a local change is taken
 * as the truth for that change's keys. While a write has no answer the
 * device keeps showing it, and keeps aside what arrives for its annotation;
 * once every write to the annotation is answered, it shows the later of
 * the answer and what was kept aside. A refusal is an answer like any
 * other: the server's own row, or no row.
 */
import { answerRowsOf } from './answerKeys';
import { decodeSyncKey, encodeSyncKey } from './key';
import { newestConfirmed, ServerOrder } from './ordering';
import { SyncPlanner, type SyncPlan } from './plan';
import { problemOf } from './recordChecks';
import { FILE_REVISION } from './revision';
import type { SyncDocumentView, SyncState } from './state';
import type { SyncAnswerRows, SyncKey, SyncRecord } from './types';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import { DEFAULT_BUNDLE_LIMITS, type BundleLimits } from '../transfer/bundleLimits';

export interface SyncAnswerInput {
  readonly state: SyncState;
  /** The id and keys of the stored submission. */
  readonly submissionId: string;
  readonly keys: readonly SyncKey[];
  readonly answer: SyncAnswerRows;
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
  return newestConfirmed(row, keptAside);
}

/**
 * Plan taking a server's answer to the submission `submissionId`. For each key
 * of the change the write is answered; a key with a later unanswered write
 * keeps showing it, and keeps the answer aside. Every other key shows
 * {@link answeredRecordOf}: where the server has no row, an annotation the
 * change made is removed, and one that came with the file goes back to
 * how the file has it.
 *
 * Reject an invalid row or a mismatch with the submission before anything
 * changes. A key whose write was already answered stays as it is.
 */
export function planSyncAnswer(input: SyncAnswerInput): SyncPlan {
  const { answer, document } = input;
  const rows = answerRowsOf(answer, input.keys);
  for (const record of answer.records) {
    const problem = problemOf(record, document);
    if (problem) {
      throw new EngineError(EngineErrorCode.InvalidArg, `sync answer: a record is ${problem}`, {
        details: { reason: problem },
      });
    }
  }

  if (!input.state.server) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      'A document using client ordering cannot receive a server answer',
    );
  }
  const order = new ServerOrder(input.state.server);
  const planner = new SyncPlanner(
    input.state,
    document,
    input.limits ?? DEFAULT_BUNDLE_LIMITS,
    order,
  );
  // Apply decisions in submission order even if the server reordered the rows.
  for (const submitted of input.keys) {
    const key = encodeSyncKey(submitted);
    const confirmed = order.answer(key, input.submissionId, rows.get(key)!);
    if (confirmed === undefined) continue;
    // A missing server row needs the original only once all writes have
    // answers and no confirmed row has taken its place.
    const shown = confirmed ?? (document.cameWithFile(key) ? fileRecordOf(key, document) : null);
    if (shown) {
      planner.accept(key, shown);
    } else {
      planner.accepted.set(key, null);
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
