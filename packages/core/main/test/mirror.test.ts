import { describe, expect, it, vi } from 'vitest';
import type { DocumentEvent, PageRef } from '@embedpdf/engine-core/runtime';
import { createKernel } from '../src/kernel';
import {
  createCapabilityToken,
  definePlugin,
  reload,
  type Mirror,
  type MirrorChange,
} from '../src/index';
import { PluginError } from '../src/errors';
import { createTestContext } from '../src/testing';
import { bytesInput, immediateEngine, makeHandle } from './helpers';

/**
 * The mirror load protocol, one test per rule: subscribe first, load after
 * connect, queue and replay past the cursor, degrade on failure, reload on
 * resync events and throwing folds, coalesce reloads, respect `readable`,
 * load on demand when asked to, and stop writing when the instance closes.
 * Then the page reload: one read at a time, the events that arrive while it
 * runs, and a read that fails.
 */

type Records = Readonly<Record<string, string>>;

interface Deferred<T> {
  promise: Promise<T>;
  resolve(value: T): void;
  reject(error: unknown): void;
}
function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((onResolve, onReject) => {
    resolve = onResolve;
    reject = onReject;
  });
  return { promise, resolve, reject };
}
const settle = () => new Promise((resolve) => setTimeout(resolve, 0));

const origin = (serverId: number | null, kind: 'local' | 'remote' = 'remote') => ({
  kind,
  sessionId: kind === 'local' ? 'me' : 'them',
  subject: null,
  at: new Date(0).toISOString(),
  serverSequence: serverId,
});
const upserted = (id: string, title: string, serverId: number | null = null) =>
  ({
    type: 'annotations.updated',
    record: { id, title },
    origin: origin(serverId),
  }) as unknown as DocumentEvent;
const deleted = (id: string, serverId: number | null = null) =>
  ({ type: 'annotations.deleted', id, origin: origin(serverId) }) as unknown as DocumentEvent;
const desynced = {
  type: 'stream.desynced',
  reason: 'backlog-overflow',
  at: new Date(0).toISOString(),
} as DocumentEvent;
const versioned = {
  type: 'document.versioned',
  version: {},
  origin: origin(null),
} as unknown as DocumentEvent;

const foldRecords = (value: Records, event: DocumentEvent): Records => {
  const raw = event as unknown as {
    type: string;
    record?: { id: string; title: string };
    id?: string;
  };
  if (raw.type === 'annotations.updated' && raw.record) {
    return { ...value, [raw.record.id]: raw.record.title };
  }
  if (raw.type === 'annotations.deleted' && raw.id && raw.id in value) {
    const { [raw.id]: _removed, ...rest } = value;
    return rest;
  }
  return value;
};

function setup(options: {
  loads?: Deferred<{ value: Records; cursor?: number }>[];
  readable?: () => boolean;
  fold?: (value: Records, event: DocumentEvent) => Records | ReturnType<typeof reload>;
  loadPages?: () => Promise<(value: Records) => Records>;
  onDemand?: true;
}) {
  const ctx = createTestContext({ id: 'probe' });
  const loads = options.loads ?? [];
  const load = vi.fn(() => {
    const next = loads.shift();
    if (!next) throw new Error('unexpected load');
    return next.promise;
  });
  const changes: MirrorChange<Records>[] = [];
  const mirror: Mirror<Records> = ctx.mirror<Records>({
    name: 'records',
    initial: () => ({}),
    readable: options.readable,
    load,
    fold: options.fold ?? foldRecords,
    loadPages: options.loadPages,
    onDemand: options.onDemand,
    onChanged: (change) => changes.push(change),
  });
  return { ctx, mirror, load, changes };
}

