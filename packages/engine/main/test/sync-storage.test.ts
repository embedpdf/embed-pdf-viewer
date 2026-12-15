import { readFile } from 'node:fs/promises';

import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  encodeSyncKey,
  type LocalDocumentHandle,
  type SyncRecord,
  type SyncStorage,
  type SyncSubmission,
} from '@embedpdf/engine-core/runtime';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { DocumentSession } from '../../services/src/document-session/DocumentSession';
import { LocalEngine } from '../src/LocalEngine';
import { ScopeGuard } from '../src/scope';
import { CheckpointRows } from './helpers/CheckpointRows';
import { refuse, serverSync } from './helpers/syncHandles';
import { syncWorkerTransport } from './helpers/syncWorkerTransport';
import { BrowserWorkerTransport } from '../src/transport/BrowserWorkerTransport';
import { InlineTransport } from '../src/transport/InlineTransport';
import { type CheckpointBatch, type StorageDecision } from '../src/worker/CheckpointWriter';

const bytes = new Uint8Array(
  await readFile(new URL('./fixtures/hello_world.pdf', import.meta.url)),
);
const square = {
  subtype: 'square' as const,
  rect: { x: 12, y: 34, width: 60, height: 40 },
  contents: 'local',
};
const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
const accept = (entry: SyncSubmission) => ({
  ...refuse(entry),
  records: entry.change.records,
  none: [],
});
const noCopy = { code: 'Conflict', details: { reason: 'no-recovery-copy' } };
const recovery = { code: 'Conflict', details: { reason: 'recovery-required' } };
function gate() {
  let release!: () => void;
  const wait = new Promise<void>((resolve) => {
    release = resolve;
  });
  return { wait, release };
}

/** The store never sees a live document. Its only authority is the current claim. */
class Store {
  readonly rows = new CheckpointRows();
  owner = 'one';
  version = 1;
  generation = 'start';
  attempts: CheckpointBatch[] = [];
  decide?: (batch: CheckpointBatch, signal: AbortSignal) => Promise<StorageDecision>;

  async commit(batch: CheckpointBatch, signal: AbortSignal): Promise<StorageDecision> {
    this.attempts.push(structuredClone(batch));
    return this.decide ? this.decide(batch, signal) : this.install(batch);
  }

  install(batch: CheckpointBatch): StorageDecision {
    if (this.version !== batch.version || this.owner !== batch.owner) return 'stale';
    if (this.generation === batch.generation) return 'stored';
    if (this.generation !== batch.expected) return 'stale';
    this.rows.commit(batch.changes);
    this.generation = batch.generation;
    return 'stored';
  }
  block() {
    const started = gate(),
      finish = gate();
    this.decide = async (batch) => {
      this.decide = undefined;
      started.release();
      await finish.wait;
      return this.install(batch);
    };
    return { started: started.wait, release: finish.release };
  }
}

type Deadlines = Pick<
  SyncStorage,
  'storageTimeoutMs' | 'workerTimeoutMs' | 'retryDecisionTimeoutMs'
>;

async function device(
  prefer: 'wasm' | 'native',
  worker = false,
  timeouts: Deadlines = {},
  concurrency = 1,
) {
  const runtime = await createPdfRuntime({ prefer });
  const transport = worker ? await syncWorkerTransport(runtime) : new InlineTransport(runtime);
  const engine = LocalEngine.fromTransport({ transport, concurrency });
  const store = new Store();
  const open = (id: string) =>
    engine.open(
      { kind: 'bytes', bytes: bytes.slice(), id },
      { sync: 'server', identity: { userId: 'ann' }, scope: ['*'] },
    );
  const syncStorage: SyncStorage = {
    ...timeouts,
    async acquire(scope) {
      return {
        async load() {
          return store.generation === 'start'
            ? null
            : store.rows.read({
                ...scope,
                format: 'embedpdf/sync-checkpoint',
                version: 1,
                generation: store.generation,
              });
        },
        async commit(batch, signal) {
          if (batch.changes === null) {
            store.owner = batch.owner;
            store.generation = batch.generation;
            return 'stored';
          }
          return store.commit(batch, signal);
        },
        release() {},
      };
    },
  };
  const reopen = (deadlines: Deadlines = {}) =>
    engine.open(
      { kind: 'bytes', bytes: bytes.slice(), id: 'a' },
      {
        sync: 'server',
        identity: { userId: 'ann' },
        scope: ['*'],
        syncStorage: { ...syncStorage, ...deadlines },
      },
    );
  const doc = await reopen();
  const page = (await doc.pages.list()).pages[0]!.ref;
  const sync = serverSync(doc);
  return {
    engine,
    doc,
    page,
    store,
    sync,
    writer: sync.recovery!,
    open,
    reopen,
    annotations: doc.page(page).annotations,
  };
}
afterEach(() => vi.restoreAllMocks());

