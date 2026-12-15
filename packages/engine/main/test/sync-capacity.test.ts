import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  DEFAULT_BUNDLE_LIMITS,
  encodeSyncKey,
  type SyncAuthor,
  type SyncChange,
  type SyncRecord,
  type SyncSnapshot,
} from '@embedpdf/engine-core/runtime';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { SyncRecordStore } from '../../services/src/features/sync/internal/SyncRecordStore';
import { SyncSessionView } from '../../services/src/features/sync/internal/SyncSessionView';
import {
  EngineError,
  EngineErrorCode,
  LocalEngine,
  parseSyncChange,
  stringifySyncChange,
  type LocalDocumentHandle,
} from '../src/index';
import { clientSync } from './helpers/syncHandles';
import { annotationsByKey, sortedSnapshot, syncFile } from './helpers/syncNetwork';
import { syncWorkerTransport } from './helpers/syncWorkerTransport';

const reviewer = (userId: string): SyncAuthor => ({
  identity: { userId, displayName: userId },
  namePrefix: userId + ':',
  scope: ['annotations:create:self', 'annotations:update:self', 'annotations:delete:self'],
});
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

describe.each(['wasm', 'native'] as const)('checked delivery at capacity (%s)', (prefer) => {
  let engine: LocalEngine;
  let file: Awaited<ReturnType<typeof syncFile>>;
  let source: SyncSnapshot;
  const opened: LocalDocumentHandle[] = [];
  const limits = { ...DEFAULT_BUNDLE_LIMITS, items: 2 };

  async function open(userId: string) {
    const doc = await engine.open(
      { kind: 'bytes', bytes: file.bytes.slice() },
      { sync: 'client', scope: ['*'], identity: reviewer(userId).identity },
    );
    opened.push(doc);
    return doc;
  }

  beforeAll(async () => {
    const runtime = await createPdfRuntime({ prefer });
    expect(runtime.kind).toBe(prefer);
    engine = LocalEngine.fromTransport({
      transport: await syncWorkerTransport(runtime, undefined, limits),
    });
    file = await syncFile(engine, 90);
    const seed = await open('forged');
    const page = seed.page(file.page).annotations;
    await page.create({ subtype: 'text', rect: iconRect(100, 100) });
    await page.create(
      {
        subtype: 'file-attachment',
        rect: iconRect(120, 110),
        file: { name: 'review.bin' },
      },
      { resources: { file: new Uint8Array([19, 53, 201]) } },
    );
    source = await seed.sync.snapshot();
    await seed.close();
    opened.pop();
  });
  afterEach(async () => {
    limits.items = 2;
    vi.restoreAllMocks();
    for (const doc of opened.splice(0)) await doc.close();
  });
  afterAll(async () => {
    await engine.destroy();
  });

  const key = (name: string) => ({ kind: 'named' as const, page: file.page, name });
  const row = (name: string, parent?: string, attachment = false): SyncRecord => {
    const subtype = attachment ? 'file-attachment' : 'text';
    const sample = source.records.find((r) => r.data?.subtype === subtype)!;
    return {
      ...sample,
      key: key(name),
      data: {
        ...sample.data!,
        nm: name,
        contents: name,
        reply: parent ? { to: key(parent), type: 'reply' } : null,
      },
    };
  };
  const send = (doc: LocalDocumentHandle, author: SyncAuthor, ...records: SyncRecord[]) =>
    clientSync(doc).apply(
      {
        base: source.base,
        records,
        resources: records.some((item) => item.resources.file) ? source.resources : {},
      },
      { author },
    );

  async function complexTransfer() {
    limits.items = 9;
    const doc = await open('Reader');
    const ana = reviewer('Ana');
    const names = Array.from({ length: 8 }, (_, i) => 'Ana:note-' + i);
    const deleted = ['Ana:gone', ...names].map((name) => ({ ...row(name), data: null }));
    expect((await send(doc, ana, ...deleted)).applied).toHaveLength(9);
    const held = Array.from({ length: 9 }, (_, i) => row('Ana:wait-' + i, 'Ana:missing'));
    expect((await send(doc, ana, ...held)).waiting).toHaveLength(9);
    const chain = names.map((name, i) => {
      const next = row(name, i ? names[i - 1] : 'Ana:gone');
      return { ...next, rev: { ...next.rev, n: next.rev.n + 1 } };
    });
    const visible = row('Ana:visible', undefined, true);
    return { doc, ana, visible, chain };
  }

  test('a complex checked transfer fails atomically and can be delivered in smaller batches', async () => {
    const { doc, ana, visible, chain } = await complexTransfer();
    const before = await doc.sync.snapshot();
    const shown = await annotationsByKey(doc, file.page);
    await turn();
    const events = vi.fn();
    doc.events.subscribe(events);
    await expect(send(doc, ana, visible, ...chain)).rejects.toMatchObject({
      code: 'PayloadTooLarge',
      details: { reason: 'sync-too-complex', limit: 'planningPasses' },
    });
    await turn();
    expect(events).not.toHaveBeenCalled();
    expect(await doc.sync.snapshot()).toEqual(before);
    expect(await doc.sync.refOf(visible.key)).toBeNull();
    expect(await annotationsByKey(doc, file.page)).toEqual(shown);

    const first = await send(doc, ana, visible, ...chain.slice(0, 4));
    const second = await send(doc, ana, ...chain.slice(4));
    expect(first.applied).toEqual([visible]);
    expect([...first.dropped, ...second.dropped]).toEqual(
      chain.map((record) => ({ record, reason: 'waiting-full' })),
    );
    expect(await doc.sync.refOf(visible.key)).not.toBeNull();
    expect((await doc.sync.snapshot()).resources).toEqual(source.resources);
  });

  test('another writer can continue before a deferred change is replayed with its author', async () => {
    const { doc, ana, visible, chain } = await complexTransfer();
    const sync = clientSync(doc);
    const text = stringifySyncChange({
      format: 'embedpdf/sync',
      version: 1,
      opId: 'ana-replies',
      base: source.base,
      records: [visible, ...chain],
      resources: source.resources,
    });
    const inbox: { text: string; author: SyncAuthor }[] = [];
    const change = await parseSyncChange(text);
    try {
      await sync.apply(change, { author: ana });
    } catch (error) {
      if (
        !EngineError.is(error, EngineErrorCode.PayloadTooLarge) ||
        error.details?.reason !== 'sync-too-complex'
      )
        throw error;
      inbox.push(structuredClone({ text, author: ana }));
    }
    expect(inbox).toHaveLength(1);
    const note = row('Bob:note');
    expect((await send(doc, reviewer('Bob'), note)).applied).toEqual([note]);
    expect(await sync.refOf(note.key)).not.toBeNull();
    expect(await sync.refOf(visible.key)).toBeNull();

    // The parent arrives later in the stream. The original change can now fit intact.
    const root = row('Ana:gone');
    const restored = { ...root, rev: { ...root.rev, n: root.rev.n + 1 } };
    expect((await send(doc, ana, restored)).applied).toEqual([restored]);
    const saved = inbox[0]!;
    const result = await sync.apply(await parseSyncChange(saved.text), { author: saved.author });
    expect(result.applied).toEqual([visible, ...chain]);
    expect(result.dropped).toEqual([]);
    const snapshot = await sync.snapshot();
    expect(snapshot.resources).toEqual(source.resources);
    for (const record of [visible, ...chain, note]) {
      expect(await sync.refOf(record.key)).not.toBeNull();
      const stored = snapshot.records.find((r) => r.data?.nm === record.data!.nm);
      expect(stored?.data?.userId).toBe(record === note ? 'Bob' : 'Ana');
    }
  });

  test('loads a trusted client snapshot larger than the encoded manifest limit', async () => {
    const doc = await open('Reader');
    const contents = 'x'.repeat(DEFAULT_BUNDLE_LIMITS.manifestBytes / 2);
    const records = ['Ana:one', 'Ana:two'].map((name) => {
      const reply = row(name, 'Ana:missing');
      return { ...reply, data: { ...reply.data!, contents } };
    });
    const snapshot = { base: source.base, records, resources: {} };
    const error = { code: 'PayloadTooLarge', details: { limit: 'manifestBytes' } };
    await expect(doc.sync.apply(snapshot, { author: reviewer('Ana') })).rejects.toMatchObject(
      error,
    );
    const server = await engine.open(
      { kind: 'bytes', bytes: file.bytes.slice() },
      { sync: 'server', scope: ['*'] },
    );
    opened.push(server);
    await expect(server.sync.apply(snapshot)).rejects.toMatchObject(error);
    expect((await doc.sync.apply(snapshot)).waiting).toHaveLength(2);
    expect((await doc.sync.snapshot()).records).toHaveLength(2);
  });

  test('two full writers, different drops and authenticated replay converge through delete and undo', async () => {
    const ben = reviewer('Ben');
    const ana = reviewer('Ana');
    const dave = reviewer('Dave');
    const carol = reviewer('Carol');
    const local = await open('Ben');
    const remote = await open('Reader');
    const sent: SyncChange[] = [];
    clientSync(local).onChange((change) => {
      sent.push(change);
    });
    const root = row('Ben:root');
    const reply = row('Carol:early', 'Ben:root', true);
    const other = row('Ana:visible', 'Ben:root', true);
    const lost = [0, 1, 2].map((i) => row('Ana:' + i, 'Ana:later'));
    const restored = new Map<LocalDocumentHandle, SyncRecord>();
    for (const doc of [local, remote]) {
      const [a, b, c] = doc === local ? lost : [...lost].reverse();
      expect((await send(doc, ana, a!, b!)).waiting).toHaveLength(2);
      const changed = { ...ana, identity: { ...ana.identity, groupId: 'other' } };
      const result = await send(doc, changed, c!);
      expect(result.dropped).toEqual([{ record: c, reason: 'waiting-full' }]);
      restored.set(doc, result.dropped[0]!.record);
      expect(
        (await send(doc, dave, row('Dave:1', 'Dave:later'), row('Dave:2', 'Dave:later'))).waiting,
      ).toHaveLength(2);
      expect((await send(doc, carol, reply)).waiting).toEqual([reply]);
      await send(doc, ben, root);
      expect(await doc.sync.refOf(reply.key)).not.toBeNull();
      expect((await send(doc, ana, other)).applied).toEqual([other]);
    }
    const before = await annotationsByKey(local, file.page);
    const page = local.page(file.page).annotations;
    const removal = await page.delete((await local.sync.refOf(root.key))!);
    await turn();
    expect(sent).toHaveLength(1);
    expect((await clientSync(remote).apply(sent[0]!, { author: ben })).dropped).toEqual([]);
    for (const doc of [local, remote]) {
      for (const r of [root, reply, other]) expect(await doc.sync.refOf(r.key)).toBeNull();
      expect((await doc.sync.snapshot()).resources).toEqual(source.resources);
      // The first thread's hidden children cannot prevent an unrelated delete.
      const second = row('Ben:second');
      await send(doc, ben, second);
      await send(doc, ana, row('Ana:second', 'Ben:second'));
      const deletion = { ...second, data: null, rev: { ...second.rev, n: 2 } };
      expect((await send(doc, ben, deletion)).applied).toEqual([deletion]);
    }
    await local.apply({ undoOf: removal.meta.opId });
    await turn();
    expect(sent).toHaveLength(2);
    expect((await clientSync(remote).apply(sent[1]!, { author: ben })).dropped).toEqual([]);
    for (const doc of [local, remote]) {
      const visible = await annotationsByKey(doc, file.page);
      for (const r of [root, reply, other]) {
        const name = encodeSyncKey(r.key);
        expect(visible[name]).toEqual(before[name]);
      }
      expect((await doc.sync.snapshot()).resources).toEqual(source.resources);
      await send(doc, ana, row('Ana:later'));
      const replay = restored.get(doc)!;
      expect((await send(doc, ana, replay)).applied).toEqual([replay]);
      expect((await send(doc, ana, replay)).superseded).toEqual([replay]);
      await send(doc, dave, row('Dave:later'));
    }
    expect(await annotationsByKey(remote, file.page)).toEqual(
      await annotationsByKey(local, file.page),
    );
    expect(sortedSnapshot(await remote.sync.snapshot())).toEqual(
      sortedSnapshot(await local.sync.snapshot()),
    );
  });

  test.each(['planning', 'writes'] as const)(
    'rollback after %s restores usage, bytes and events before retry',
    async (step) => {
      const doc = await open('Reader');
      const ana = reviewer('Ana');
      const held = row('Ana:held', 'Ana:later', true);
      const visible = row('Ana:visible');
      const before = await annotationsByKey(doc, file.page);
      const events = vi.fn();
      doc.events.subscribe(events);
      const pending = vi.fn();
      clientSync(doc).onChange(pending);
      const apply = () => send(doc, ana, visible, held);
      if (step === 'planning') {
        vi.spyOn(SyncSessionView.prototype, 'resourceBytesOf').mockImplementationOnce(() => {
          throw new Error('injected during planning');
        });
      } else {
        const commit = SyncRecordStore.prototype.commit;
        vi.spyOn(SyncRecordStore.prototype, 'commit').mockImplementationOnce(function (
          this: SyncRecordStore,
          plan,
        ) {
          commit.call(this, plan);
          expect(this.state.waitingReferences.size).toBe(2);
          throw new Error('injected after writes');
        });
      }
      await expect(apply()).rejects.toThrow('injected');
      await turn();
      expect(events).not.toHaveBeenCalled();
      expect(pending).not.toHaveBeenCalled();
      expect(await annotationsByKey(doc, file.page)).toEqual(before);
      expect(await doc.sync.snapshot()).toMatchObject({ records: [], resources: {} });
      expect(await apply()).toMatchObject({ applied: [visible], waiting: [held], dropped: [] });
      expect((await send(doc, ana, row('Ana:second', 'Ana:later'))).waiting).toHaveLength(1);
      expect((await send(doc, ana, row('Ana:third', 'Ana:later'))).dropped[0]?.reason).toBe(
        'waiting-full',
      );
      await send(doc, ana, row('Ana:later'));
      expect(await doc.sync.refOf(held.key)).not.toBeNull();
      expect((await doc.sync.snapshot()).resources).toEqual(source.resources);
      expect(pending).not.toHaveBeenCalled();
    },
  );
});
