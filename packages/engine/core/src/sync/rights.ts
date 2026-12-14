/**
 * Whether a record may be applied as the write of the person who made it:
 * checked with the normal scope rules, as if their session had made it,
 * so a backend can run the same check on its own rows without the PDF.
 */
import type { SyncAnnotation, SyncExisting, SyncOwner, SyncRecord } from './types';
import { authorizeAnnotationCreate, authorizeAnnotationUpdate } from '../auth/scope/authority';
import { validateScopeArray } from '../auth/scope/parser';
import { checkCollab, collabTargetOf } from '../auth/scope/resolver';
import type { PdfPermissionFlags, Identity, AnnotationActor } from '../auth/scope/types';
import { EngineError } from '../errors/EngineError';
import { EngineErrorCode } from '../errors/EngineErrorCode';
import { protectedCapabilities } from '../signature/protection';
import type { DocumentProtection } from '../signature/types';

/** Sending pending work reads and exports it. Receiving answers can replace annotations. */
export const SYNC_OUTGOING_CAPABILITIES = ['doc.annotate.read', 'doc.download'] as const;
export const SYNC_INCOMING_CAPABILITIES = ['doc.annotate.modify', 'doc.annotate.import'] as const;

/** The person a change is applied as. */
export interface SyncAuthor {
  /**
   * Needs a `userId`: who last changed an annotation is the author of the
   * record, the same in whatever order records arrive. An app with guests
   * gives each guest an id.
   */
  readonly identity: Identity;
  readonly scope: readonly string[];
  /**
   * For an app with no order it trusts: the start of every name this
   * author's sessions mint. A record may then create an annotation only
   * under a name that starts with it; any other record can only change an
   * annotation that is there, and waits while it isn't. One author's prefix
   * must not be the start of another's.
   */
  readonly namePrefix?: string;
}

/** An author, and what the document they write in allows. */
export interface SyncAuthorContext {
  readonly author: SyncAuthor;
  readonly permissionFlags: PdfPermissionFlags;
  /** What the signatures in the document forbid; `null` when nothing is enforced. */
  readonly protection: DocumentProtection | null;
}

export type SyncRightsVerdict =
  /**
   * It may be applied, as `record`: stamped as the author's own write
   * would be, and a delete with whose annotation it deleted.
   */
  | { readonly status: 'allowed'; readonly record: SyncRecord }
  | { readonly status: 'refused'; readonly reason: 'permission-denied' | 'protected-document' }
  /** It would create an annotation under a name its author may not create: it waits for one to be there. */
  | { readonly status: 'unconfirmed' };

export function assertAnnotationNamePrefix(prefix: string | undefined): void {
  if (prefix !== undefined && (typeof prefix !== 'string' || !prefix || prefix.includes('\0'))) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      'an annotation name prefix must be nonempty text without a null character',
    );
  }
}

/** Refuse an incomplete author or invalid grants before checking any record. */
export function assertSyncAuthor(context: SyncAuthorContext): void {
  const author = context.author;
  if (typeof author?.identity?.userId !== 'string' || !author.identity.userId.trim()) {
    throw new EngineError(
      EngineErrorCode.InvalidArg,
      'a sync author needs a user id: who last changed an annotation is the author of the record',
    );
  }
  if (!Array.isArray(author.scope) || author.scope.some((entry) => typeof entry !== 'string')) {
    throw new EngineError(EngineErrorCode.InvalidArg, 'a sync author needs a scope array');
  }
  validateScopeArray(author.scope);
  assertAnnotationNamePrefix(author.namePrefix);
}

/**
 * Check `record` as its author's write, against `existing`: whose the
 * annotation its key names is, as the device knows it, shown, waiting or
 * deleted; `null` when the device knows of none, for a key it has never
 * seen or one deleted without an owner. The record's own `owner` is never
 * read. `InvalidArg` when the author has no user id.
 *
 * - With an owner, a record is a change to that person's annotation: one
 *   with data is checked and stamped as an update, so a deleted annotation
 *   comes back as theirs; a delete is checked as a delete of theirs.
 * - With none, a record with data creates the annotation: with a name
 *   prefix only under a name that starts with it, and under any other
 *   name it waits. A delete of an annotation that isn't there removes
 *   nothing but can suppress a later delivery of the create. Under the
 *   author's own prefix, or with no prefix, it needs permission to delete
 *   their own annotation. Under another prefix it waits.
 * - A delete is checked for the annotation it names only: what goes with
 *   it was decided where the delete was made.
 */
export function checkSyncRecord(
  record: SyncRecord,
  existing: SyncExisting | null,
  context: SyncAuthorContext,
): SyncRightsVerdict {
  assertSyncAuthor(context);
  if (protectedCapabilities(context.protection).has('doc.annotate.modify')) {
    return { status: 'refused', reason: 'protected-document' };
  }
  const { author } = context;
  const owner = existing?.owner ?? null;
  if (!owner && !mayCreate(record, author)) return { status: 'unconfirmed' };
  const grants = { scope: author.scope, permissionFlags: context.permissionFlags };
  const authority = { identity: author.identity, grants };
  const { owner: _owner, ...rest } = record;
  const data = record.data;
  try {
    if (data === null) {
      // Even before a create arrives, a delete would prevent it from showing.
      const target = owner ?? ownerAs(author);
      if (
        !checkCollab(
          'delete',
          collabTargetOf(target),
          author.scope,
          author.identity,
          context.permissionFlags,
        )
      ) {
        return { status: 'refused', reason: 'permission-denied' };
      }
      return { status: 'allowed', record: { ...rest, owner: target } };
    }
    if (!owner) {
      const actor = authorizeAnnotationCreate(authority, data.subtype, data.groupId ?? undefined);
      return { status: 'allowed', record: stamped(rest, data, actor, author.identity, null) };
    }
    const actor = authorizeAnnotationUpdate(authority, owner, data.groupId);
    return { status: 'allowed', record: stamped(rest, data, actor, author.identity, owner) };
  } catch (error) {
    if (error instanceof EngineError) return { status: 'refused', reason: 'permission-denied' };
    throw error;
  }
}

/** Whether `record` may make its annotation: with no prefix any name, else one under it. */
function mayCreate(record: SyncRecord, author: SyncAuthor): boolean {
  if (author.namePrefix === undefined) return true;
  return record.key.kind === 'named' && record.key.name.startsWith(author.namePrefix);
}

/** The owner of an annotation `author` would make: theirs, in their group. */
function ownerAs(author: SyncAuthor): SyncOwner {
  const { identity } = author;
  return {
    author: identity.displayName ?? null,
    userId: identity.userId ?? null,
    createdBy: identity.userId ?? null,
    groupId: identity.groupId ?? null,
  };
}

/**
 * `record` with the attribution its author's own write would give it:
 * a create is theirs, in the group the record names; an update keeps
 * `owner`, whose the annotation is, and says the author changed it. Dates
 * come from the record.
 */
function stamped(
  record: SyncRecord,
  data: SyncAnnotation,
  actor: AnnotationActor | undefined,
  identity: Identity,
  owner: SyncOwner | null,
): SyncRecord {
  const userId = identity.userId ?? null;
  const attribution = owner
    ? {
        author: owner.author,
        userId: owner.userId,
        createdBy: owner.createdBy,
        modifiedBy: userId,
        groupId: actor?.groupId ?? owner.groupId,
      }
    : {
        author: identity.displayName ?? null,
        userId,
        createdBy: userId,
        modifiedBy: userId,
        groupId: actor?.groupId ?? null,
      };
  return { ...record, data: { ...data, ...attribution, importedBy: null } as SyncAnnotation };
}