describe.each(['wasm', 'native'] as const)('publishing a checkpoint (%s)', (prefer) => {
  test('three child-first transfers retain files, stack and outstanding decisions across reopen', async () => {
    const { engine, doc, sync, store, reopen, open, page } = await device(prefer, true);
    try {
      const seed = await open('seed');
      const source = seed.page(page).annotations;
      await source.create(square);
      await source.create(
        {
          subtype: 'file-attachment',
          rect: iconRect(20, 40),
          file: { name: 'early.bin' },
        },
        { resources: { file: new Uint8Array([6, 8, 10]) } },
      );
      const [parent, child] = await serverSync(seed).pending();
      const { base } = parent!.change;
      const { resources } = child!.change;
      const key = (name: string) => ({ kind: 'named' as const, page, name });
      const pair = (n: number): [SyncRecord, SyncRecord] => {
        const note = parent!.change.records[0]!;
        const file = child!.change.records[0]!;
        const name = 'parent-' + n;
        const reply = 'reply-' + n;
        return [
          {
            ...file,
            key: key(reply),
            data: { ...file.data!, nm: reply, reply: { to: key(name), type: 'reply' } },
          },
          { ...note, key: key(name), data: { ...note.data!, nm: name } },
        ];
      };
      for (let i = 0; i < 3; i++) {
        const [file, note] = pair(i);
        expect((await sync.apply({ base, records: [file], resources })).waiting).toEqual([file]);
        await sync.apply({ base, records: [note], resources: {} });
      }
      const order = async (target: LocalDocumentHandle) =>
        (await target.page(page).annotations.list()).annotations.map((a) => a.nm);
      const before = await order(doc);
      const confirmed = await sync.snapshot();
      expect(before).toEqual(['parent-0', 'reply-0', 'parent-1', 'reply-1', 'parent-2', 'reply-2']);
      const single = await open('one-transfer');
      await single.sync.apply(confirmed);
      expect(await order(single)).toEqual(before);
      await single.close();
      const client = await engine.open(
        { kind: 'bytes', bytes: bytes.slice(), id: 'one-client-transfer' },
        { sync: 'client', scope: ['*'] },
      );
      await client.sync.apply(confirmed);
      expect(await order(client)).toEqual(before);
      await client.close();
      expect([...store.rows.effective.keys()]).toEqual(
        confirmed.records.map((r) => encodeSyncKey(r.key)),
      );
      const original = store.generation;
      await doc.close();
      const again = await reopen();
      expect(store.generation).not.toBe(original);
      expect(await again.sync.snapshot()).toEqual(confirmed);
      expect(await order(again)).toEqual(before);
      const notes = again.page(page).annotations;
      const live = serverSync(again);
      await notes.delete((await live.refOf(key('parent-1')))!);
      await notes.update((await live.refOf(key('parent-0')))!, { contents: 'pending' });
      const queue = await live.pending();
      const [deletion, edit] = queue;
      const [file, note] = pair(3);
      const incoming = pair(0)[1];
      const newer = {
        ...incoming,
        rev: { session: 'server', n: 9 },
        data: { ...incoming.data!, contents: 'server' },
      };
      const mixed = await live.apply({ base, records: [newer, file], resources });
      expect(mixed.keptAside).toEqual([newer]);
      expect(mixed.waiting).toEqual([file]);
      expect(Object.keys(store.rows.resources)).toHaveLength(1);
      const partial = await live.snapshot();
      await again.close();
      const last = await reopen();
      const recovered = serverSync(last);
      expect(await recovered.pending()).toEqual(queue);
      expect(await recovered.snapshot()).toEqual(partial);
      expect(await recovered.refOf(key('reply-1'))).toBeNull();
      expect(await recovered.answer(accept(edit!))).toBe('settled');
      expect(await recovered.answer(refuse(deletion!))).toBe('settled');
      const settled = store.generation;
      expect(await recovered.answer(refuse(deletion!))).toBe('ignored');
      expect(store.generation).toBe(settled);
      expect(await order(last)).toEqual(before);
      await recovered.apply({ base, records: [note], resources: {} });
      expect(await recovered.pending()).toEqual([]);
      expect((await recovered.snapshot()).resources).toEqual(resources);
      const shown = (await last.page(page).annotations.list()).annotations;
      expect(shown.find((a) => a.nm === 'parent-0')?.contents).toBe('server');
      for (let i = 0; i < 4; i++) {
        const reply = shown.find((a) => a.nm === 'reply-' + i);
        expect(reply?.reply?.to).toEqual(await recovered.refOf(key('parent-' + i)));
      }
    } finally {
      await engine.destroy();
    }
  });

  test.each([false, true])(
    'shared views and senders wait, a second document renders and writes (messages %s)',
    async (worker) => {
      const { engine, doc, page, store, sync, open, annotations } = await device(prefer, worker);
      const block = store.block();
      try {
        const other = await open('b');
        const events = vi.fn(),
          sender = vi.fn(),
          published = vi.fn();
        doc.events.subscribe(events);
        sync.onPending(sender);
        const view = doc.with({ view: 'second' });
        const writing = annotations.create(square).then(published);
        await block.started;
        const waiting = [
          view.pages.list(),
          view.page(page).annotations.list(),
          view.page(page).render.raw({ viewport: { kind: 'scale', scale: 0.2 } }),
          view.download(),
          serverSync(view).pending(),
          view.sync.snapshot(),
        ].map((p) => p.then(published));
        const second = annotations.create({ ...square, contents: 'second' });
        await other.page(page).annotations.create(square);
        await other.page(page).render.raw({ viewport: { kind: 'scale', scale: 0.2 } });
        expect(await serverSync(other).pending()).toHaveLength(1);
        expect(store.attempts).toHaveLength(1);
        expect(published).not.toHaveBeenCalled();
        expect(events).not.toHaveBeenCalled();
        expect(sender).not.toHaveBeenCalled();
        block.release();
        await Promise.all([writing, ...waiting, second]);
        await tick();
        expect(published).toHaveBeenCalledTimes(7);
        expect(sender).toHaveBeenCalledTimes(2);
        expect(events).toHaveBeenCalled();
        expect(store.rows.pending.size).toBe(2);
        expect(store.attempts[1]!.expected).toBe(store.attempts[0]!.generation);
      } finally {
        block.release();
        await engine.destroy();
      }
    },
  );

  test('an answer with no PDF writes waits for storage, and a duplicate changes nothing', async () => {
    const { engine, doc, annotations, sync, reopen, store } = await device(prefer, true);
    try {
      await annotations.create(square);
      const [entry] = await sync.pending();
      const answered = vi.fn();
      const block = store.block();
      const settling = sync.answer(accept(entry!)).then(answered);
      await block.started;
      const draining = sync.pending();
      await tick();
      expect(answered).not.toHaveBeenCalled();
      expect(store.rows.pending.size).toBe(1);
      block.release();
      await settling;
      expect(answered).toHaveBeenCalledWith('settled');
      expect(await draining).toHaveLength(0);
      expect(await sync.answer(accept(entry!))).toBe('ignored');
      expect(store.attempts).toHaveLength(2);
      await doc.close();
      const again = await reopen();
      expect(await serverSync(again).pending()).toHaveLength(0);
      expect((await again.sync.snapshot()).records).toEqual(entry!.change.records);
    } finally {
      await engine.destroy();
    }
  });

  test('undo, redo, import, held broadcasts and refusals survive a restart, replay is free', async () => {
    const { engine, doc, page, annotations, sync, store, reopen, open } = await device(prefer);
    try {
      const change = { ops: [{ type: 'annotations.create' as const, page, data: square }] };
      const create = () => doc.apply(change, { opId: 'create' });
      const first = await create();
      await create();
      expect(store.attempts).toHaveLength(1);
      const undo = await doc.apply({ undoOf: first.meta.opId });
      await doc.apply({ undoOf: undo.meta.opId });
      const other = await open('source');
      await other.page(page).annotations.create({ ...square, contents: 'imported' });
      await doc.annotations.import(await other.annotations.export(), { attribution: 'restore' });
      expect(store.rows.pending.size).toBe(4);
      const queue = await sync.pending();
      const row = queue[0]!.change.records[0]!;
      const incoming = {
        base: queue[0]!.change.base,
        resources: {},
        records: [
          { ...row, rev: { session: 'server', n: 10 }, data: { ...row.data!, contents: 'remote' } },
        ],
      };
      await sync.apply(incoming);
      expect(store.rows.held.size).toBe(1);
      await sync.answer(refuse(queue[2]!));
      const pending = await sync.pending();
      const expected = await sync.snapshot();
      expect((await annotations.list()).annotations).toHaveLength(2);
      await doc.close();
      const again = await reopen();
      expect(await serverSync(again).pending()).toEqual(pending);
      expect(await again.sync.snapshot()).toEqual(expected);
      await serverSync(again).answer(refuse(queue[1]!));
      await serverSync(again).answer(accept(queue[0]!));
      expect(
        (await again.page(page).annotations.list()).annotations.some(
          (a) => a.contents === 'remote',
        ),
      ).toBe(true);
    } finally {
      await engine.destroy();
    }
  });

  test('an aborted caller never sends early, a runtime write and close keep their place', async () => {
    const { engine, doc, annotations, sync, store, open } = await device(prefer);
    const block = store.block();
    try {
      const other = await open('b');
      const sender = vi.fn(),
        after = vi.fn();
      sync.onPending(sender);
      const writing = annotations.create(square);
      await block.started;
      writing.abort();
      await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
      const fonts = engine.fonts.clear().then(after);
      const reading = other.pages.list().then(after);
      await tick();
      expect(after).not.toHaveBeenCalled();
      expect(sender).not.toHaveBeenCalled();
      block.release();
      await Promise.all([fonts, reading]);
      await tick();
      expect(sender).toHaveBeenCalledTimes(1);
      expect(await sync.pending()).toHaveLength(1);
      const closing = store.block();
      const next = annotations.create(square);
      await closing.started;
      const done = vi.fn();
      const close = doc.with({ view: 'other' }).close().then(done);
      const again = doc.close().then(done);
      await tick();
      expect(done).not.toHaveBeenCalled();
      closing.release();
      await Promise.all([next, close, again]);
      expect(done).toHaveBeenCalledTimes(2);
      expect(store.rows.pending.size).toBe(2);
    } finally {
      block.release();
      await engine.destroy();
    }
  });

  test.each(['lost reply', 'aborted'] as const)(
    'one automatic retry resumes the original edit after %s',
    async (failure) => {
      const { engine, doc, store, sync, annotations, writer } = await device(prefer);
      try {
        const sender = vi.fn(),
          failed = vi.fn(),
          events = vi.fn();
        sync.onPending(sender);
        doc.events.subscribe(events);
        writer.onFailure(failed);
        store.decide = async (batch) => {
          store.decide = undefined;
          if (failure === 'aborted') return 'aborted';
          store.install(batch);
          throw new Error('lost reply');
        };
        await annotations.create(square, { opId: 'original' });
        await tick();
        expect(writer.state).toBe('active');
        expect(writer.canRetry).toBe(false);
        expect(failed).not.toHaveBeenCalled();
        expect(store.attempts).toEqual([store.attempts[0], store.attempts[0]]);
        expect(sender).toHaveBeenCalledTimes(1);
        expect(events).toHaveBeenCalled();
        expect((await annotations.list()).annotations).toHaveLength(1);
        expect(await sync.pending()).toHaveLength(1);
        expect(store.rows.changes).toHaveLength(1);
        await annotations.create(square);
        expect(store.attempts[2]!.expected).toBe(store.attempts[0]!.generation);
      } finally {
        await engine.destroy();
      }
    },
  );

  test('a user retry releases the original result, events, reads and sender once across views', async () => {
    const { engine, doc, store, sync, annotations, writer, open } = await device(prefer, true);
    try {
      const observed = gate(),
        sender = vi.fn(),
        published = vi.fn(),
        events = vi.fn();
      const view = doc.with({ view: 'second' });
      const listener = vi.fn(observed.release);
      const off = serverSync(view).recovery!.onFailure(listener);
      doc.events.subscribe(events);
      sync.onPending(sender);
      store.decide = async () => 'aborted';
      const writing = annotations.create(square, { opId: 'wait-for-user' }).then(published);
      const waiting = [view.download(), serverSync(view).pending()].map((p) => p.then(published));
      await observed.wait;
      expect(listener).toHaveBeenCalledWith('aborted');
      expect(writer.state).toBe('failed');
      expect(writer.canDownloadCopy).toBe(false);
      await expect(writer.downloadCopy()).rejects.toMatchObject(noCopy);
      expect(writer.canRetry).toBe(true);
      expect(store.attempts).toHaveLength(2);
      const other = await open('another');
      await other.pages.list();
      expect(published).not.toHaveBeenCalled();
      expect(events).not.toHaveBeenCalled();
      expect(sender).not.toHaveBeenCalled();
      const block = store.block();
      const retry = writer.retry();
      await block.started;
      expect(writer.state).toBe('retrying');
      expect(writer.canRetry).toBe(false);
      await expect(writer.retry()).rejects.toMatchObject({
        details: { reason: 'no-storage-retry' },
      });
      block.release();
      await Promise.all([retry, writing, ...waiting]);
      await tick();
      expect(writer.state).toBe('active');
      expect(sender).toHaveBeenCalledTimes(1);
      expect(events).toHaveBeenCalled();
      const eventCount = events.mock.calls.length;
      expect(published).toHaveBeenCalledTimes(3);
      expect(store.attempts).toEqual(Array(3).fill(store.attempts[0]));
      expect(store.rows.pending.size).toBe(1);
      expect(await sync.pending()).toHaveLength(1);
      expect((await annotations.list()).annotations).toHaveLength(1);
      await annotations.create(square);
      await tick();
      expect(events).toHaveBeenCalledTimes(eventCount * 2);
      expect(sender).toHaveBeenCalledTimes(2);
      off();
      store.decide = async () => 'aborted';
      await expect(annotations.create(square)).rejects.toMatchObject(recovery);
      expect(listener).toHaveBeenCalledTimes(1);
      expect(writer.state).toBe('reopen');
      await expect(doc.close()).rejects.toMatchObject(recovery);
    } finally {
      await engine.destroy();
    }
  });

  test.each(['aborted', 'unknown'] as const)(
    'a separate copy saves local fields and the rejected edit without publishing it (%s)',
    async (outcome) => {
      const { engine, doc, page, annotations, sync, writer, store, reopen } = await device(
        prefer,
        true,
      );
      try {
        expect(writer.canDownloadCopy).toBe(false);
        await expect(writer.downloadCopy()).rejects.toMatchObject(noCopy);
        const field = { kind: 'fqn' as const, name: 'shipTo' };
        await doc.forms.create({
          kind: 'text',
          name: field.name,
          widgets: [{ page, rect: { x: 50, y: 110, width: 150, height: 28 } }],
        });
        await doc.forms.setValue(field, { value: 'Haifa' });
        await doc.metadata.update({ title: 'Offline title' });

        const events = vi.fn(),
          sender = vi.fn();
        doc.events.subscribe(events);
        sync.onPending(sender);
        store.decide = async (batch) => {
          if (outcome === 'aborted') return 'aborted';
          store.install(batch);
          throw new Error('lost reply');
        };
        const view = doc.with({ view: 'second' });
        const failed = annotations.create(square);
        const queued = view.download();
        await Promise.all([
          expect(failed).rejects.toMatchObject({ details: { outcome } }),
          expect(queued).rejects.toMatchObject(recovery),
        ]);
        expect(writer.canDownloadCopy).toBe(true);
        const bytes = await serverSync(view).recovery!.downloadCopy();
        const copy = await engine.open({ kind: 'bytes', bytes, id: 'copy' }, { scope: ['*'] });
        const ref = (await copy.pages.list()).pages[0]!.ref;
        expect((await copy.metadata.get()).title).toBe('Offline title');
        expect(await copy.forms.get(field)).toMatchObject({ value: 'Haifa' });
        expect((await copy.page(ref).annotations.list()).annotations).toContainEqual(
          expect.objectContaining({ subtype: 'square', contents: 'local' }),
        );
        await copy.close();
        await expect(doc.downloadLayer()).rejects.toMatchObject(recovery);
        await expect(sync.pending()).rejects.toMatchObject(recovery);
        await expect(doc.metadata.update({ title: 'blocked' })).rejects.toMatchObject(recovery);
        expect(store.attempts).toHaveLength(2);
        expect(sender).not.toHaveBeenCalled();
        expect(events).not.toHaveBeenCalled();

        const block = store.block();
        const retry = writer.retry();
        await block.started;
        expect(writer.canDownloadCopy).toBe(false);
        await expect(writer.downloadCopy()).rejects.toMatchObject(noCopy);
        block.release();
        await retry;
        expect(store.attempts).toEqual(Array(3).fill(store.attempts[0]));
        expect(writer.canDownloadCopy).toBe(true);
        expect((await writer.downloadCopy()).length).toBeGreaterThan(0);
        await expect(doc.download()).rejects.toMatchObject(recovery);
        await doc.close();
        expect(writer.canDownloadCopy).toBe(false);
        await expect(writer.downloadCopy()).rejects.toMatchObject({ code: 'DocNotOpen' });
        const again = await reopen();
        expect(await serverSync(again).pending()).toHaveLength(1);
        expect((await again.metadata.get()).title).not.toBe('Offline title');
      } finally {
        await engine.destroy();
      }
    },
  );

  test('a definite abort pauses all views, retry stores the exact batch even after transfer', async () => {
    const { engine, doc, annotations, sync, store, writer, reopen, open } = await device(
      prefer,
      true,
    );
    try {
      const sender = vi.fn(),
        events = vi.fn();
      sync.onPending(sender);
      doc.events.subscribe(events);
      store.decide = async (batch) => {
        const file = Object.values(batch.changes.resources)[0]!;
        structuredClone(file, { transfer: [file.buffer as ArrayBuffer] });
        return 'aborted';
      };
      const failed = annotations.create(
        { subtype: 'file-attachment', rect: iconRect(150, 150), file: { name: 'one.bin' } },
        { resources: { file: new Uint8Array([5, 4, 3]) } },
      );
      const read = doc.with({ view: 'second' }).download();
      const waiting = sync.pending();
      await Promise.all(
        [failed, read, waiting].map((job) =>
          expect(job).rejects.toMatchObject({
            ...recovery,
            details: { ...recovery.details, outcome: 'aborted' },
          }),
        ),
      );
      expect(events).not.toHaveBeenCalled();
      expect(sender).not.toHaveBeenCalled();
      expect(store.rows.pending.size).toBe(0);
      await expect(annotations.create(square)).rejects.toMatchObject(recovery);
      expect((await (await open('b')).pages.list()).pages.length).toBeGreaterThan(0);
      store.decide = undefined;
      await writer.retry();
      expect(store.attempts).toEqual(Array(3).fill(store.attempts[0]));
      expect(writer.state).toBe('reopen');
      await doc.close();
      const again = await reopen();
      const [one] = await serverSync(again).pending();
      expect(one!.submissionId).toBe([...store.rows.pending.keys()][0]);
      expect(Object.values(one!.change.resources)[0]).toEqual(new Uint8Array([5, 4, 3]));
      expect(store.rows.pending.size).toBe(1);
    } finally {
      await engine.destroy();
    }
  });
});