describe('ctx.mirror', () => {
  it('does not load before the plugin is connected, then loads once', async () => {
    const first = deferred<{ value: Records }>();
    const { ctx, mirror, load } = setup({ loads: [first] });
    expect(load).not.toHaveBeenCalled();
    expect(mirror.getStatus()).toBe('idle');
    ctx.connect({ api: null });
    expect(load).toHaveBeenCalledTimes(1);
    expect(mirror.getStatus()).toBe('loading');
    first.resolve({ value: { a: 'A' } });
    await settle();
    expect(mirror.get()).toEqual({ a: 'A' });
    expect(mirror.getStatus()).toBe('ready');
  });

  it('loads on demand only once asked, sharing the load in flight', async () => {
    const first = deferred<{ value: Records }>();
    const { ctx, mirror, load, changes } = setup({ loads: [first], onDemand: true });
    ctx.connect({ api: null });
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(mirror.getStatus()).toBe('idle');
    // Until then it folds what happens, and a resync or a reload request reads nothing.
    ctx.emitDocumentEvent(upserted('a', 'early'));
    ctx.emitDocumentEvent(desynced);
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(mirror.get()).toEqual({ a: 'early' });
    expect(mirror.getStatus()).toBe('idle');

    const asked = [mirror.ensureLoaded(), mirror.ensureLoaded()];
    expect(load).toHaveBeenCalledTimes(1);
    expect(mirror.getStatus()).toBe('loading');
    first.resolve({ value: { a: 'A', b: 'B' } });
    await Promise.all(asked);
    expect(mirror.get()).toEqual({ a: 'A', b: 'B' });
    expect(mirror.getStatus()).toBe('ready');
    expect(changes.at(-1)?.cause).toBe('load');
    // Loaded: asking again reads nothing.
    await mirror.ensureLoaded();
    expect(load).toHaveBeenCalledTimes(1);
  });

  it('tries an on-demand load again after it failed', async () => {
    const loads = [deferred<{ value: Records }>(), deferred<{ value: Records }>()];
    const { ctx, mirror, load } = setup({ loads: [...loads], onDemand: true });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    ctx.connect({ api: null });
    const failed = mirror.ensureLoaded();
    loads[0].reject(new Error('offline'));
    await expect(failed).rejects.toThrow('offline');
    expect(mirror.getStatus()).toBe('error');
    const retried = mirror.ensureLoaded();
    loads[1].resolve({ value: { a: 'A' } });
    await retried;
    spy.mockRestore();
    expect(load).toHaveBeenCalledTimes(2);
    expect(mirror.getStatus()).toBe('ready');
  });

  it('applies events from every origin with the same fold', async () => {
    const first = deferred<{ value: Records }>();
    const { ctx, mirror, changes } = setup({ loads: [first] });
    ctx.connect({ api: null });
    first.resolve({ value: {} });
    await settle();
    ctx.emitDocumentEvent(upserted('a', 'remote'));
    ctx.emitDocumentEvent({
      ...(upserted('b', 'local') as object),
      origin: origin(null, 'local'),
    } as DocumentEvent);
    expect(mirror.get()).toEqual({ a: 'remote', b: 'local' });
    expect(changes.map((change) => change.cause)).toEqual(['load', 'event', 'event']);
  });

  it('queues events during a load and replays only those past the cursor', async () => {
    const first = deferred<{ value: Records; cursor: number }>();
    const { ctx, mirror } = setup({ loads: [first] });
    ctx.connect({ api: null });
    ctx.emitDocumentEvent(upserted('a', 'already in the snapshot', 5));
    ctx.emitDocumentEvent(deleted('x', 7)); // deleted while the snapshot was in flight
    ctx.emitDocumentEvent(upserted('b', 'newer', 8));
    first.resolve({ value: { a: 'snapshot', x: 'stale' }, cursor: 6 });
    await settle();
    expect(mirror.get()).toEqual({ a: 'snapshot', b: 'newer' });
  });

  it('replays every queued event when the engine has no cursor', async () => {
    const first = deferred<{ value: Records }>();
    const { ctx, mirror } = setup({ loads: [first] });
    ctx.connect({ api: null });
    ctx.emitDocumentEvent(deleted('x'));
    first.resolve({ value: { x: 'stale', y: 'kept' } });
    await settle();
    expect(mirror.get()).toEqual({ y: 'kept' });
  });

  it('keeps the previous value on a failed load and applies the queued events to it', async () => {
    const first = deferred<{ value: Records }>();
    const second = deferred<{ value: Records }>();
    const { ctx, mirror } = setup({ loads: [first, second] });
    ctx.connect({ api: null });
    first.resolve({ value: { a: 'A' } });
    await settle();
    const refreshed = mirror.refresh();
    ctx.emitDocumentEvent(upserted('b', 'B'));
    second.reject(new PluginError('operation-failed', 'probe', 'boom'));
    await expect(refreshed).rejects.toThrow('boom');
    expect(mirror.getStatus()).toBe('error');
    expect(mirror.get()).toEqual({ a: 'A', b: 'B' });
  });

  it('reports a permission refusal as forbidden', async () => {
    const first = deferred<{ value: Records }>();
    const { ctx, mirror } = setup({ loads: [first] });
    ctx.connect({ api: null });
    first.reject(new PluginError('permission-denied', 'probe', 'no read grant'));
    await settle();
    expect(mirror.getStatus()).toBe('forbidden');
  });

  it('does not read when readable() is false', async () => {
    const { ctx, mirror, load } = setup({ readable: () => false });
    ctx.connect({ api: null });
    await settle();
    expect(load).not.toHaveBeenCalled();
    expect(mirror.getStatus()).toBe('forbidden');
  });

  it('reloads on stream.desynced and document.versioned, without folding them', async () => {
    const loads = [
      deferred<{ value: Records }>(),
      deferred<{ value: Records }>(),
      deferred<{ value: Records }>(),
    ];
    const fold = vi.fn(foldRecords);
    const { ctx, mirror, load } = setup({ loads: [...loads], fold });
    ctx.connect({ api: null });
    loads[0].resolve({ value: { a: 'A' } });
    await settle();
    ctx.emitDocumentEvent(desynced);
    loads[1].resolve({ value: { a: 'A2' } });
    await settle();
    ctx.emitDocumentEvent(versioned);
    loads[2].resolve({ value: { a: 'A3' } });
    await settle();
    expect(load).toHaveBeenCalledTimes(3);
    expect(fold).not.toHaveBeenCalled();
    expect(mirror.get()).toEqual({ a: 'A3' });
  });

  it('coalesces reloads requested while one runs into exactly one more', async () => {
    const loads = [deferred<{ value: Records }>(), deferred<{ value: Records }>()];
    const { ctx, mirror, load } = setup({ loads: [...loads] });
    ctx.connect({ api: null });
    const joined = [mirror.refresh(), mirror.refresh(), mirror.refresh()];
    loads[0].resolve({ value: { a: 'first' } });
    await settle();
    loads[1].resolve({ value: { a: 'second' } });
    await Promise.all(joined);
    expect(load).toHaveBeenCalledTimes(2);
    expect(mirror.get()).toEqual({ a: 'second' });
  });

  it('reports a throwing fold and reloads', async () => {
    const loads = [deferred<{ value: Records }>(), deferred<{ value: Records }>()];
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
    const { ctx, mirror, load } = setup({
      loads: [...loads],
      fold: () => {
        throw new Error('unexpected event shape');
      },
    });
    ctx.connect({ api: null });
    loads[0].resolve({ value: {} });
    await settle();
    ctx.emitDocumentEvent(upserted('a', 'A'));
    loads[1].resolve({ value: { a: 'reloaded' } });
    await settle();
    spy.mockRestore();
    expect(errors).toHaveLength(1);
    expect(load).toHaveBeenCalledTimes(2);
    expect(mirror.get()).toEqual({ a: 'reloaded' });
  });

  it('reloads only the requested pages when the spec can load pages', async () => {
    const first = deferred<{ value: Records }>();
    const loadPages = vi.fn(async () => (value: Records) => ({ ...value, page: 'reloaded' }));
    const { ctx, mirror, load, changes } = setup({
      loads: [first],
      fold: (value, event) =>
        (event as { type: string }).type === 'redaction.applied'
          ? reload({ pages: [{ kind: 'objectNumber', objectNumber: 3 }] })
          : value,
      loadPages,
    });
    ctx.connect({ api: null });
    first.resolve({ value: { a: 'A' } });
    await settle();
    ctx.emitDocumentEvent({
      type: 'redaction.applied',
      origin: origin(null),
    } as unknown as DocumentEvent);
    await settle();
    expect(load).toHaveBeenCalledTimes(1);
    expect(loadPages).toHaveBeenCalledTimes(1);
    expect(mirror.get()).toEqual({ a: 'A', page: 'reloaded' });
    expect(changes.at(-1)?.pages).toEqual([{ kind: 'objectNumber', objectNumber: 3 }]);
  });

  it('settles once every load and page reload, including ones started meanwhile, finished', async () => {
    const first = deferred<{ value: Records }>();
    const second = deferred<{ value: Records }>();
    const { ctx, mirror } = setup({ loads: [first, second] });
    ctx.connect({ api: null });
    let settled = false;
    void mirror.settled().then(() => (settled = true));
    first.resolve({ value: { a: 'A' } });
    ctx.emitDocumentEvent(desynced);
    await settle();
    expect(settled).toBe(false);
    second.resolve({ value: { a: 'A2' } });
    await settle();
    expect(settled).toBe(true);
    expect(mirror.get()).toEqual({ a: 'A2' });
  });

  it('stops writing once the document instance closes', async () => {
    const handle = makeHandle('doc-1');
    const emit = (handle.events as unknown as { emit(event: unknown): void }).emit;
    interface Api {
      get(): Records;
    }
    const token = createCapabilityToken<Api>('records');
    const plugin = definePlugin({
      id: 'records',
      scope: 'document',
      token,
      create: (ctx) => {
        const mirror = ctx.mirror<Records>({
          name: 'records',
          initial: () => ({}),
          load: async () => ({ value: { a: 'A' } }),
          fold: foldRecords,
        });
        return { api: { get: mirror.get } };
      },
    });
    const kernel = createKernel({
      engine: immediateEngine({ 'doc-1': handle }),
      plugins: [plugin],
    });
    await kernel.start();
    await kernel.documents.open(bytesInput('doc-1'));
    await settle();
    const records = kernel.capability(token, 'doc-1');
    expect(records.get()).toEqual({ a: 'A' });
    const closing = kernel.documents.close('doc-1');
    emit(upserted('late', 'after close'));
    await closing;
    expect(records.get()).toEqual({ a: 'A' });
  });
});

