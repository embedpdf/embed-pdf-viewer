import { describe, expect, it } from 'vitest';

import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { decodeSyncKey, encodeSyncKey } from '../../src/sync/key';
import { planLocalChange } from '../../src/sync/local';
import { emptySyncState } from '../../src/sync/state';
import type { SyncRecord } from '../../src/sync/types';
import { DEFAULT_BUNDLE_LIMITS } from '../../src/transfer/bundleLimits';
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
  const reply = (name: string, parent: string): SyncRecord => ({
    ...popupOf(parent, name),
    data: {
      subtype: 'stamp',
      page: PAGE_A,
      nm: name,
      contents: 'edited',
      reply: { to: decodeSyncKey(parent)!, type: 'reply' },
    } as never,
    resources: { appearance: `sha256-${'a'.repeat(64)}` },
  });
  const batch = (records: SyncRecord[], removed: SyncRecord[], items = 10) =>
    planLocalChange({
      state: emptySyncState(),
      opId: 'batch',
      answered: false,
      change: {
        records,
        keys: [],
        restored: [],
        unlinked: [],
        removed: removed.map(({ key, data, resources }) => ({ key, data: data!, resources })),
      },
      document: {
        cameWithFile: (key) => key === NOTE || key === REPLY,
        shownOf: () => null,
        linkedTo: () => [],
        fileOf: () => null,
      },
      limits: { ...DEFAULT_BUNDLE_LIMITS, items },
    });
  const deleted = { ...reply('file-note', NOTE), data: null, resources: {} };

  it('retains the final revision, link and bytes of each child removed with its parent', () => {
    const edited = reply('file-reply', NOTE);
    const created = reply('new-reply', REPLY);
    const popup = popupOf(REPLY, 'new-popup');
    const children = [edited, created, popup];
    const { state } = batch([...children, deleted], children);
    for (const record of children) {
      const key = encodeSyncKey(record.key);
      expect(state.waiting.get(key)).toEqual(record);
      expect(state.keys.get(key)).toEqual({ rev: record.rev, deleted: false });
    }
    expect(state.keys.get(NOTE)?.deleted).toBe(true);
  });

  it('preserves an explicit child delete and refuses to lose an accepted child at capacity', () => {
    const edited = reply('file-reply', NOTE);
    const tombstone = { ...edited, data: null, resources: {} };
    const { state } = batch([tombstone, deleted], [edited], 0);
    expect(state.waiting.size).toBe(0);
    expect(state.keys.get(REPLY)).toMatchObject({ deleted: true, rev: tombstone.rev });
    expect(() => batch([edited, deleted], [edited], 0)).toThrow(
      expect.objectContaining({ code: EngineErrorCode.PayloadTooLarge }),
    );
  });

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
    on.undo();
    expect(on.annotationAt(NOTE)).not.toBeNull();
    expect(on.annotationAt(NOTE_POPUP)).not.toBeNull();
    expect(on.annotationAt(REPLY)).toBeNull();
  });

  it('writes what an undo brought back only where what stands for it differs from what came back', () => {
    const on = device();
    on.delete(NOTE);
    const reply = on.state.waiting.get(REPLY)!;
    on.receive([
      { ...reply, rev: { n: 1, session: 'other' }, data: { ...reply.data!, contents: 'later' } },
    ]);
    on.undo();
    const written = on.plans
      .at(-1)!
      .writes.map((write) => encodeSyncKey(write.type === 'remove' ? write.key : write.record.key));
    expect(written).toEqual([REPLY]);
    expect(on.annotationAt(REPLY)!.contents).toBe('later');
    expect(on.annotationAt(NOTE_POPUP)).not.toBeNull();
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
    const change = on.undo()!;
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

  it('keeps the place of a popup given a new name, which sorts after a waiting one: its key stays', () => {
    const on = device();
    on.delete(NOTE_POPUP);
    on.create({ popupOf: NOTE, named: true });
    const mine = 'named:3:me-1';
    on.receive([popupOf(NOTE, 'n-other')]);
    expect(on.annotationAt(mine)).not.toBeNull();
    expect(on.state.waiting.has('named:3:n-other')).toBe(true);
    on.rename(mine, 'z-renamed');
    expect(on.annotationAt(mine)!.nm).toBe('z-renamed');
    expect(on.state.waiting.has('named:3:n-other')).toBe(true);
  });
});

describe('keysOnlyChangeOf', () => {
  const SQUARE = 'named:7:file-square';

  it('leaves for a create and an update what their records leave: a revision for each key', () => {
    const on = device();
    on.create({});
    on.update(SQUARE, { contents: 'changed' });
    on.update(SQUARE, { contents: 'again' });
    // The device checks each one against the state its records leave.
    expect(on.keysOnlyChanges).toBe(3);
    expect(on.state.keys.get(SQUARE)).toEqual({ rev: { n: 2, session: 'me' }, deleted: false });
  });

  it('needs the records of a delete, an undo, a reply and a popup', () => {
    const changes = [
      (on: SimDevice) => on.create({ replyTo: NOTE }),
      (on: SimDevice) => on.create({ popupOf: SQUARE }),
      (on: SimDevice) => on.update(REPLY, { contents: 'changed' }),
      (on: SimDevice) => on.delete(SQUARE),
      (on: SimDevice) => {
        on.delete(SQUARE);
        return on.undo();
      },
    ];
    for (const change of changes) {
      const on = device();
      expect(change(on)).not.toBeNull();
      expect(on.keysOnlyChanges).toBe(0);
    }
  });

  it('needs the records of any change while something waits', () => {
    const on = device();
    on.delete(NOTE);
    expect(on.state.waiting.size).toBeGreaterThan(0);
    on.update(SQUARE, { contents: 'changed' });
    on.create({});
    expect(on.keysOnlyChanges).toBe(0);
  });
});