test.each(['close', 'shutdown', 'expiry', 'failed retry'] as const)(
  'a pending recovery decision is bounded by %s',
  async (end) => {
    const { engine, doc, writer, annotations, store } = await device('native', false, {
      retryDecisionTimeoutMs: end === 'expiry' ? 100 : 5000,
    });
    const notified = gate();
    const listener = vi.fn(notified.release);
    writer.onFailure(listener);
    store.decide = async () => {
      throw new Error('reply lost');
    };
    const writing = expect(annotations.create(square)).rejects.toMatchObject({
      details: { reason: 'recovery-required', outcome: 'unknown' },
    });
    await notified.wait;
    expect(listener).toHaveBeenCalledWith('unknown');
    if (end === 'failed retry') await expect(writer.retry()).rejects.toMatchObject(recovery);
    if (end === 'expiry' || end === 'failed retry') {
      await writing;
      expect(writer.state).toBe('reopen');
      expect(writer.canRetry).toBe(true);
    }
    await Promise.all([
      writing,
      expect(end === 'shutdown' ? engine.destroy() : doc.close()).rejects.toMatchObject(recovery),
    ]);
    expect(writer.state).toBe('closed');
    expect(writer.canRetry).toBe(false);
    expect(listener).toHaveBeenCalledTimes(1);
    expect(store.attempts).toHaveLength(end === 'failed retry' ? 3 : 2);
    if (end !== 'shutdown') await engine.destroy();
  },
);

