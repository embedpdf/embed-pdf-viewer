import type { AnnotationRef } from '../identity/AnnotationRef';
import type { AbortablePromise } from '../promise/AbortablePromise';
import type { SyncRecovery } from '../sync/storage';
import type { SyncAuthor } from '../sync/rights';
import type {
  SyncAnswer,
  SyncApplyResult,
  SyncChange,
  SyncKey,
  SyncSnapshot,
  SyncSubmission,
} from '../sync/types';

/**
 * Called with the records of each local write, once its events are
 * published and before the write's own promise resolves. The write stands
 * at once: nothing the handler returns changes it, and nothing waits for it.
 */
export type SyncChangeHandler = (change: SyncChange) => void | Promise<void>;

/** Who made the records an apply writes, as the events it fires say. */
export interface SyncApplyOrigin {
  /** The session that wrote them; left out, each record's `rev.session`. */
  readonly sessionId?: string;
  /** When they were written, as an ISO 8601 string; left out, now. */
  readonly at?: string;
  /** The server's row id for them, where a server keeps one. */
  readonly serverSequence?: number | null;
}

export interface SyncApplyOptions {
  /**
   * Check every record as this author. Supply the identity, grants and optional
   * name prefix from the app's authenticated session for the writer. Never take
   * them from the incoming records. A user id is required. Omit for a trusted
   * restore, including snapshots with more than one author. An explicitly
   * undefined author is refused, so a failed lookup cannot grant trust.
   *
   * For a new key, the checked author becomes the owner. Use
   * `annotations.import(bundle, { attribution: 'stamp' })` for a user's own
   * copies. Distribute a restore that preserves the bundle's owners through
   * a trusted source and omit `author` when applying it.
   */
  readonly author?: SyncAuthor;
  /** What the events of the apply say of who made it. */
  readonly origin?: SyncApplyOrigin;
}

/** Called after a local submission commits, or when subscribing with work already pending. */
export type SyncPendingHandler = () => void | Promise<void>;

/** Shared lookups and export for a single version of the PDF and its saved layer. */
interface SyncView {
  /** One record per changed key and the bytes they name. In server order only confirmed rows appear, even while a pending edit is visible. Needs `doc.annotate.read` and `doc.download`. */
  snapshot(): AbortablePromise<SyncSnapshot>;
  /**
   * The key of the annotation `ref` names, or named while it was in the
   * document; `null` for none, or a widget. Needs `doc.annotate.read`.
   */
  keyOf(ref: AnnotationRef): AbortablePromise<SyncKey | null>;
  /**
   * The annotation the document shows under `key`; `null` when it shows
   * none. Needs `doc.annotate.read`.
   */
  refOf(key: SyncKey): AbortablePromise<AnnotationRef | null>;
}

/** No records are tracked. Calls reject with Conflict and reason `sync-disabled`. */
export interface DisabledDocumentSync extends SyncView {
  readonly order: null;
  apply(
    change: SyncChange | SyncSnapshot,
    options?: SyncApplyOptions,
  ): AbortablePromise<SyncApplyResult>;
}

/** Each device orders edits locally. Use this for save and restore, peers and relays. */
export interface ClientDocumentSync extends SyncView {
  readonly order: 'client';
  /**
   * Calls `handler` with the records of each local write asked for while it
   * listens: after this returns, and before the stop function it returns is
   * called. A write asked for before, still running, is not sent to it:
   * `snapshot()` covers it. A write still running when it stops is sent to
   * it, so a call can come after the stop, and `close()` resolves after the
   * last call. The stop function ends this call's listening alone: called
   * again it does nothing, also when the same function listens again by
   * then. Like `snapshot()`, needs `doc.annotate.read` and `doc.download`
   * for the bytes in the records.
   */
  onChange(handler: SyncChangeHandler): () => void;
  /**
   * Applies records written elsewhere. By default a trusted import keeps its
   * attribution. With `author`, the worker checks ownership and scope, stamps
   * accepted writes and reports refused records in `dropped`. The result
   * identifies the submitted records. A snapshot holds the accepted values.
   * Only a later revision replaces a record. The writes are published as
   * another session's (`origin.kind: 'remote'`) and keep no undo.
   *
   * Both paths require `doc.annotate.modify` and `doc.annotate.import` on
   * the receiving handle. Restrict a reviewer's local writes with
   * `annotations:create:self`, `annotations:update:self` and
   * `annotations:delete:self`. Each filter narrows only its own action.
   *
   * A different file or saved layer rejects the entire call with `Conflict`
   * and `details.reason === 'other-version'`. Both paths validate waiting
   * replies before retaining them, even if the parent has yet to arrive.
   */
  apply(
    change: SyncChange | SyncSnapshot,
    options?: SyncApplyOptions,
  ): AbortablePromise<SyncApplyResult>;
}

/** A server decides which edits are confirmed and assigns their revisions. */
export interface ServerDocumentSync extends SyncView {
  readonly order: 'server';
  /** Storage status and retry for this open, or null for in-memory exchange. */
  readonly recovery: SyncRecovery | null;
  /** Apply self-contained, authoritative rows. A broadcast cannot settle a submission. */
  apply(
    change: SyncChange | SyncSnapshot,
    options?: { readonly origin?: SyncApplyOrigin; readonly author?: never },
  ): AbortablePromise<SyncApplyResult>;
  /**
   * Subscribe to work and return an unsubscribe function. Each call is a hint to
   * read pending(). A listener's return value never settles an edit. Requires
   * `doc.annotate.read` and `doc.download`.
   */
  onPending(handler: SyncPendingHandler): () => void;
  /**
   * Detached copies in commit order, including edits made before subscribing.
   * Without syncStorage, save these before closing to resume delivery. Requires
   * `doc.annotate.read` and `doc.download`.
   */
  pending(): AbortablePromise<readonly SyncSubmission[]>;
  /**
   * Settle every key of one submission together. An unknown or already settled
   * id on this base returns `ignored`. Requires `doc.annotate.modify` and
   * `doc.annotate.import`.
   */
  answer(answer: SyncAnswer): AbortablePromise<'settled' | 'ignored'>;
}

/**
 * A literal sync option selects the matching methods. When the choice is dynamic, narrow by `order`.
 * With tracking disabled, `order` is null and calls fail with `sync-disabled`.
 * Calling a method for the other order from JavaScript fails with Conflict and
 * reason `wrong-sync-order`. Subscriptions throw and asynchronous methods reject.
 * All handles of the document share the choice. While tracking is active each
 * write commits together with its records, even before a listener subscribes.
 *
 * Page changes, flattening and applied redactions pause exchange on commit
 * until save and reopen. A completed signature starts tracking on the signed
 * file unless storage is active, in which case reopen it with the new base. Pending server submissions block both operations with Conflict and
 * reason `pending-submissions`. Server order rejects mixed page and annotation
 * changes even when the queue is empty.
 */
export type DocumentSync = DisabledDocumentSync | ClientDocumentSync | ServerDocumentSync;
