import { describe, expect, it } from 'vitest';

import { decodeSyncKey, encodeSyncKey } from '../../src/sync/key';
import type { SyncRecord } from '../../src/sync/types';
import { PAGE_A, SimDevice, SimFile } from '../helpers/syncDevices';

const NOTE = 'named:3:file-note';
const NOTE_POPUP = 'base:3:obj:11';
const REPLY = 'named:3:file-reply';
const device = () => new SimDevice('me', new SimFile(), false);
const popupOf = (key: string, name: string, n = 1): SyncRecord => ({
  type: 'annotation',
  key: decodeSyncKey(`named:3:${name}`)!,
  rev: { n, session: 'other' },
  data: {
    subtype: 'popup',
    page: PAGE_A,
    nm: name,
    reply: null,
    parent: decodeSyncKey(key)!,
    contents: '',
  } as never,
  resources: {},
});

describe('planLocalChange', () => {
  it('lets what a delete took with it wait for it, as it stands', () => {
    const on = device();
    on.delete(NOTE);
    expect([...on.state.waiting.keys()].sort()).toEqual([NOTE_POPUP, REPLY]);
    expect(on.state.keys.get(NOTE)).toEqual({
      rev: { n: 1, session: 'me' },
      deleted: true,
      owner: { author: null, userId: null, createdBy: null, groupId: null },
    });
  });

  it('puts back what an undo brought back as it stands now: deleted elsewhere since, it goes again', () => {
    const on = device();
    on.delete(NOTE);
    on.receive([
      {
        type: 'annotation',
        key: decodeSyncKey(REPLY)!,
        rev: { n: 1, session: 'other' },
        data: null,
        resources: {},
      },
    ]);
    on.undoDelete();
    expect(on.annotationAt(NOTE)).not.toBeNull();
    expect(on.annotationAt(NOTE_POPUP)).not.toBeNull();
    expect(on.annotationAt(REPLY)).toBeNull();
  });

  it('lets an annotation an undo brought back wait when what it links to has gone since', () => {
    const on = device();
    on.delete(REPLY);
    on.receive([
      {
        type: 'annotation',
        key: decodeSyncKey(NOTE)!,
        rev: { n: 1, session: 'other' },
        data: null,
        resources: {},
      },
    ]);
    const change = on.undoDelete()!;
    expect(change.records.map((record) => encodeSyncKey(record.key))).toEqual([REPLY]);
    expect(on.annotationAt(REPLY)).toBeNull();
    expect(on.state.waiting.get(REPLY)!.rev).toEqual(change.records[0]!.rev);
  });

  it('gives the place of a deleted popup to one that waits for it', () => {
    const on = device();
    on.receive([popupOf(NOTE, 'waiting')]);
    expect(on.annotationAt('named:3:waiting')).toBeNull();
    on.delete(NOTE_POPUP);
    expect(on.annotationAt('named:3:waiting')).not.toBeNull();
  });

  it('gives the place to a waiting popup whose key sorts before the new key of a renamed one', () => {
    const on = device();
    on.delete(NOTE_POPUP);
    on.create({ popupOf: NOTE, named: true });
    const mine = 'named:3:me-1';
    on.receive([popupOf(NOTE, 'n-other')]);
    expect(on.annotationAt(mine)).not.toBeNull();
    expect(on.state.waiting.has('named:3:n-other')).toBe(true);
    // Renamed to sort after the waiting one: every device that gets the rename shows the waiting one.
    on.update(mine, { nm: 'z-renamed' });
    expect(on.annotationAt('named:3:n-other')).not.toBeNull();
    expect(on.state.waiting.has('named:3:z-renamed')).toBe(true);
  });
});