test('aborting the caller during the recovery decision does not cancel persistence', async () => {
  const { engine, store, annotations, sync, writer } = await device('wasm');
  try {
    const notified = gate(),
      sender = vi.fn();
    sync.onPending(sender);
    writer.onFailure(notified.release);
    store.decide = async () => 'aborted';
    const writing = annotations.create(square);
    await notified.wait;
    writing.abort();
    await expect(writing).rejects.toMatchObject({ name: 'AbortError' });
    expect(sender).not.toHaveBeenCalled();
    store.decide = undefined;
    await writer.retry();
    expect(await sync.pending()).toHaveLength(1);
    await tick();
    expect(sender).toHaveBeenCalledTimes(1);
    expect(writer.state).toBe('active');
  } finally {
    await engine.destroy();
  }
});

test('a lost storage reply can be retried idempotently without overwriting a newer writer', async () => {
  const { engine, store, annotations, doc, writer, reopen } = await device('wasm');
  try {
    store.decide = async (batch) => {
      store.install(batch);
      throw new Error('reply lost');
    };
    await expect(annotations.create(square)).rejects.toMatchObject({
      details: { outcome: 'unknown' },
    });
    store.decide = async () => 'aborted';
    await expect(writer.retry()).rejects.toMatchObject({ details: { outcome: 'unknown' } });
    store.decide = undefined;
    await writer.retry();
    expect(store.rows.changes).toHaveLength(1);
    expect(store.attempts).toEqual(Array(4).fill(store.attempts[0]));
    expect(writer.state).toBe('reopen');
    await doc.close();
    const again = await reopen();
    expect(await serverSync(again).pending()).toHaveLength(1);
  } finally {
    await engine.destroy();
  }
});