const pageRef = (objectNumber: number): PageRef => ({ kind: 'objectNumber', objectNumber });
/** An undo brought records of a page back: the event doesn't say which, so the page is read again. */
const restored = (page = pageRef(3)) =>
  ({ type: 'annotations.restored', page, origin: origin(null) }) as unknown as DocumentEvent;

/**
 * A mirror whose every read the test answers. A page reload is answered with
 * the records the engine held when it made the read, which replace the
 * mirror's: `pageReads[n].read.resolve(records)`.
 */
async function loadedWithPageReads(
  value: Records,
  fold: (records: Records, event: DocumentEvent) => Records | ReturnType<typeof reload> = (
    records,
    event,
  ) =>
    event.type === 'annotations.restored'
      ? reload({ pages: [event.page] })
      : foldRecords(records, event),
  /** What the plugin does when the mirror tells it of a change: it may send an event at once. */
  onChanged?: (change: MirrorChange<Records>, emit: (event: DocumentEvent) => void) => void,
) {
  const loads: Deferred<{ value: Records }>[] = [];
  const pageReads: { pages: number[]; read: Deferred<Records> }[] = [];
  const ctx = createTestContext({ id: 'probe' });
  const mirror: Mirror<Records> = ctx.mirror<Records>({
    name: 'records',
    initial: () => ({}),
    load: () => {
      const read = deferred<{ value: Records }>();
      loads.push(read);
      return read.promise;
    },
    fold,
    loadPages: async (_doc, pages) => {
      const read = deferred<Records>();
      pageReads.push({ pages: pages.map((page) => page.objectNumber), read });
      const records = await read.promise;
      return () => records;
    },
    onChanged: (change) => onChanged?.(change, (event) => ctx.emitDocumentEvent(event)),
  });
  ctx.connect({ api: null });
  loads[0]!.resolve({ value });
  await settle();
  return { ctx, mirror, loads, pageReads };
}

