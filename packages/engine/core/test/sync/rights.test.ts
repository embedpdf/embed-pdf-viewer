import { describe, expect, it } from 'vitest';

import { permissionFlagsOf } from '../../src/auth/scope';
import { toPageRef } from '../../src/identity/PageRef';
import { syncOwnerOf } from '../../src/sync/owner';
import { checkSyncRecord, type SyncAuthorContext } from '../../src/sync/rights';
import type { SyncAnnotation, SyncKey, SyncOwner, SyncRecord } from '../../src/sync/types';

const page = toPageRef(3);
const named = (name: string): SyncKey => ({ kind: 'named', page, name });
const data = (fields: Record<string, unknown> = {}) =>
  ({
    subtype: 'square',
    page,
    nm: null,
    reply: null,
    contents: '',
    ...fields,
  }) as unknown as SyncAnnotation;
const record = (key: SyncKey, fields: Record<string, unknown> | null = {}): SyncRecord => ({
  type: 'annotation',
  key,
  rev: { n: 1, session: 's' },
  data: fields ? data(fields) : null,
  resources: {},
});
const selfOnly = ['doc.annotate.modify', 'annotations:update:self', 'annotations:delete:self'];
const context = (
  userId: string,
  scope: string[],
  namePrefix?: string,
  extra: Partial<SyncAuthorContext> = {},
): SyncAuthorContext => ({
  author: {
    identity: { userId, displayName: userId.toUpperCase(), groupId: 'g1' },
    scope,
    ...(namePrefix !== undefined ? { namePrefix } : {}),
  },
  permissionFlags: permissionFlagsOf(null),
  protection: null,
  ...extra,
});
const bens = data({
  userId: 'ben',
  author: 'BEN',
  createdBy: 'ben',
  modifiedBy: 'ben',
  groupId: 'g1',
});
const BENS_OWNER: SyncOwner = { author: 'BEN', userId: 'ben', createdBy: 'ben', groupId: 'g1' };
/** The annotation is there, shown or waiting. */
const there = (annotation: SyncAnnotation) => ({ kind: 'annotation', data: annotation }) as const;
/** Only the owner its deleted key kept is known. */
const gone = (owner: SyncOwner) => ({ kind: 'deleted', owner }) as const;
/** A writer with no user id, who may change anything. */
const kiosk: SyncAuthorContext = {
  author: { identity: { displayName: 'Kiosk' }, scope: ['*'], namePrefix: 'kiosk-' },
  permissionFlags: permissionFlagsOf(null),
  protection: null,
};

