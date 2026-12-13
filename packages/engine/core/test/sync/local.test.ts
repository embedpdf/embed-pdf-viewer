import { describe, expect, it } from 'vitest';

import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { decodeSyncKey, encodeSyncKey } from '../../src/sync/key';
import { planLocalChange } from '../../src/sync/local';
import { commitSyncPlan } from '../../src/sync/plan';
import { emptySyncState } from '../../src/sync/state';
import type { SyncRecord } from '../../src/sync/types';
import { DEFAULT_BUNDLE_LIMITS } from '../../src/transfer/bundleLimits';
import { deviceTables, PAGE_A, SimDevice, SimFile } from '../helpers/syncDevices';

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
    const state = commitSyncPlan(deviceTables(), batch([...children, deleted], children));
    for (const record of children) {
      const key = encodeSyncKey(record.key);
      expect(state.waiting.get(key)).toEqual(record);
      expect(state.records.get(key)).toBe(state.waiting.get(key));
    }
    expect(state.records.get(NOTE)?.data).toBeNull();
  });

  it('preserves an explicit child delete and refuses to lose an accepted child at capacity', () => {
    const edited = reply('file-reply', NOTE);
    const tombstone = { ...edited, data: null, resources: {} };
    const state = commitSyncPlan(deviceTables(), batch([tombstone, deleted], [edited], 0));
    expect(state.waiting.size).toBe(0);
    expect(state.records.get(REPLY)).toMatchObject({ data: null, rev: tombstone.rev });
    expect(() => batch([edited, deleted], [edited], 0)).toThrow(
      expect.objectContaining({ code: EngineErrorCode.PayloadTooLarge }),
    );
  });

  it('lets what a delete took with it wait for it, as it stands', () => {
    const on = device();
    on.delete(NOTE);
    expect([...on.state.waiting.keys()].sort()).toEqual([NOTE_POPUP, REPLY]);
    expect(on.state.records.get(NOTE)).toMatchObject({
      rev: { n: 1, session: 'me' },
      data: null,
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

  it('counts each local update to the same key once', () => {
    const on = device();
    const square = 'named:7:file-square';
    on.update(square, { contents: 'changed' });
    on.update(square, { contents: 'again' });
    expect(on.state.records.get(square)?.rev).toEqual({ n: 2, session: 'me' });
    expect(on.state.records.get(square)?.data).toBeTruthy();
  });
});