describe('a page reload', () => {
  it('replays the events that arrived while it ran over what it read', async () => {
    const { ctx, mirror, pageReads } = await loadedWithPageReads({ a: 'A', b: 'B' });
    // Delete b, undo, redo: the engine made the undo's read before the redo, and it lands after.
    ctx.emitDocumentEvent(deleted('b'));
    ctx.emitDocumentEvent(restored());
    ctx.emitDocumentEvent(deleted('b'));
    expect(mirror.get()).toEqual({ a: 'A' });
    pageReads[0]!.read.resolve({ a: 'A', b: 'B' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ a: 'A' });
  });

  it('folds an event that arrives while it runs at once, and it holds once after it landed', async () => {
    // Every update adds a mark to its record: one that held twice would show two.
    const ctx = createTestContext({ id: 'probe' });
    const pageRead = deferred<Records>();
    const mirror: Mirror<Records> = ctx.mirror<Records>({
      name: 'records',
      initial: () => ({}),
      load: async () => ({ value: { a: 'A' } }),
      fold: (records, event) => {
        if (event.type === 'annotations.restored') return reload({ pages: [event.page] });
        const id = (event as unknown as { record?: { id: string } }).record?.id;
        return id && id in records ? { ...records, [id]: `${records[id]}+` } : records;
      },
      // The read brings the one page's records; those of other pages stay as they are.
      loadPages: async () => {
        const read = await pageRead.promise;
        return (records) => ({ ...records, ...read });
      },
    });
    ctx.connect({ api: null });
    await settle();
    ctx.emitDocumentEvent(restored());
    // A record on another page changes while page 3 is read.
    ctx.emitDocumentEvent(upserted('a', 'A'));
    expect(mirror.get()).toEqual({ a: 'A+' });
    pageRead.resolve({ b: 'B' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ a: 'A+', b: 'B' });
  });

  it('keeps the order of an event and one that is sent as soon as the mirror tells of it', async () => {
    // Whoever hears that a was updated deletes it at once: the delete arrives inside the update.
    const { ctx, mirror, pageReads } = await loadedWithPageReads(
      { a: 'A' },
      undefined,
      (change, emit) => {
        if (change.event?.type === 'annotations.updated') emit(deleted('a'));
      },
    );
    ctx.emitDocumentEvent(restored());
    ctx.emitDocumentEvent(upserted('a', 'A2'));
    expect(mirror.get()).toEqual({});
    // The engine made the read after both: a is gone in it.
    pageReads[0]!.read.resolve({ b: 'B' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ b: 'B' });
  });

  it('reads again what an event asks for once it is folded over what the read brought', async () => {
    // A record names the page it goes to. When that page is deleted, the record's own page
    // (3) is read again; a mirror that holds no such record has nothing to read.
    const pageDeleted = (objectNumber: number) =>
      ({
        type: 'pages.deleted',
        gone: objectNumber,
        origin: origin(null),
      }) as unknown as DocumentEvent;
    const { ctx, mirror, pageReads } = await loadedWithPageReads({}, (records, event) => {
      if (event.type === 'annotations.restored') return reload({ pages: [event.page] });
      const gone = (event as unknown as { gone?: number }).gone;
      return Object.values(records).includes(`to page ${gone}`)
        ? reload({ pages: [pageRef(3)] })
        : records;
    });
    // An undo brings a link to page 9 back, and page 9 is deleted while the link's page is read.
    ctx.emitDocumentEvent(restored());
    ctx.emitDocumentEvent(pageDeleted(9));
    pageReads[0]!.read.resolve({ link: 'to page 9' });
    await settle();
    // Over what the read brought, the deletion finds the link: its page is read again.
    expect(pageReads.map((each) => each.pages)).toEqual([[3], [3]]);
    pageReads[1]!.read.resolve({ link: 'to nowhere' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ link: 'to nowhere' });
  });

  it('runs alone: the pages asked for meanwhile are read after it, together', async () => {
    const { ctx, mirror, pageReads } = await loadedWithPageReads({ a: 'A' });
    ctx.emitDocumentEvent(restored(pageRef(3)));
    ctx.emitDocumentEvent(restored(pageRef(4)));
    ctx.emitDocumentEvent(restored(pageRef(5)));
    ctx.emitDocumentEvent(restored(pageRef(4)));
    await settle();
    expect(pageReads.map((each) => each.pages)).toEqual([[3]]);
    pageReads[0]!.read.resolve({ a: 'A', b: 'B' });
    await settle();
    expect(pageReads.map((each) => each.pages)).toEqual([[3], [4, 5]]);
    pageReads[1]!.read.resolve({ a: 'A', b: 'B', c: 'C' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ a: 'A', b: 'B', c: 'C' });
  });

  it('never lands after a read that started later', async () => {
    const { ctx, mirror, pageReads } = await loadedWithPageReads({ a: 'A' });
    // b was deleted. Undo, redo, undo: the engine holds b again.
    ctx.emitDocumentEvent(restored());
    ctx.emitDocumentEvent(deleted('b'));
    ctx.emitDocumentEvent(restored());
    await settle();
    // The second undo's read waits for the first one's, made before the redo.
    expect(pageReads).toHaveLength(1);
    pageReads[0]!.read.resolve({ a: 'A', b: 'B' });
    await settle();
    expect(pageReads).toHaveLength(2);
    pageReads[1]!.read.resolve({ a: 'A', b: 'B' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ a: 'A', b: 'B' });
  });

  it('is followed by the full load asked for while it ran', async () => {
    const { ctx, mirror, loads, pageReads } = await loadedWithPageReads({ a: 'A', b: 'B' });
    ctx.emitDocumentEvent(restored());
    // The document moves to new bytes, without b.
    ctx.emitDocumentEvent(versioned);
    await settle();
    expect(loads).toHaveLength(1);
    // The page as the bytes before held it.
    pageReads[0]!.read.resolve({ a: 'A', b: 'B' });
    await settle();
    expect(loads).toHaveLength(2);
    loads[1]!.resolve({ value: { a: 'A' } });
    await mirror.settled();
    expect(mirror.get()).toEqual({ a: 'A' });
  });

  it('that fails is reported, and a full load follows', async () => {
    const errors: unknown[] = [];
    const spy = vi.spyOn(console, 'error').mockImplementation((...args) => errors.push(args));
    const { ctx, mirror, loads, pageReads } = await loadedWithPageReads({ a: 'A' });
    ctx.emitDocumentEvent(restored());
    pageReads[0]!.read.reject(new Error('offline'));
    await settle();
    spy.mockRestore();
    expect(errors).toHaveLength(1);
    // The page is read with everything else: nothing is stale for good.
    expect(loads).toHaveLength(2);
    expect(mirror.getStatus()).toBe('ready');
    loads[1]!.resolve({ value: { a: 'A', b: 'B' } });
    await mirror.settled();
    expect(mirror.getStatus()).toBe('ready');
    expect(mirror.get()).toEqual({ a: 'A', b: 'B' });
  });

  it('that fails, and the full load after it: error until a full load succeeds', async () => {
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});
    const { ctx, mirror, loads, pageReads } = await loadedWithPageReads({ a: 'A' });
    ctx.emitDocumentEvent(restored());
    pageReads[0]!.read.reject(new Error('offline'));
    await settle();
    loads[1]!.reject(new Error('offline'));
    await mirror.settled();
    spy.mockRestore();
    // The page could not be read: the value is stale and says so.
    expect(mirror.get()).toEqual({ a: 'A' });
    expect(mirror.getStatus()).toBe('error');

    const refreshed = mirror.refresh();
    loads[2]!.resolve({ value: { a: 'A', b: 'B' } });
    await refreshed;
    expect(mirror.getStatus()).toBe('ready');
    expect(mirror.get()).toEqual({ a: 'A', b: 'B' });
  });

  it('asked for by a full load is not waited for by `refresh()`', async () => {
    const { ctx, mirror, loads, pageReads } = await loadedWithPageReads({ a: 'A' });
    const refreshed = mirror.refresh();
    // An undo, confirmed while the load runs: its page is read after the load.
    ctx.emitDocumentEvent(restored());
    loads[1]!.resolve({ value: { a: 'A' } });
    await refreshed;
    await settle();
    expect(pageReads).toHaveLength(1);
    let settled = false;
    void mirror.settled().then(() => (settled = true));
    await settle();
    expect(settled).toBe(false);
    pageReads[0]!.read.resolve({ a: 'A', b: 'B' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ a: 'A', b: 'B' });
  });

  it('lets a `refresh()` asked for while it runs settle when the document closes', async () => {
    const { ctx, mirror, loads, pageReads } = await loadedWithPageReads({ a: 'A' });
    ctx.emitDocumentEvent(restored());
    // The full load waits for the page reload, which never lands: the document closes first.
    let settled = 0;
    const count = () => (settled += 1);
    void mirror.refresh().then(count, count);
    void mirror.ensureLoaded().then(count, count);
    await ctx.destroy();
    // The reads answer into a closed document.
    pageReads[0]!.read.resolve({ a: 'A' });
    loads[1]?.resolve({ value: { a: 'A' } });
    await mirror.settled();
    await settle();
    expect(settled).toBe(2);
  });

  it('does not hold up `ensureLoaded()` on a loaded mirror', async () => {
    const { ctx, mirror, loads, pageReads } = await loadedWithPageReads({ a: 'A' });
    ctx.emitDocumentEvent(restored());
    await mirror.ensureLoaded();
    expect(loads).toHaveLength(1);
    pageReads[0]!.read.resolve({ a: 'A', b: 'B' });
    await mirror.settled();
    expect(mirror.get()).toEqual({ a: 'A', b: 'B' });
  });
});

describe('a full load', () => {
  it('keeps the order of the events that waited for it and one that is sent as soon as it lands', async () => {
    // Whoever hears that the load landed deletes a at once: after the update that waited.
    let reacts = false;
    const { ctx, mirror, loads } = await loadedWithPageReads(
      { a: 'A' },
      undefined,
      (change, emit) => {
        if (!reacts || change.cause !== 'load') return;
        reacts = false;
        emit(deleted('a'));
      },
    );
    const refreshed = mirror.refresh();
    ctx.emitDocumentEvent(upserted('a', 'A2'));
    reacts = true;
    // The engine made the load before the update.
    loads[1]!.resolve({ value: { a: 'A' } });
    await refreshed;
    await mirror.settled();
    expect(mirror.get()).toEqual({});
  });
});