describe('checkSyncRecord', () => {
  it('stamps a create as the author’s own, whatever the record says', () => {
    const verdict = checkSyncRecord(
      record(named('ben-1'), { userId: 'forged', author: 'forged' }),
      null,
      context('ben', selfOnly, 'ben-'),
    );
    expect(verdict.status).toBe('allowed');
    const stamped = verdict.status === 'allowed' ? verdict.record.data! : null;
    expect(stamped).toMatchObject({
      userId: 'ben',
      author: 'BEN',
      createdBy: 'ben',
      modifiedBy: 'ben',
      groupId: 'g1',
      importedBy: null,
    });
  });

  it('holds a create under a name outside the author’s prefix, or under a base key, until the annotation is there', () => {
    const ben = context('ben', selfOnly, 'ben-');
    expect(checkSyncRecord(record(named('mal-1')), null, ben).status).toBe('unconfirmed');
    expect(
      checkSyncRecord(
        record({ kind: 'base', ref: { kind: 'objectNumber', page, objectNumber: 9 } }),
        null,
        ben,
      ).status,
    ).toBe('unconfirmed');
    expect(checkSyncRecord(record(named('mal-1')), null, context('ben', selfOnly)).status).toBe(
      'allowed',
    );
  });

  it('keeps whose an annotation is on an update, and says who changed it', () => {
    const verdict = checkSyncRecord(
      record(named('ben-1'), { contents: 'moderated' }),
      there(bens),
      context('admin', ['*'], 'adm-'),
    );
    expect(verdict.status).toBe('allowed');
    const stamped = verdict.status === 'allowed' ? verdict.record.data! : null;
    expect(stamped).toMatchObject({
      userId: 'ben',
      author: 'BEN',
      createdBy: 'ben',
      modifiedBy: 'admin',
      contents: 'moderated',
    });
  });

  it("refuses a :self author's change or delete of someone else's annotation", () => {
    const mallory = context('mallory', selfOnly, 'mal-');
    expect(checkSyncRecord(record(named('ben-1'), {}), there(bens), mallory)).toEqual({
      status: 'refused',
      reason: 'permission-denied',
    });
    expect(checkSyncRecord(record(named('ben-1'), null), there(bens), mallory)).toEqual({
      status: 'refused',
      reason: 'permission-denied',
    });
    expect(
      checkSyncRecord(record(named('ben-1'), null), there(bens), context('ben', selfOnly, 'ben-'))
        .status,
    ).toBe('allowed');
  });

  it('applies a delete of nothing under the author’s prefix, and holds one under another name', () => {
    expect(
      checkSyncRecord(record(named('ben-1'), null), null, context('ben', selfOnly, 'ben-')).status,
    ).toBe('allowed');
    expect(
      checkSyncRecord(record(named('ben-1'), null), null, context('mallory', selfOnly, 'mal-'))
        .status,
    ).toBe('unconfirmed');
  });

  it('refuses a create in a group the author may not set', () => {
    expect(
      checkSyncRecord(
        record(named('ben-1'), { groupId: 'legal' }),
        null,
        context('ben', selfOnly, 'ben-'),
      ),
    ).toEqual({
      status: 'refused',
      reason: 'permission-denied',
    });
  });

  it('refuses everything in a document whose signatures forbid annotating', () => {
    const protection = {
      enforced: 'fill' as const,
      judged: 'fill' as const,
      certification: null,
      fieldLocks: [],
      policyVersion: 1,
    };
    expect(
      checkSyncRecord(
        record(named('ben-1')),
        null,
        context('admin', ['*'], undefined, { protection }),
      ),
    ).toEqual({
      status: 'refused',
      reason: 'protected-document',
    });
  });

  it('checks a record for a deleted key against the owner it kept: an update, never a create, never held', () => {
    const owner = gone(BENS_OWNER);
    const mallory = context('mallory', selfOnly, 'mal-');
    expect(checkSyncRecord(record(named('ben-1'), {}), owner, mallory)).toEqual({
      status: 'refused',
      reason: 'permission-denied',
    });
    expect(checkSyncRecord(record(named('ben-1'), null), owner, mallory)).toEqual({
      status: 'refused',
      reason: 'permission-denied',
    });
    const back = checkSyncRecord(
      record(named('ben-1'), { contents: 'back' }),
      owner,
      context('admin', ['*'], 'adm-'),
    );
    expect(back.status).toBe('allowed');
    expect(back.status === 'allowed' ? back.record.data : null).toMatchObject({
      userId: 'ben',
      author: 'BEN',
      createdBy: 'ben',
      modifiedBy: 'admin',
      groupId: 'g1',
    });
  });

  it("gives an allowed delete the owner of what is there, never the record's own", () => {
    const forged = {
      ...record(named('ben-1'), null),
      owner: { author: 'X', userId: 'x', createdBy: 'x', groupId: null },
    };
    const ben = context('ben', selfOnly, 'ben-');
    const shown = checkSyncRecord(forged, there(bens), ben);
    expect(shown.status === 'allowed' ? shown.record.owner : null).toEqual(syncOwnerOf(bens));
    // A key never seen, under the author's own name: the author's own.
    const unseen = checkSyncRecord(forged, null, ben);
    expect(unseen.status === 'allowed' ? unseen.record.owner : null).toEqual({
      author: 'BEN',
      userId: 'ben',
      createdBy: 'ben',
      groupId: 'g1',
    });
  });

  it('keeps who last changed an annotation that is there when the writer has no user id, as the engine does', () => {
    const verdict = checkSyncRecord(
      record(named('ben-1'), { contents: 'from the kiosk', modifiedBy: 'forged' }),
      there(bens),
      kiosk,
    );
    expect(verdict.status === 'allowed' ? verdict.record.data : null).toMatchObject({
      userId: 'ben',
      author: 'BEN',
      modifiedBy: 'ben',
      contents: 'from the kiosk',
    });
  });

  it('names no one as the last to change an annotation a writer with no user id brings back, as only its owner is known', () => {
    const verdict = checkSyncRecord(
      record(named('ben-1'), { contents: 'back', modifiedBy: 'forged' }),
      gone(BENS_OWNER),
      kiosk,
    );
    expect(verdict.status === 'allowed' ? verdict.record.data : null).toMatchObject({
      userId: 'ben',
      author: 'BEN',
      modifiedBy: null,
      contents: 'back',
    });
  });
});
