import {
  DEFAULT_BUNDLE_LIMITS,
  decodeSyncKey,
  encodeSyncKey,
  permissionFlagsOf,
  planSyncApply,
  type SyncAnnotation,
  type SyncDocumentView,
  type SyncRecord,
} from '@embedpdf/engine-core/runtime';
import { expect, test } from 'vitest';

import { SyncRecordStore } from '../../services/src/features/sync/internal/SyncRecordStore';

const empty: SyncDocumentView = {
  shownOf: () => null,
  linkedTo: () => [],
  cameWithFile: () => false,
  fileOf: () => null,
};
const editor = {
  author: { identity: { userId: 'editor', displayName: 'Editor' }, scope: ['*'] },
  permissionFlags: permissionFlagsOf(null),
  protection: null,
};
const note = (name: string, n = 1): SyncRecord => ({
  type: 'annotation',
  key: decodeSyncKey('named:3:' + name)!,
  rev: { n, session: 'source' },
  data: {
    subtype: 'text',
    nm: name,
    userId: 'submitted',
    contents: name,
    reply: null,
  } as SyncAnnotation,
  resources: {},
});

test('the store keeps the checked write while the public result identifies the submitted record', () => {
  const store = new SyncRecordStore();
  const input = note('new');
  const plan = planSyncApply({
    state: store.state,
    records: [input],
    document: empty,
    author: editor,
  });
  const write = plan.writes[0]!;
  if (write.type !== 'create') throw new Error('expected a create');
  expect(write.record.data?.userId).toBe('editor');
  expect(plan.result.applied[0]).toBe(input);
  const next = store.after(plan);
  expect([...next.records()]).toEqual([write.record]);
  expect(next.get(encodeSyncKey(input.key))?.data?.userId).toBe('editor');
});

test('a checked waiting reply keeps its links, owner and resource when its parent arrives', () => {
  const store = new SyncRecordStore();
  const parent = note('parent');
  const reply: SyncRecord = {
    ...note('child'),
    data: {
      subtype: 'stamp',
      nm: 'stamp',
      reply: { to: parent.key, type: 'reply' },
    } as SyncAnnotation,
    resources: { appearance: `sha256-${'a'.repeat(64)}` },
  };
  const key = encodeSyncKey(reply.key);
  const plan = planSyncApply({
    state: store.state,
    records: [reply],
    document: empty,
    author: editor,
  });
  expect(plan.result.waiting[0]).toBe(reply);
  expect(plan.writes).toEqual([]);
  const waiting = store.after(plan);
  const stored = waiting.get(key)!;
  expect(stored).toMatchObject({
    data: { userId: 'editor', reply: reply.data!.reply },
    resources: reply.resources,
  });
  expect(waiting.state.waiting.get(key)).toBe(stored);
  expect(stored.resources).not.toBe(reply.resources);
  const release = planSyncApply({ state: waiting.state, records: [parent], document: empty });
  expect(release.writes.at(-1)).toEqual({ type: 'create', record: stored });
  expect(release.accepted.has(key)).toBe(false);
  const shown = waiting.after(release);
  expect(shown.state.waiting.size).toBe(0);
  expect(shown.get(key)).toBe(stored);
});

test('a later checked deletion keeps the resolved owner and replaces earlier writes to the key', () => {
  const store = new SyncRecordStore();
  const first = note('same');
  const removed = {
    ...note('same', 2),
    data: null,
    owner: { author: null, userId: 'submitted', createdBy: null, groupId: null },
  };
  const plan = planSyncApply({
    state: store.state,
    records: [first, removed],
    document: empty,
    author: editor,
  });
  expect(plan.result.superseded).toEqual([first]);
  expect(plan.result.applied[0]).toBe(removed);
  expect(plan.accepted.size).toBe(1);
  const next = store.after(plan);
  expect([...next.records()]).toMatchObject([
    { data: null, owner: { userId: 'editor', createdBy: 'editor' } },
  ]);
  const duplicate = planSyncApply({ state: next.state, records: [removed], document: empty });
  expect(duplicate.accepted.size).toBe(0);
  expect(duplicate.result.superseded).toEqual([removed]);
});

test('a checked record without room to wait is reported only as a drop of the submitted input', () => {
  const store = new SyncRecordStore();
  const input = note('child');
  const reply = {
    ...input,
    data: { ...input.data!, reply: { to: note('parent').key, type: 'reply' as const } },
  };
  const plan = planSyncApply({
    state: store.state,
    records: [reply],
    document: empty,
    author: editor,
    limits: { ...DEFAULT_BUNDLE_LIMITS, manifestBytes: 1 },
  });
  expect(plan.result.dropped).toEqual([{ record: reply, reason: 'waiting-full' }]);
  expect(plan.result.superseded).toEqual([]);
  expect(plan.accepted.size).toBe(0);
  expect([...store.after(plan).records()]).toEqual([]);
});
