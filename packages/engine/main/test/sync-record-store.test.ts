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
import { expect, test, vi } from 'vitest';

import { SyncRecordStore } from '../../services/src/features/sync/internal/SyncRecordStore';
import { MapJournal } from '../../services/src/shared/journaledMap';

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
  const store = new SyncRecordStore(new MapJournal());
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
  store.commit(plan);
  expect([...store.records()]).toEqual([write.record]);
  expect(store.get(encodeSyncKey(input.key))?.data?.userId).toBe('editor');
});

test('a checked waiting reply keeps its links, owner and resource when its parent arrives', () => {
  const store = new SyncRecordStore(new MapJournal());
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
  store.commit(plan);
  const stored = store.get(key)!;
  expect(stored).toMatchObject({
    data: { userId: 'editor', reply: reply.data!.reply },
    resources: reply.resources,
  });
  expect(store.state.waiting.get(key)).toBe(stored);
  expect(stored.resources).not.toBe(reply.resources);
  const release = planSyncApply({ state: store.state, records: [parent], document: empty });
  expect(release.writes.at(-1)).toEqual({ type: 'create', record: stored });
  expect(release.accepted.has(key)).toBe(false);
  store.commit(release);
  expect(store.state.waiting.size).toBe(0);
  expect(store.get(key)).toBe(stored);
});

test('a later checked deletion keeps the resolved owner and replaces earlier writes to the key', () => {
  const store = new SyncRecordStore(new MapJournal());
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
  store.commit(plan);
  expect([...store.records()]).toMatchObject([
    { data: null, owner: { userId: 'editor', createdBy: 'editor' } },
  ]);
  const duplicate = planSyncApply({ state: store.state, records: [removed], document: empty });
  expect(duplicate.accepted.size).toBe(0);
  expect(duplicate.result.superseded).toEqual([removed]);
});

test('a checked record without room to wait is reported only as a drop of the submitted input', () => {
  const store = new SyncRecordStore(new MapJournal());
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
  expect(plan.result.dropped).toEqual([
    { record: reply, reason: 'waiting-full', authorId: 'editor' },
  ]);
  expect(plan.result.superseded).toEqual([]);
  expect(plan.accepted.size).toBe(0);
  store.commit(plan);
  expect([...store.records()]).toEqual([]);
});

test('editing one key never enumerates the standing records or unrelated waiting links', () => {
  const store = new SyncRecordStore(new MapJournal());
  const parent = note('missing');
  const records = Array.from({ length: 100 }, (_, i) => {
    const record = note(String(i));
    return i % 2
      ? { ...record, data: { ...record.data!, reply: { to: parent.key, type: 'reply' as const } } }
      : record;
  });
  store.commit(planSyncApply({ state: store.state, records, document: empty }));
  const unchanged = store.get('named:3:8');
  const links = store.state.waitingByLink.get(encodeSyncKey(parent.key));
  expect(links?.size).toBe(50);
  for (const table of [
    store.state.records,
    store.state.waiting,
    store.state.waitingByLink,
    store.state.unconfirmed,
    store.state.unresolved,
    store.state.waitingUsage,
    store.state.waitingReferences,
  ]) {
    for (const method of [Symbol.iterator, 'entries', 'keys', 'values', 'forEach'] as const) {
      vi.spyOn(table, method).mockImplementation(() => {
        throw new Error('unexpected full table scan');
      });
    }
  }
  try {
    const plan = planSyncApply({ state: store.state, records: [note('0', 2)], document: empty });
    expect(plan.accepted.size).toBe(1);
    expect(plan.waitingByLink.size).toBe(0);
    store.commit(plan);
    expect(store.get('named:3:0')?.rev.n).toBe(2);
    expect(store.get('named:3:8')).toBe(unchanged);
    expect(store.state.waitingByLink.get(encodeSyncKey(parent.key))).toBe(links);
  } finally {
    vi.restoreAllMocks();
  }
});

test('a failed transaction restores waiting links, record identities and shared resource counts', () => {
  const journal = new MapJournal();
  const store = new SyncRecordStore(journal);
  const parent = note('missing');
  const id = `sha256-${'c'.repeat(64)}` as const;
  const replies = [note('a'), note('b')].map((r) => ({
    ...r,
    data: { ...r.data!, reply: { to: parent.key, type: 'reply' as const } },
    resources: { appearance: id },
  }));
  store.commit(
    planSyncApply({ state: store.state, records: replies, document: empty, author: editor }),
  );
  const before = store.state;
  const usage = new Map(before.waitingUsage);
  const references = new Map(before.waitingReferences);
  expect([...references.values()]).toEqual([2, 2]);
  const first = store.get('named:3:a');
  journal.begin();
  store.commit(planSyncApply({ state: store.state, records: [note('a', 2)], document: empty }));
  expect([...store.waitingResources()]).toEqual([id]);
  store.commit(planSyncApply({ state: store.state, records: [parent], document: empty }));
  expect([...store.waitingResources()]).toEqual([]);
  expect(store.state.waitingByLink.size).toBe(0);
  expect(store.state.waitingUsage.size).toBe(0);
  expect(store.state.waitingReferences.size).toBe(0);
  expect(store.state.unresolved.size).toBe(0);
  journal.takeBack();
  store.state = before;
  expect(store.get('named:3:a')).toBe(first);
  expect(store.get(encodeSyncKey(parent.key))).toBeUndefined();
  expect(store.state.waiting.size).toBe(2);
  expect(new Map(store.state.waitingUsage)).toEqual(usage);
  expect(new Map(store.state.waitingReferences)).toEqual(references);
  expect(store.state.unresolved.size).toBe(2);
  expect(store.state.waitingByLink.get(encodeSyncKey(parent.key))?.size).toBe(2);
  expect([...store.waitingResources()]).toEqual([id]);
  store.commit(planSyncApply({ state: store.state, records: [parent], document: empty }));
  expect(store.state.waiting.size).toBe(0);
  expect([...store.waitingResources()]).toEqual([]);
});

test('a deferred author check keeps its own copy of the input and identity', () => {
  const store = new SyncRecordStore(new MapJournal());
  const incoming = note('outside', 2);
  const author = {
    ...editor,
    author: { ...editor.author, namePrefix: 'local-', identity: { userId: 'moderator' } },
  };
  const held = planSyncApply({ state: store.state, records: [incoming], document: empty, author });
  expect(held.result.waiting[0]).toBe(incoming);
  expect(held.accepted.size).toBe(0);
  store.commit(held);
  expect(store.state.unconfirmed.get('named:3:outside')).toHaveLength(1);
  author.author.identity.userId = 'changed';
  Object.assign(incoming.data!, { contents: 'changed' });
  const release = planSyncApply({
    state: store.state,
    records: [note('outside')],
    document: empty,
  });
  store.commit(release);
  expect(store.state.unconfirmed.size).toBe(0);
  expect(store.get('named:3:outside')?.data).toMatchObject({
    contents: 'outside',
    modifiedBy: 'moderator',
  });
});

test('one batch keeps a single private copy of the author for deferred checks', () => {
  const store = new SyncRecordStore(new MapJournal());
  const author = { ...editor, author: { ...editor.author, namePrefix: 'own:' } };
  store.commit(
    planSyncApply({
      state: store.state,
      document: empty,
      records: [note('a'), note('b')],
      author,
    }),
  );
  const [a, b] = [...store.state.unconfirmed.values()];
  expect(a![0]!.author).not.toBe(author);
  expect(a![0]!.author).toBe(b![0]!.author);
});
