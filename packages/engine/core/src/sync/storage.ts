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
  /** Deadline per storage call, retry decision and normal worker mutation. Defaults to 30 seconds. */
  readonly timeoutMs?: number;
  /** Deadline in milliseconds for the worker to restore a loaded checkpoint. Defaults to 120 seconds. */
  readonly restoreTimeoutMs?: number;
}

/** Shared by every view of one storage-backed document. */
export interface SyncRecovery {
  /** A failed write awaits user action. Once the operation rejects, the handle needs a reopen. */
  readonly state: 'opening' | 'active' | 'retrying' | 'failed' | 'reopen' | 'closed';
  /** True when the exact update can be stored again, even after the original call rejected. */
  readonly canRetry: boolean;
  /**
   * Subscribe before editing to keep a write pending after one automatic storage retry.
   * In failed, call retry() within timeoutMs to continue the same operation. Without a
   * listener, on expiry or on close the operation rejects. Returns an unsubscribe function.
   */
  onFailure(handler: (outcome: 'aborted' | 'unknown') => void | PromiseLike<void>): () => void;
  /**
   * Retry storage without replaying the edit. Success in failed resumes the document.
   * In reopen it only saves the batch, since the original call already rejected.
   */
  retry(): AbortablePromise<void>;
}
