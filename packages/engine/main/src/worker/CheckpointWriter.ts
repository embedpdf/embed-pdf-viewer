import {
  EngineError,
  EngineErrorCode,
  generateUuid,
  SYNC_CHECKPOINT_VERSION,
  type SyncCheckpointChanges,
  type SyncStorageBatch,
  type SyncStorageSession,
} from '@embedpdf/engine-core/runtime';

/** One atomic update of an already claimed document, base and writer. */
export type CheckpointBatch = Extract<
  SyncStorageBatch,
  { readonly changes: SyncCheckpointChanges }
>;
export type StorageDecision = Awaited<ReturnType<SyncStorageSession['commit']>>;

type Failure = 'stale' | 'aborted' | 'unknown' | 'worker';

function recoveryRequired(outcome: Failure): EngineError {
  return new EngineError(
    EngineErrorCode.Conflict,
    'sync: recovery required before using this document again',
    { details: { reason: 'recovery-required', outcome } },
  );
}

/**
 * One claim for one open. A failed publication stops that handle. Retrying
 * stores the same detached update without ever repeating the PDF operation.
 * Reopen to rebuild the view and its listeners from the winning generation.
 */
export class CheckpointWriter {
  private outstanding?: CheckpointBatch;
  private stopped?: EngineError;
  private saving = false;
  private inside = false;

  constructor(
    private readonly store: SyncStorageSession,
    private readonly owner: string,
    private generation: string,
    /** Bound each wait separately, first the worker reply and then the store decision. */
    readonly timeoutMs: number,
  ) {
    if (
      !owner ||
      !generation ||
      !Number.isSafeInteger(timeoutMs) ||
      timeoutMs < 1 ||
      timeoutMs > 2147483647
    )
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        'sync: invalid checkpoint claim or timeout',
      );
  }

  get canRetry(): boolean {
    return !!this.outstanding && !!this.stopped && !this.saving;
  }

  get failure(): EngineError | undefined {
    return this.stopped;
  }

  /** A direct call from the adapter would wait on itself. Async cycles time out. */
  get callingStore(): boolean {
    return this.inside;
  }

  stop(): EngineError {
    return (this.stopped ??= recoveryRequired('worker'));
  }

  async write(changes: SyncCheckpointChanges): Promise<void> {
    if (this.stopped) throw this.stopped;
    if (this.outstanding) throw this.stop();
    this.outstanding = {
      version: SYNC_CHECKPOINT_VERSION,
      owner: this.owner,
      expected: this.generation,
      generation: generateUuid(),
      changes,
    };
    await this.persist(this.outstanding);
  }

  async retry(): Promise<void> {
    if (!this.outstanding || !this.stopped || this.saving)
      throw new EngineError(EngineErrorCode.Conflict, 'sync: no checkpoint available for retry');
    await this.persist(this.outstanding);
  }

  private async persist(batch: CheckpointBatch): Promise<void> {
    this.saving = true;
    const controller = new AbortController();
    let timer: ReturnType<typeof setTimeout> | undefined;
    let decision: StorageDecision | 'unknown' = 'unknown';
    try {
      const timeout = new Promise<'unknown'>((resolve) => {
        timer = setTimeout(() => {
          resolve('unknown');
          controller.abort();
        }, this.timeoutMs);
      });
      // An adapter may transfer the bytes, mutate its input, or answer after a timeout.
      this.inside = true;
      const committed = this.store.commit(structuredClone(batch), controller.signal);
      this.inside = false;
      decision = await Promise.race([committed, timeout]);
    } catch {
      // A throw or a lost reply says nothing about which generation is durable.
    } finally {
      clearTimeout(timer);
      this.inside = false;
      this.saving = false;
    }
    if (decision === 'stored') {
      this.generation = batch.generation;
      this.outstanding = undefined;
      return;
    }
    if (decision === 'stale') this.outstanding = undefined;
    // A definite abort of a retry cannot disprove a previous commit.
    const outcome =
      decision === 'stale'
        ? 'stale'
        : decision === 'aborted' && this.stopped?.details?.outcome !== 'unknown'
          ? 'aborted'
          : 'unknown';
    this.stopped = recoveryRequired(outcome);
    throw this.stopped;
  }
}
