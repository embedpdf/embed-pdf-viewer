import type { SyncOwner } from './types';

const OWNER_FIELDS = ['author', 'userId', 'createdBy', 'groupId'] as const;

/** Whose an annotation is: its author, user, creator and group, `null` where it has none. */
export function syncOwnerOf(annotation: {
  readonly author?: string | null;
  readonly userId?: string | null;
  readonly createdBy?: string | null;
  readonly groupId?: string | null;
}): SyncOwner {
  return {
    author: annotation.author ?? null,
    userId: annotation.userId ?? null,
    createdBy: annotation.createdBy ?? null,
    groupId: annotation.groupId ?? null,
  };
}

/** Whether `value` is an owner: those four fields, each a string or `null`, and no other. */
export function isSyncOwner(value: unknown): value is SyncOwner {
  if (typeof value !== 'object' || value === null) return false;
  const owner = value as Record<string, unknown>;
  return (
    Object.keys(owner).length === OWNER_FIELDS.length &&
    OWNER_FIELDS.every(
      (field) => field in owner && (owner[field] === null || typeof owner[field] === 'string'),
    )
  );
}
