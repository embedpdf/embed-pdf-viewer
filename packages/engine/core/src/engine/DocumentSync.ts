import type { AnnotationRef } from '../identity/AnnotationRef';
import type { AbortablePromise } from '../promise/AbortablePromise';
import type { SyncAuthor } from '../sync/rights';
import type { SyncApplyResult, SyncChange, SyncKey, SyncSnapshot } from '../sync/types';

/**
 * Called with the records of each local write, once its events are
 * published. The write stands at once: nothing the handler returns changes
 * it.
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

/**
 * Pass `sync: true` when opening a local document. With tracking off,
 * `onChange` throws and the other methods reject with Conflict and reason
 * `sync-disabled`. Tracking cannot be enabled after opening.
 *
 * A document's annotations as records, one per annotation, to keep its
 * copies on other devices the same: every local write is sent as records
 * (`onChange`), records from elsewhere are applied (`apply`), and
 * everything that differs from the file as opened is one snapshot.
 *
 * Records name each annotation by a key that is the same on every copy of
 * one file (`keyOf`, `refOf`), and belong to that file as it was opened:
 * its version, and the saved layer it was opened with (`SyncBase`). `apply`
 * refuses records of another.
 *
 * A signature that completes in the session moves the document to the
 * signed file, and its sync starts over there, as on a copy opened on that
 * file: the keys are the signed file's, `snapshot()` holds nothing, and
 * records of the file before are refused.
 *
 * Page insert, delete, restore, reorder and rotation, flattening and applied
 * redactions pause exchange on commit. Listen for their document events.
 * From then on handlers receive no changes and apply and snapshot reject
 * with Conflict (reason `needs-new-base`), even after undo. Local editing
 * and key lookups continue. Save and reopen to share the edited PDF.
 * Persist any outgoing changes before a structural edit. Waiting records
 * belong only to the old file and are discarded on commit.
 *
 * While tracking is active, each write commits together with its records.
 * If tracking fails, the write fails and the document can retry, even
 * before the first listener or snapshot.
 */
export interface DocumentSync {
  /**
   * Calls `handler` with the records of each local write asked for after
   * this returns; returns a stop function. A write asked for before, still
   * running, is not sent to it: `snapshot()` covers it. Like `snapshot()`,
   * needs `doc.annotate.read` and `doc.download` for the bytes in the records.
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
  /** Everything that differs from the file as opened: one record per key and the bytes they name. Needs `doc.annotate.read` and `doc.download`. */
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
