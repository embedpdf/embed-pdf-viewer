import type { Annotation } from '../annotation/kinds';
import type { AnnotationReplyType } from '../annotation/primitives';
import type { AnnotationResourceRole } from '../annotation/resources';
import type { AnnotationRef } from '../identity/AnnotationRef';
import type { PageRef } from '../identity/PageRef';
import type { BaseVersionInfo } from '../signature/types';
import type { ResourceId } from '../transfer/bundle';

/**
 * The name of an annotation that is the same on every copy of one file.
 * It is fixed when the annotation is made and never changes.
 *
 * - `named`: a name on the annotation's page. For one that came with the
 *   file, its `/NM` in the file as opened. For one a session made, a name
 *   the engine minted: its `/NM` as well when the engine minted that, else
 *   a name only the records hold. Its `/NM` can change or go later, and the
 *   key stays.
 * - `base`: an annotation that came with the file without a name, or with a
 *   name another annotation on its page shared in the file as opened: its
 *   ref in that file.
 *
 * {@link encodeSyncKey} gives each key one string form, which is what rows
 * are indexed by: JSON of one key can order its properties either way.
 */
export type SyncKey =
  | { readonly kind: 'named'; readonly page: PageRef; readonly name: string }
  | { readonly kind: 'base'; readonly ref: AnnotationRef };

/**
 * Where a record stands among the records of its key. A record replaces
 * another only when its `n` is higher, or equal with the greater `session`
 * ({@link compareSyncRevisions}). Where a server stores the changes, `n` is
 * its row's version; elsewhere each device sets it.
 */
export interface SyncRevision {
  /** A positive whole number JavaScript holds exactly; the file's own state is 0. */
  readonly n: number;
  /** The session that wrote, as events name it in `origin.sessionId`. */
  readonly session: string;
}

/** A reply's link, as a record carries it: to its parent's key. */
export interface SyncReply {
  readonly to: SyncKey;
  readonly type: AnnotationReplyType;
}

type SyncAnnotationOf<A> = A extends { readonly subtype: 'popup' }
  ? Omit<A, 'ref' | 'popup' | 'reply' | 'parent' | 'open'> & {
      reply: SyncReply | null;
      /** The annotation the popup shows. */
      parent: SyncKey | null;
      /**
       * Left out for the popup of a note: a note and its popup share one
       * `/Open`, and it travels in the note's record only.
       */
      open?: boolean;
    }
  : Omit<A, 'ref' | 'popup' | 'reply'> & { reply: SyncReply | null };

/**
 * Whose annotation a delete removed: the facts a scope check reads of an
 * annotation, kept after it is gone so a later record for its key is
 * checked against the same person.
 */
export interface SyncOwner {
  readonly author: string | null;
  readonly userId: string | null;
  readonly createdBy: string | null;
  readonly groupId: string | null;
}

/**
 * What a device knows of the annotation a key names, to check a record
 * for it as its author's write: whose it is, the annotation shown or
 * waiting, or the owner its deleted key kept.
 */
export interface SyncExisting {
  readonly owner: SyncOwner;
}

/**
 * An annotation as a record carries it: as a read returns it, without its
 * ref, and every link to another annotation by its key. A note's `popup`,
 * which the engine keeps from the popup's `parent`, is left out, so each
 * link is in the record of the annotation that points. Its `nm` is the
 * `/NM` it has now: its key's name, another name, or `null`.
 */
export type SyncAnnotation = SyncAnnotationOf<Annotation>;

/**
 * One annotation's whole state. What travels and what an app stores are
 * the same thing: one row per key, applied twice or late to no harm.
 */
export interface SyncRecord {
  readonly type: 'annotation';
  readonly key: SyncKey;
  readonly rev: SyncRevision;
  /** `null`: deleted. A deleted key keeps its revision, so an older record can't bring it back. */
  readonly data: SyncAnnotation | null;
  /**
   * On a delete only: whose annotation it was. Applied as an author it is
   * never read: the device knows whose annotation it deleted.
   */
  readonly owner?: SyncOwner;
  /** The bytes beside the data, by role: a stamp's drawing, an attached file. */
  readonly resources: Readonly<Partial<Record<AnnotationResourceRole, ResourceId>>>;
}

