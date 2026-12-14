import {
  AbortablePromise,
  AbortError,
  EngineError,
  EngineErrorCode,
  generateUuid,
  SYNC_CHECKPOINT_VERSION,
  type SyncStorage,
  type SyncStorageSession,
  type SyncRecovery,
  type SyncBase,
  type SyncCheckpoint,
  type SyncCheckpointChanges,
} from '@embedpdf/engine-core/runtime';
import { CheckpointWriter } from './CheckpointWriter';
import { storageTimeouts } from '../storage/storageTimeouts';

function unavailable(reason: string) {
  return new EngineError(EngineErrorCode.Conflict, 'sync: ' + reason, { details: { reason } });
}

type FailureListener = Parameters<SyncRecovery['onFailure']>[0];

/** An open holds a reservation during validation. Only a verified checkpoint may claim the slot. */
export class StorageBinding {
  private session?: SyncStorageSession;
  private writer?: CheckpointWriter;
  private stopped?: EngineError;
  private releaseError?: EngineError;
  private retrying?: Promise<void>;
  private readonly listeners = new Set<FailureListener>();
  private resume?: (attempt: Promise<void> | null) => void;
  private closing = false;
  private phase: SyncRecovery['state'] = 'opening';
  private inside = false;
  private copying = false;
  readonly timeouts: ReturnType<typeof storageTimeouts>;

  constructor(
    private readonly storage: SyncStorage,
    private readonly userId: string,
  ) {
    this.timeouts = storageTimeouts(storage);
    if (typeof storage.acquire !== 'function')
      throw new EngineError(EngineErrorCode.InvalidArg, 'sync: invalid storage');
  }

  get state() {
    return this.phase;
  }

  private get canRetry() {
    return (
      !this.closing && !this.copying && !!(this.resume || this.stopped) && !!this.writer?.canRetry
    );
  }

  get canDownloadCopy() {
    if (this.closing || this.copying || this.phase !== 'reopen' || !this.stopped || !this.writer)
      return false;
    // Once stopped, only a successful late retry clears the storage failure.
    // The local fields may still need saving even after that retry.
    const outcome = this.writer.outcome;
    return outcome === 'aborted' || outcome === 'unknown' || outcome === undefined;
  }

  /** Exclude retries until the worker finishes, even when the caller cancels its wait. */
  beginCopy(): () => void {
    this.copying = true;
    return () => {
      this.copying = false;
    };
  }

  /** One public recovery object per document, shared by every view. */
  recoveryFor(copy: {
    allowed(): boolean;
    download(): AbortablePromise<Uint8Array>;
  }): SyncRecovery {
    const binding = this;
    return Object.freeze({
      get state() {
        return binding.phase;
      },
      get canRetry() {
        return binding.canRetry;
      },
      get canDownloadCopy() {
        return binding.canDownloadCopy && copy.allowed();
      },
      downloadCopy: copy.download,
      onFailure: (handler: FailureListener) => {
        if (!this.closing) this.listeners.add(handler);
        return () => {
          this.listeners.delete(handler);
        };
      },
      retry: () => AbortablePromise.run(() => this.retry()),
    });
  }

  get callingStore() {
    return this.inside || !!this.writer?.callingStore;
  }
  get failure() {
    // Once the original call rejected, a late retry may have lost the claim.
    // Even a successful retry cannot republish the original response.
    return this.stopped && (this.writer?.failure ?? this.stopped);
  }

  stop(): EngineError {
    this.phase = 'reopen';
    return (this.stopped ??= this.writer?.stop() ?? unavailable('recovery-required'));
  }

  async write(changes: SyncCheckpointChanges) {
    const writer = this.writer;
    if (!writer || this.phase !== 'active') throw this.stop();
    try {
      await writer.write(changes);
    } catch (error) {
      if (!writer.canRetry) throw error;
      this.phase = 'retrying';
      try {
        await writer.retry();
      } catch (failure) {
        const outcome = writer.outcome;
        if (
          this.closing ||
          !this.listeners.size ||
          (outcome !== 'aborted' && outcome !== 'unknown')
        )
          throw failure;
        await this.waitForRetry(outcome, failure);
      }
      this.phase = 'active';
    }
  }

