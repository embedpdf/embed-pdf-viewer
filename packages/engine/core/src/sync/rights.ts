/**
 * Whether a record may be applied as the write of the person who made it:
 * checked with the normal scope rules, as if their session had made it,
 * so a backend can run the same check on its own rows without the PDF.
 */
import { syncOwnerOf } from './owner';
import type { SyncAnnotation, SyncExisting, SyncOwner, SyncRecord } from './types';
import { authorizeAnnotationCreate, authorizeAnnotationUpdate } from '../auth/scope/authority';
import { checkCollab, collabTargetOf } from '../auth/scope/resolver';
import type { PdfPermissionFlags, Identity, AnnotationActor } from '../auth/scope/types';
import { EngineError } from '../errors/EngineError';
import { protectedCapabilities } from '../signature/protection';
import type { DocumentProtection } from '../signature/types';

/** The person a change is applied as. */
export interface SyncAuthor {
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

/**
 * Check `record` as its author's write, against `existing`: the annotation
 * its key names as the device knows it, shown or waiting, or the owner a
 * deleted key kept; `null` when the device knows of none, for a key it has
 * never seen or one deleted without an owner. The record's own `owner` is
 * never read.
 *
 * - With an owner, a record is a change to that person's annotation: one
 *   with data is checked and stamped as an update, so a deleted annotation
 *   comes back as theirs; a delete is checked as a delete of theirs.
 * - With none, a record with data creates the annotation: with a name
 *   prefix only under a name that starts with it, and under any other
 *   name it waits. A delete of an annotation that isn't there removes
 *   nothing: under the author's own prefix, or with no prefix, it is
 *   applied, as the author's own; under another name it waits.
 * - A delete is checked for the annotation it names only: what goes with
 *   it was decided where the delete was made.
 */
export function checkSyncRecord(
  record: SyncRecord,
  existing: SyncExisting | null,
  context: SyncAuthorContext,
): SyncRightsVerdict {
  if (protectedCapabilities(context.protection).has('doc.annotate.modify')) {
    return { status: 'refused', reason: 'protected-document' };
  }
  const { author } = context;
  const owner = existing && ownerOf(existing);
  if (!owner && !mayCreate(record, author)) return { status: 'unconfirmed' };
  const grants = { scope: author.scope, permissionFlags: context.permissionFlags };
  const authority = { identity: author.identity, grants };
  const { owner: _owner, ...rest } = record;
  const data = record.data;
  try {
    if (data === null) {
      if (
        owner &&
        !checkCollab(
          'delete',
          collabTargetOf(owner),
          author.scope,
          author.identity,
          context.permissionFlags,
        )
      ) {
        return { status: 'refused', reason: 'permission-denied' };
      }
      return { status: 'allowed', record: { ...rest, owner: owner ?? ownerAs(author) } };
    }
    if (!owner) {
      const actor = authorizeAnnotationCreate(authority, data.subtype, data.groupId ?? undefined);
      return { status: 'allowed', record: stamped(rest, data, actor, author.identity, null) };
    }
    const actor = authorizeAnnotationUpdate(authority, owner, data.groupId);
    return { status: 'allowed', record: stamped(rest, data, actor, author.identity, existing) };
  } catch (error) {
    if (error instanceof EngineError) return { status: 'refused', reason: 'permission-denied' };
    throw error;
  }
}

/** Whose annotation `existing` is. */
function ownerOf(existing: SyncExisting): SyncOwner {
  return existing.kind === 'annotation' ? syncOwnerOf(existing.data) : existing.owner;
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
 * whose the annotation is, and says who changed it. A writer with no user
 * id leaves who last changed it as the annotation there has it, or none
 * when only its owner is known. Dates come from the record.
 */
function stamped(
  record: SyncRecord,
  data: SyncAnnotation,
  actor: AnnotationActor | undefined,
  identity: Identity,
  existing: SyncExisting | null,
): SyncRecord {
  const userId = identity.userId ?? null;
  const earlier = existing?.kind === 'annotation' ? (existing.data.modifiedBy ?? null) : null;
  const owner = existing && ownerOf(existing);
  const attribution = owner
    ? {
        author: owner.author,
        userId: owner.userId,
        createdBy: owner.createdBy,
        modifiedBy: userId ?? earlier,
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