export const SYNC_CHANGE_FORMAT = 'embedpdf/sync';
export const SYNC_CHANGE_VERSION = 1;

/**
 * The file a document's records belong to, as the document was opened: its
 * saved bytes, as `doc.version()` names them, and the saved layer it was
 * opened with, if any. Page refs, `base` keys and revisions are relative to
 * both: a copy opened without that layer, or with another one, is another
 * file, and `apply` refuses its records.
 */
export interface SyncBase extends BaseVersionInfo {
  /**
   * SHA-256 of the saved layer the document was opened with, in lowercase
   * hex. Left out when it was opened with none.
   */
  readonly layerSha256?: string;
}

/** The records one local change wrote, and the bytes they name. */
export interface SyncChange {
  readonly format: typeof SYNC_CHANGE_FORMAT;
  readonly version: typeof SYNC_CHANGE_VERSION;
  /** The file the records belong to: page refs, `base` keys and revisions are relative to it. */
  readonly base: SyncBase;
  readonly opId: string;
  readonly records: readonly SyncRecord[];
  /** Bytes by SHA-256, each once, however many records name it. */
  readonly resources: Readonly<Record<ResourceId, Uint8Array>>;
}

/** Records an app loads from its rows, or everything that differs from the file. */
export interface SyncSnapshot {
  /** The file the records belong to. */
  readonly base: SyncBase;
  readonly records: readonly SyncRecord[];
  readonly resources: Readonly<Record<ResourceId, Uint8Array>>;
}

/** A retry sends the same id and the same change, even after later edits. */
export interface SyncSubmission {
  readonly submissionId: string;
  readonly change: SyncChange;
}

export const SYNC_ANSWER_FORMAT = 'embedpdf/sync-answer';
export const SYNC_ANSWER_VERSION = 1;

/** The server must decide every submitted key exactly once. */
export type SyncAnswerRows = Pick<SyncAnswer, 'records' | 'none'>;

/** A server's answer to one submission on this exact file and saved layer. */
export interface SyncAnswer {
  readonly format: typeof SYNC_ANSWER_FORMAT;
  readonly version: typeof SYNC_ANSWER_VERSION;
  readonly base: SyncBase;
  readonly submissionId: string;
  readonly records: readonly SyncRecord[];
  /** Keys of that change the server has no row for. */
  readonly none: readonly SyncKey[];
  /** Bytes named by the submission itself can be omitted from this answer. */
  readonly resources: Readonly<Record<ResourceId, Uint8Array>>;
}

/** Why an incoming record was left out. */
export type SyncDropReason =
  /** Its `n` is not a positive whole number JavaScript holds exactly, or it names no session. */
  | 'invalid-revision'
  /**
   * Its key can't be: a `base` key the file as opened doesn't hold, or data
   * on another page than its key's.
   */
  | 'invalid-key'
  /** It links to itself, or to an annotation on another page: replies and popups are on their parent's page. */
  | 'invalid-link'
  /** An owner on a record that is no delete, or one that isn't an owner. */
  | 'invalid-owner'
  /** A widget or a kind the engine doesn't model: widgets travel with their form field. */
  | 'unsupported-kind'
  /** Applied as an author, whose scope doesn't allow it. */
  | 'permission-denied'
  /** Applied as an author, and a signature in the document forbids changing annotations. */
  | 'protected-document'
  /** A checked input needs more room to wait than the limits allow. */
  | 'waiting-full';

export interface SyncDrop {
  readonly record: SyncRecord;
  readonly reason: SyncDropReason;
  /**
   * The `author.identity.userId` from the original `apply()`, or `null` for trusted input.
   * A later call can report the refusal once the annotation arrives.
   */
  readonly authorId: string | null;
}

/**
 * What one apply did with its records: those it wrote, those that wait,
 * those an equal or later record already replaced, and those it left out.
 * A record an earlier call left waiting for its author's check is listed
 * with the call that checked it.
 */
export interface SyncApplyResult {
  readonly applied: readonly SyncRecord[];
  readonly waiting: readonly SyncRecord[];
  /**
   * Records for an annotation with a local write the server hasn't answered
   * yet: not shown, and weighed when the answer comes.
   */
  readonly keptAside: readonly SyncRecord[];
  readonly superseded: readonly SyncRecord[];
  readonly dropped: readonly SyncDrop[];
}
