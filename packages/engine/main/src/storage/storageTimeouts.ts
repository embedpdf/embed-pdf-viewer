import { EngineError, EngineErrorCode, type SyncStorage } from '@embedpdf/engine-core/runtime';

/** A large restore can take longer than any individual read or write. */
export function storageTimeouts({
  timeoutMs = 30_000,
  restoreTimeoutMs = 120_000,
}: Pick<SyncStorage, 'timeoutMs' | 'restoreTimeoutMs'>) {
  for (const ms of [timeoutMs, restoreTimeoutMs]) {
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2_147_483_647)
      throw new EngineError(EngineErrorCode.InvalidArg, 'sync: invalid storage or restore timeout');
  }
  return { timeoutMs, restoreTimeoutMs };
}
