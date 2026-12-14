import { EngineError, EngineErrorCode, type SyncStorage } from '@embedpdf/engine-core/runtime';

/** Each operation, worker reply and user decision gets its own deadline. */
export function storageTimeouts({
  storageTimeoutMs = 30_000,
  workerTimeoutMs = 120_000,
  retryDecisionTimeoutMs = 300_000,
}: Pick<SyncStorage, 'storageTimeoutMs' | 'workerTimeoutMs' | 'retryDecisionTimeoutMs'>) {
  for (const ms of [storageTimeoutMs, workerTimeoutMs, retryDecisionTimeoutMs]) {
    if (!Number.isSafeInteger(ms) || ms < 1 || ms > 2_147_483_647)
      throw new EngineError(EngineErrorCode.InvalidArg, 'sync: invalid recovery timeout');
  }
  return { storageTimeoutMs, workerTimeoutMs, retryDecisionTimeoutMs };
}
