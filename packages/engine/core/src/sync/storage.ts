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
  /** Deadline for each storage operation and worker mutation in milliseconds. Defaults to 30 seconds. */
  readonly timeoutMs?: number;
}

/** Shared by every view of one storage-backed document. */
export interface SyncRecovery {
  /** Recovery starts after unlock. A changed base or a storage failure requires reopening. */
  readonly state: 'opening' | 'active' | 'failed' | 'reopen' | 'closed';
  /** True while an exact update is available for another storage attempt. */
  readonly canRetry: boolean;
  /** Retry persistence only. After success close and reopen to resume from the stored generation. */
  retry(): AbortablePromise<void>;
}