test('a timeout is bounded and a late commit loses to the new claim', async () => {
  const { engine, store, annotations, writer, doc } = await device('native', false, {
    storageTimeoutMs: 40,
  });
  const finish = gate();
  const late = vi.fn();
  try {
    store.decide = async (batch, signal) => {
      await finish.wait;
      late(signal.aborted, store.install(batch));
      return 'stale';
    };
    await expect(annotations.create(square)).rejects.toMatchObject({
      details: { outcome: 'unknown' },
    });
    store.owner = 'two';
    store.generation = 'new';
    store.decide = undefined;
    await expect(writer.retry()).rejects.toMatchObject({ details: { outcome: 'stale' } });
    expect(writer.canDownloadCopy).toBe(false);
    await expect(writer.downloadCopy()).rejects.toMatchObject(noCopy);
    expect(writer.canRetry).toBe(false);
    await expect(doc.download()).rejects.toMatchObject({
      details: { reason: 'recovery-required', outcome: 'stale' },
    });
    finish.release();
    await tick();
    expect(late).toHaveBeenCalledWith(true, 'stale');
    expect(store.generation).toBe('new');
    expect(store.rows.pending.size).toBe(0);
    await expect(doc.close()).rejects.toMatchObject(recovery);
  } finally {
    finish.release();
    await engine.destroy();
  }
});

