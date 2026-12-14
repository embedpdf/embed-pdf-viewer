import { encodeSyncKey, isSyncKey } from './key';
import type { SyncAnswerRows, SyncKey, SyncRecord } from './types';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';

/** Keys must be distinct across both lists. At settlement the submitted keys are known too. */
export function answerRowsOf(
  answer: SyncAnswerRows,
  expected?: readonly SyncKey[],
): Map<string, SyncRecord | null> {
  const rows = new Map<string, SyncRecord | null>();
  const add = (key: SyncKey, row: SyncRecord | null) => {
    if (!isSyncKey(key))
      throw new EngineError(EngineErrorCode.InvalidArg, 'sync answer: invalid key');
    const text = encodeSyncKey(key);
    if (rows.has(text)) {
      throw new EngineError(EngineErrorCode.InvalidArg, `sync answer: repeated key ${text}`);
    }
    rows.set(text, row);
  };
  for (const row of answer.records) add(row.key, row);
  for (const key of answer.none) add(key, null);
  if (
    expected &&
    (expected.length !== rows.size || expected.some((key) => !rows.has(encodeSyncKey(key))))
  ) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      'sync answer: keys differ from the submission',
    );
  }
  return rows;
}