  /** The queue keeps the original response and publishes it only if this wait succeeds. */
  private waitForRetry(outcome: 'aborted' | 'unknown', failure: unknown): Promise<void> {
    this.phase = 'failed';
    return new Promise<void>((resolve, reject) => {
      const timer = setTimeout(() => this.resume?.(null), this.timeouts.retryDecisionTimeoutMs);
      this.resume = (attempt) => {
        clearTimeout(timer);
        this.resume = undefined;
        if (attempt) resolve(attempt);
        else reject(failure);
      };
      for (const listener of this.listeners) {
        void Promise.resolve()
          .then(() => {
            if (this.resume && this.listeners.has(listener)) return listener(outcome);
          })
          .catch((error) => {
            queueMicrotask(() => {
              throw error;
            });
          });
      }
    });
  }

  private async retry(): Promise<void> {
    if (!this.canRetry || !this.writer || this.retrying) throw unavailable('no-storage-retry');
    const resume = this.resume;
    this.phase = 'retrying';
    this.retrying = this.writer.retry();
    resume?.(this.retrying);
    try {
      await this.retrying;
      this.phase = resume ? 'active' : 'reopen';
    } catch (error) {
      this.phase = 'reopen';
      throw error;
    } finally {
      this.retrying = undefined;
    }
  }

  /** Closing cancels a user decision, never an in-flight storage attempt. */
  beginClose() {
    this.closing = true;
    this.listeners.clear();
    this.resume?.(null);
  }

  async open(
    base: SyncBase,
    cancelled: AbortSignal,
    restore: (checkpoint: SyncCheckpoint | null) => Promise<boolean>,
  ) {
    const scope = { userId: this.userId, base: { ...base } };
    const session = await this.wait(cancelled, async (signal) => {
      const result = await this.storage.acquire(scope, signal);
      if (signal.aborted) {
        result?.release();
        throw new AbortError();
      }
      return result;
    });
    if (!session) throw unavailable('storage-busy');
    this.session = session;
    const checkpoint = await this.wait(cancelled, (signal) => session.load(signal));
    if (checkpoint === null && this.storage.requireExisting)
      throw unavailable('missing-checkpoint');
    if (checkpoint === undefined) throw unavailable('storage-unavailable');
    const expected = checkpoint === null ? null : checkpoint.generation;
    const pending = await restore(checkpoint);
    const owner = generateUuid(),
      generation = generateUuid();
    const decision = await this.wait(cancelled, (signal) =>
      session.commit(
        {
          version: SYNC_CHECKPOINT_VERSION,
          owner,
          expected,
          generation,
          changes: null,
        },
        signal,
      ),
    );
    if (decision !== 'stored')
      throw unavailable(decision === 'stale' ? 'stale-checkpoint' : 'storage-unavailable');
    this.writer = new CheckpointWriter(session, owner, generation, this.timeouts.storageTimeoutMs);
    this.phase = 'active';
    return pending;
  }

  /** Give a late reservation back, even if its provider ignored cancellation. */
  private async wait<T>(
    cancelled: AbortSignal,
    action: (signal: AbortSignal) => Promise<T>,
  ): Promise<T> {
    if (cancelled.aborted) throw new AbortError(cancelled.reason);
    const controller = new AbortController();
    const abort = () => controller.abort();
    const deadline = setTimeout(abort, this.timeouts.storageTimeoutMs);
    cancelled.addEventListener('abort', abort, { once: true });
    try {
      const timeout = new Promise<never>((_, reject) => {
        controller.signal.addEventListener(
          'abort',
          () =>
            reject(
              cancelled.aborted ? new AbortError(cancelled.reason) : unavailable('storage-timeout'),
            ),
          { once: true },
        );
      });
      this.inside = true;
      const result = action(controller.signal);
      this.inside = false;
      return await Promise.race([result, timeout]);
    } catch (error) {
      if (error instanceof EngineError || error instanceof AbortError) throw error;
      throw unavailable('storage-unavailable');
    } finally {
      this.inside = false;
      clearTimeout(deadline);
      cancelled.removeEventListener('abort', abort);
    }
  }

  /** Keep a failed unlock inaccessible until its handle closes. */
  abandon() {
    this.stopped = new EngineError(EngineErrorCode.DocNotOpen, 'sync: restore failed');
    this.release('closed');
  }

  release(phase: 'closed' | 'reopen') {
    this.beginClose();
    this.phase = phase;
    const session = this.session;
    this.session = undefined;
    this.writer = undefined;
    try {
      session?.release();
    } catch {
      // A broken adapter must not strand the queue or hide a committed change of base.
      this.releaseError = unavailable('storage-release-failed');
    }
  }

  async close() {
    if (this.retrying) await this.retrying.catch(() => {});
    const error = this.writer?.failure;
    this.release('closed');
    if (error || this.releaseError) throw error ?? this.releaseError;
  }
}