test('shutdown waits for a sent write and reports storage failure', async () => {
  const { engine, store, annotations } = await device('wasm', true);
  const started = gate(),
    finish = gate(),
    done = vi.fn();
  store.decide = async () => {
    started.release();
    await finish.wait;
    return 'aborted';
  };
  const writing = annotations.create(square);
  await started.wait;
  const shutdown = engine.destroy();
  const second = engine.destroy();
  second.then(done, done);
  shutdown.then(done, done);
  await tick();
  expect(done).not.toHaveBeenCalled();
  finish.release();
  await Promise.all([
    expect(writing).rejects.toMatchObject(recovery),
    expect(shutdown).rejects.toMatchObject(recovery),
    expect(second).rejects.toMatchObject(recovery),
  ]);
  expect(store.rows.pending.size).toBe(0);
});

test('a native rollback publishes nothing and retrying the same operation stores one submission', async () => {
  const { engine, store, annotations, doc, sync } = await device('wasm');
  try {
    const sender = vi.fn(),
      events = vi.fn();
    sync.onPending(sender);
    doc.events.subscribe(events);
    vi.spyOn(DocumentSession.prototype, 'commitTransaction').mockImplementationOnce(() => {
      throw new Error('before native commit');
    });
    const create = () => annotations.create(square, { opId: 'retry-after-rollback' });
    await expect(create()).rejects.toThrow('before native commit');
    expect(store.attempts).toHaveLength(0);
    expect(await sync.pending()).toHaveLength(0);
    expect((await annotations.list()).annotations).toHaveLength(0);
    expect(sender).not.toHaveBeenCalled();
    expect(events).not.toHaveBeenCalled();

    const created = await create();
    const pending = await sync.pending();
    expect(pending).toHaveLength(1);
    expect(await create()).toEqual(created);
    expect(await sync.pending()).toEqual(pending);
    expect(store.attempts).toHaveLength(1);
    expect(store.rows.pending.size).toBe(1);
    expect((await annotations.list()).annotations).toEqual([created.annotation]);
  } finally {
    await engine.destroy();
  }
});

test('a timed-out restore leaves the previous generation available for a slower reopen', async () => {
  const subscribe = InlineTransport.prototype.onMessage;
  let delay = false;
  vi.spyOn(InlineTransport.prototype, 'onMessage').mockImplementationOnce(function (
    this: InlineTransport,
    handler,
  ) {
    return subscribe.call(this, (msg) => {
      if (delay && msg.kind === 'resolve' && msg.result.tag === 'sync.restore')
        setTimeout(() => handler(msg), 80);
      else handler(msg);
    });
  });
  const { engine, doc, store, sync, annotations, reopen } = await device('native');
  try {
    await annotations.create(square);
    const pending = await sync.pending();
    await doc.close();
    const previous = store.generation;
    delay = true;
    await expect(reopen({ workerTimeoutMs: 20 })).rejects.toMatchObject({
      details: { reason: 'restore-timeout' },
    });
    expect(store.generation).toBe(previous);
    const again = await reopen({ storageTimeoutMs: 20, workerTimeoutMs: 1000 });
    expect(await serverSync(again).pending()).toEqual(pending);
    expect(store.generation).not.toBe(previous);
    await again.close();
  } finally {
    await engine.destroy();
  }
});

test('a short storage timeout does not end a metadata write, first sync or user decision', async () => {
  const subscribe = InlineTransport.prototype.onMessage;
  const delayed: string[] = [];
  vi.spyOn(InlineTransport.prototype, 'onMessage').mockImplementationOnce(function (
    this: InlineTransport,
    handler,
  ) {
    return subscribe.call(this, (msg) => {
      if (
        msg.kind === 'resolve' &&
        (msg.result.tag === 'metadata.update' || msg.result.tag === 'sync.apply')
      ) {
        delayed.push(msg.result.tag);
        setTimeout(() => handler(msg), 60);
      } else handler(msg);
    });
  });
  const { engine, doc, store, sync, annotations, writer, page, open } = await device(
    'native',
    false,
    {
      storageTimeoutMs: 15,
      workerTimeoutMs: 2000,
      retryDecisionTimeoutMs: 2000,
    },
  );
  try {
    const source = await open('source');
    await source.page(page).annotations.create(square);
    const remote = serverSync(source);
    const [submission] = await remote.pending();
    await remote.answer(accept(submission!));
    await doc.metadata.update({ title: 'Local title' });
    await sync.apply(await source.sync.snapshot());
    expect(delayed).toEqual(['metadata.update', 'sync.apply']);
    expect((await doc.metadata.get()).title).toBe('Local title');
    expect((await annotations.list()).annotations).toHaveLength(1);

    const notified = gate();
    writer.onFailure(notified.release);
    store.decide = async () => 'aborted';
    const writing = annotations.create({ ...square, contents: 'local edit' });
    await notified.wait;
    await new Promise((resolve) => setTimeout(resolve, 60));
    expect(writer.state).toBe('failed');
    store.decide = undefined;
    await writer.retry();
    await writing;
    expect(writer.state).toBe('active');
    expect(await sync.pending()).toHaveLength(1);
    expect((await annotations.list()).annotations).toHaveLength(2);
  } finally {
    await engine.destroy();
  }
});

