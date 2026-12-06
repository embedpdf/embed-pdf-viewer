/**
 * Whether a record may be applied as the write of the person who made it:
 * checked with the normal scope rules, as if their session had made it,
 * so a backend can run the same check on its own rows without the PDF.
 */
import type { SyncAnnotation, SyncRecord } from './types';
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
  /** It may be applied, as `record`: stamped as the author's own write would be. */
  | { readonly status: 'allowed'; readonly record: SyncRecord }
  | { readonly status: 'refused'; readonly reason: 'permission-denied' | 'protected-document' }
  /** It would create an annotation under a name its author may not create: it waits for one to be there. */
  | { readonly status: 'unconfirmed' };

/**
 * Check `record` as its author's write, against `existing`: the annotation
 * its key names, shown or waiting, or `null` when there is none.
 *
 * - With no annotation there, a record with data creates one: with a name
 *   prefix only under a name that starts with it.
 * - With one there, a record changes it as an update, or deletes it. A
 *   delete is checked for the annotation it names only: what goes with it
 *   was decided where the delete was made.
 * - A delete of an annotation that isn't there removes nothing: under the
 *   author's own prefix, or with no prefix, it is applied; under another
 *   name it waits.
 */
export function checkSyncRecord(
  record: SyncRecord,
  existing: SyncAnnotation | null,
  context: SyncAuthorContext,
): SyncRightsVerdict {
  if (protectedCapabilities(context.protection).has('doc.annotate.modify')) {
    return { status: 'refused', reason: 'protected-document' };
  }
  const { author } = context;
  if (!existing && !mayCreate(record, author)) return { status: 'unconfirmed' };
  const grants = { scope: author.scope, permissionFlags: context.permissionFlags };
  const authority = { identity: author.identity, grants };
  const data = record.data;
  try {
    if (data === null) {
      const allowed =
        !existing ||
        checkCollab(
          'delete',
          collabTargetOf(existing),
          author.scope,
          author.identity,
          context.permissionFlags,
        );
      return allowed
        ? { status: 'allowed', record }
        : { status: 'refused', reason: 'permission-denied' };
    }
    if (!existing) {
      const actor = authorizeAnnotationCreate(authority, data.subtype, data.groupId ?? undefined);
      return { status: 'allowed', record: stamped(record, data, actor, author.identity, null) };
    }
    const actor = authorizeAnnotationUpdate(authority, existing, data.groupId);
    return { status: 'allowed', record: stamped(record, data, actor, author.identity, existing) };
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

/**
 * `record` with the attribution its author's own write would give it:
 * a create is theirs, in the group the record names; an update keeps
 * whose the annotation is, and says who changed it. Dates come from the
 * record.
 */
function stamped(
  record: SyncRecord,
  data: SyncAnnotation,
  actor: AnnotationActor | undefined,
  identity: Identity,
  existing: SyncAnnotation | null,
): SyncRecord {
  const userId = identity.userId ?? null;
  const attribution = existing
    ? {
        author: existing.author,
        userId: existing.userId,
        createdBy: existing.createdBy,
        modifiedBy: userId ?? existing.modifiedBy,
        groupId: actor?.groupId ?? existing.groupId ?? null,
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
