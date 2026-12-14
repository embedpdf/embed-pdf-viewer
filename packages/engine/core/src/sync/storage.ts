import type { AbortablePromise } from '../promise/AbortablePromise';
import type {
  SyncCheckpoint,
  SyncCheckpointChanges,
  SyncCheckpointScope,
  SYNC_CHECKPOINT_VERSION,
} from './checkpoint';

/** One atomic publication. Only a claim can create a slot or replace its owner. */
export type SyncStorageBatch = {
  readonly version: typeof SYNC_CHECKPOINT_VERSION;
  readonly owner: string;
  readonly generation: string;
} & (
  | { readonly expected: string | null; readonly changes: null }
  | { readonly expected: string; readonly changes: SyncCheckpointChanges }
);

/** An exclusive reservation for one writer on one exact PDF and layer. */
export interface SyncStorageSession {
  /** Return one consistent generation, or null only for an absent slot. Leave it untouched. */
  load(signal: AbortSignal): Promise<SyncCheckpoint | null>;
  /**
   * Compare version and expected generation atomically. A null changes field claims the
   * validated slot. For edits check the owner too. A retry of an installed generation
   * returns stored. Aborted means this attempt definitely installed nothing. Fence late
   * calls after release. Preserve insertion order and apply resource changes atomically.
   */
  commit(batch: SyncStorageBatch, signal: AbortSignal): Promise<'stored' | 'stale' | 'aborted'>;
  /** Release the exclusive reservation synchronously, including on failed or cancelled opens. */
  release(): void;
}

/** Bind to a workspace and document. The engine supplies the opening version and authenticated user. */
export interface SyncStorage {
  /** Return null if another editor holds the slot. Never take it away from a live writer. */
  acquire(scope: SyncCheckpointScope, signal: AbortSignal): Promise<SyncStorageSession | null>;
  /** Refuse an absent slot if the application knows a generation should exist. */
  readonly requireExisting?: boolean;
  /** Deadline in milliseconds per storage call, including each retry. Defaults to 30 seconds. */
  readonly storageTimeoutMs?: number;
  /** Deadline in milliseconds for each worker write, unlock check, restore or recovery copy. Defaults to 120 seconds. */
  readonly workerTimeoutMs?: number;
  /** Time in milliseconds to start a retry after onFailure. Defaults to 5 minutes. */
  readonly retryDecisionTimeoutMs?: number;
}

/** Shared by every view of one storage-backed document. */
export interface SyncRecovery {
  /** A failed write awaits user action. Once the operation rejects, the handle needs a reopen. */
  readonly state: 'opening' | 'active' | 'retrying' | 'failed' | 'reopen' | 'closed';
  /** True when the exact update can be stored again, even after the original call rejected. */
  readonly canRetry: boolean;
  /** True when this handle can export a separate PDF after a storage failure. */
  readonly canDownloadCopy: boolean;
  /**
   * Download the local PDF, including unsaved fields and possibly unconfirmed edits.
   * Requires doc.download and a known worker commit. Keep the original sync base.
   * This neither retries storage nor publishes the rejected operation.
   */
  downloadCopy(): AbortablePromise<Uint8Array>;
  /**
   * Subscribe before editing to keep a write pending after one automatic storage retry.
   * In failed, call retry() within retryDecisionTimeoutMs to continue the same operation. Without a
   * listener, on expiry or on close the operation rejects. Returns an unsubscribe function.
   */
  onFailure(handler: (outcome: 'aborted' | 'unknown') => void | PromiseLike<void>): () => void;
  /**
   * Retry storage without replaying the edit. Success in failed resumes the document.
   * In reopen it only saves the batch, since the original call already rejected.
   */
  retry(): AbortablePromise<void>;
}