/** Let the real worker finish one save but keep the queue's only slot occupied. */
function holdNextSave() {
  const started = gate(),
    finish = gate();
  const subscribe = InlineTransport.prototype.onMessage;
  let held = false;
  vi.spyOn(InlineTransport.prototype, 'onMessage').mockImplementationOnce(function (
    this: InlineTransport,
    handler,
  ) {
    return subscribe.call(this, (msg) => {
      if (!held && msg.kind === 'resolve' && msg.result.tag === 'document.saveBuffer') {
        held = true;
        started.release();
        void finish.wait.then(() => handler(msg));
      } else handler(msg);
    });
  });
  return { started: started.wait, release: finish.release };
}

test.each(['permission', 'close', 'stale'] as const)(
  'a queued copy checks eligibility again when the worker is ready (%s)',
  async (change) => {
    const held = holdNextSave();
    const { engine, store, annotations, writer, open, doc } = await device('native');
    try {
      store.decide = async () => 'aborted';
      await expect(annotations.create(square)).rejects.toMatchObject(recovery);
      const other = await open('other');
      const saving = other.download();
      await held.started;
      const copy = writer.downloadCopy();
      let closing;
      if (change === 'permission') {
        const can = ScopeGuard.prototype.can;
        vi.spyOn(ScopeGuard.prototype, 'can').mockImplementation(function (this: ScopeGuard, cap) {
          return cap !== 'doc.download' && can.call(this, cap);
        });
        await expect(writer.downloadCopy()).rejects.toMatchObject({ code: 'Forbidden' });
      } else if (change === 'close') {
        closing = doc.close();
      } else {
        store.decide = async () => 'stale';
        await expect(writer.retry()).rejects.toMatchObject({ details: { outcome: 'stale' } });
      }
      expect(writer.canDownloadCopy).toBe(false);
      held.release();
      await Promise.all([
        saving,
        expect(copy).rejects.toMatchObject(
          change === 'permission' ? { code: 'Forbidden' } : noCopy,
        ),
      ]);
      await expect(closing ?? doc.close()).rejects.toMatchObject(recovery);
    } finally {
      held.release();
      await engine.destroy();
    }
  },
);

test.each(['abort', 'timeout'] as const)(
  'a recovery copy excludes storage retry until the worker replies or times out (%s)',
  async (end) => {
    const held = holdNextSave();
    const { engine, store, annotations, writer, doc } = await device('native', false, {
      workerTimeoutMs: end === 'timeout' ? 100 : 5000,
    });
    try {
      store.decide = async () => 'aborted';
      await expect(annotations.create(square)).rejects.toMatchObject(recovery);
      const copy = writer.downloadCopy();
      await held.started;
      expect(writer.canDownloadCopy).toBe(false);
      expect(writer.canRetry).toBe(false);
      await expect(writer.retry()).rejects.toMatchObject({
        details: { reason: 'no-storage-retry' },
      });
      if (end === 'abort') {
        copy.abort();
        await expect(copy).rejects.toMatchObject({ name: 'AbortError' });
        expect(writer.canRetry).toBe(false);
      } else {
        await expect(copy).rejects.toMatchObject({ details: { reason: 'recovery-copy-timeout' } });
        expect(writer.canRetry).toBe(true);
      }
      held.release();
      await tick();
      expect(writer.canRetry).toBe(true);
      expect(writer.canDownloadCopy).toBe(true);
      expect(store.attempts).toHaveLength(2);
      store.decide = undefined;
      await writer.retry();
      await doc.close();
    } finally {
      held.release();
      await engine.destroy();
    }
  },
);

test('a late worker response cannot publish a timed-out edit or hold a second document', async () => {
  const subscribe = InlineTransport.prototype.onMessage;
  let late: (() => void) | undefined;
  vi.spyOn(InlineTransport.prototype, 'onMessage').mockImplementationOnce(function (
    this: InlineTransport,
    handler,
  ) {
    return subscribe.call(this, (msg) => {
      if (msg.kind === 'resolve' && msg.checkpoint) late = () => handler(msg);
      else handler(msg);
    });
  });
  const { engine, open, annotations, doc, store, sync } = await device('native', false, {
    workerTimeoutMs: 100,
  });
  try {
    const b = await open('b');
    const changed = vi.fn();
    doc.events.subscribe(changed);
    const write = annotations.create(square);
    const read = b.pages.list();
    await expect(write).rejects.toMatchObject({
      details: { reason: 'recovery-required', outcome: 'worker' },
    });
    expect((await read).pages.length).toBeGreaterThan(0);
    expect(late).toBeDefined();
    expect(sync.recovery!.canDownloadCopy).toBe(false);
    await expect(sync.recovery!.downloadCopy()).rejects.toMatchObject(noCopy);
    late!();
    await tick();
    await expect(sync.pending()).rejects.toMatchObject(recovery);
    expect(store.attempts).toHaveLength(0);
    expect(changed).not.toHaveBeenCalled();
    await expect(doc.close()).rejects.toMatchObject(recovery);
  } finally {
    await engine.destroy();
  }
});

test('a write that fails to clone leaves checkpoint storage active for the next write', async () => {
  const { engine, annotations, writer, store, sync } = await device('wasm', true);
  try {
    const send = BrowserWorkerTransport.prototype.send;
    vi.spyOn(BrowserWorkerTransport.prototype, 'send').mockImplementationOnce(function (
      this: BrowserWorkerTransport,
      pack,
    ) {
      // A repeated transfer makes the message port refuse the request before delivery.
      const buffer = new ArrayBuffer(8);
      send.call(this, { ...pack, transfer: [buffer, buffer] });
    });
    await expect(annotations.create(square)).rejects.toMatchObject({
      code: 'InvalidArg',
      details: { reason: 'not-cloneable' },
    });
    expect(writer.state).toBe('active');
    expect(store.attempts).toHaveLength(0);
    await annotations.create(square);
    expect(await sync.pending()).toHaveLength(1);
    expect(store.attempts).toHaveLength(1);
  } finally {
    await engine.destroy();
  }
});

test.each(['throw', 'missing batch'])(
  'a transport failure cannot publish an unstored submission (%s)',
  async (fault) => {
    const subscribe = InlineTransport.prototype.onMessage;
    if (fault === 'missing batch') {
      vi.spyOn(InlineTransport.prototype, 'onMessage').mockImplementationOnce(function (
        this: InlineTransport,
        handler,
      ) {
        return subscribe.call(this, (msg) => {
          if (msg.kind === 'resolve' && msg.checkpoint)
            handler({ kind: 'resolve', jobId: msg.jobId, result: msg.result });
          else handler(msg);
        });
      });
    }
    const { engine, doc, sync, annotations, store, open } = await device('native');
    try {
      const sender = vi.fn();
      sync.onPending(sender);
      if (fault === 'throw') {
        vi.spyOn(InlineTransport.prototype, 'send').mockImplementationOnce(() => {
          throw new Error('transport failed');
        });
      }
      await expect(annotations.create(square)).rejects.toMatchObject(recovery);
      await expect(sync.pending()).rejects.toMatchObject(recovery);
      expect(store.attempts).toHaveLength(0);
      expect(sender).not.toHaveBeenCalled();
      await (await open('b')).close();
      await expect(doc.close()).rejects.toMatchObject(recovery);
    } finally {
      await engine.destroy();
    }
  },
);

test('the adapter cannot call its own document or close it while committing', async () => {
  const { engine, store, annotations, doc } = await device('wasm');
  try {
    const errors: unknown[] = [];
    store.decide = async (batch) => {
      const read = doc.with({ view: 'second' }).pages.list();
      const close = doc.close();
      for (const call of [read, close]) await call.catch((e) => errors.push(e));
      return store.install(batch);
    };
    await annotations.create(square);
    expect(errors).toMatchObject([{ code: 'Conflict' }, { code: 'Conflict' }]);
    expect((await annotations.list()).annotations).toHaveLength(1);
  } finally {
    await engine.destroy();
  }
});

test('multiple hosts and concurrent readers stay isolated during a native storage wait', async () => {
  const a = await device('native', false, {}, 3);
  const b = await device('native', false, {}, 3);
  const block = a.store.block();
  try {
    const writing = a.annotations.create(square);
    await block.started;
    const queued = vi.fn();
    const reads = [a.doc.pages.list(), a.sync.pending(), a.doc.download()].map((value) =>
      value.then(queued),
    );
    await b.annotations.create(square);
    expect(await b.sync.pending()).toHaveLength(1);
    expect(queued).not.toHaveBeenCalled();
    block.release();
    await Promise.all([writing, ...reads]);
    expect(queued).toHaveBeenCalledTimes(3);
  } finally {
    block.release();
    await a.engine.destroy();
    await b.engine.destroy();
  }
});

test('changing the storage version fences the previous owner even when the generation matches', async () => {
  const { engine, store, doc, annotations, writer } = await device('wasm');
  try {
    store.version++;
    await expect(annotations.create(square)).rejects.toMatchObject({
      details: { outcome: 'stale' },
    });
    await expect(writer.retry()).rejects.toMatchObject({ code: 'Conflict' });
    expect(writer.canDownloadCopy).toBe(false);
    await expect(writer.downloadCopy()).rejects.toMatchObject(noCopy);
    expect(store.rows.changes).toHaveLength(0);
    expect(store.attempts).toHaveLength(1);
    expect(writer.state).toBe('reopen');
    expect(writer.canRetry).toBe(false);
    await expect(doc.close()).rejects.toMatchObject(recovery);
  } finally {
    await engine.destroy();
  }
});

test('a post-commit failure never exposes the changed PDF to a reader or sender', async () => {
  const { engine, store, annotations, doc, sync } = await device('native');
  try {
    const commit = DocumentSession.prototype.commitTransaction;
    vi.spyOn(DocumentSession.prototype, 'commitTransaction').mockImplementationOnce(function (
      this: DocumentSession,
    ) {
      commit.call(this);
      throw new Error('after native commit');
    });
    await expect(annotations.create(square)).rejects.toMatchObject({
      details: { reason: 'recovery-required', outcome: 'worker' },
    });
    await expect(sync.pending()).rejects.toMatchObject(recovery);
    await expect(doc.download()).rejects.toMatchObject(recovery);
    await expect(sync.recovery!.downloadCopy()).rejects.toMatchObject(noCopy);
    expect(store.attempts).toHaveLength(0);
    await expect(doc.close()).rejects.toMatchObject(recovery);
  } finally {
    await engine.destroy();
  }
});
