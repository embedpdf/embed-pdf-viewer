/**
 * Local sync is chosen at open. Every tracked write commits with its
 * records, even before a listener subscribes. Queue timing stays intact.
 */
import {
  AbortablePromise,
  EventHub,
  wirePack,
  type Annotation,
  type AnnotationRef,
  type PageRef,
  type SyncChange,
  type WorkerJobRequest,
} from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, beforeEach, describe, expect, expectTypeOf, test, vi } from 'vitest';

import { clientSync, refuse } from './helpers/syncHandles';
import { LocalSyncTable, noticingSyncChanges } from '../src/document/LocalDocumentSync';
import {
  createLocalEngine,
  parseSyncSnapshot,
  stringifySyncSnapshot,
  type LocalDocumentHandle,
  type LocalEngine,
} from '../src/index';
import { listed, syncFile } from './helpers/syncNetwork';
import { pagesWrittenBy } from '../../services/src/features/sync/internal/pagesWrittenBy';
import { readPageKeys } from '../../services/src/features/sync/internal/readPageKeys';
import type { WorkerResultPayload } from '../src/worker/protocol';
import type { JobQueue } from '../src/worker/WorkerQueue';

// The two steps a write takes before it runs: the same functions, watched,
// so a test can make one fail.
vi.mock('../../services/src/features/sync/internal/pagesWrittenBy', async (importOriginal) => {
  const original =
    await importOriginal<
      typeof import('../../services/src/features/sync/internal/pagesWrittenBy')
    >();
  return { pagesWrittenBy: vi.fn(original.pagesWrittenBy) };
});
vi.mock('../../services/src/features/sync/internal/readPageKeys', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../services/src/features/sync/internal/readPageKeys')>();
  return { readPageKeys: vi.fn(original.readPageKeys) };
});

let engine: LocalEngine;
let original: Uint8Array;
let pageRef: PageRef;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  ({ bytes: original, page: pageRef } = await syncFile(engine));
});

afterAll(async () => {
  await engine.destroy();
});

beforeEach(() => {
  vi.mocked(readPageKeys).mockClear();
  vi.mocked(pagesWrittenBy).mockClear();
});

let copies = 0;

/** A copy of the file, as an app opens it from its bytes. */
function openCopy(label: string): Promise<LocalDocumentHandle> {
  return engine.open(
    { kind: 'bytes', id: `sync-opt-in-${label}-${++copies}`, bytes: original.slice() },
    { sync: 'client' as const, scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
  );
}

/** The next read of a page's keys fails, as on a page the engine can't read them from. */
function failNextKeyRead(): void {
  vi.mocked(readPageKeys).mockImplementationOnce(() => {
    throw new Error('the keys of this page cannot be read');
  });
}

/** The next write names none of the pages it changes, as a write kind listed wrongly would. */
function nameNoPagesOnce(): void {
  vi.mocked(pagesWrittenBy).mockImplementationOnce(() => []);
}

/** Read the PDF before any sync lookup. */
async function find(
  doc: LocalDocumentHandle,
  test: (annotation: Annotation) => boolean,
): Promise<AnnotationRef> {
  const found = (await listed(doc, pageRef)).find(test);
  if (!found) throw new Error('the file lacks an annotation the test names');
  return found.ref;
}

const circle = (contents: string) => ({
  subtype: 'circle' as const,
  rect: { x: 200, y: 60, width: 40, height: 40 },
  contents,
});

const contentsOf = async (doc: LocalDocumentHandle): Promise<(string | null)[]> =>
  (await listed(doc, pageRef)).map((annotation) => annotation.contents);

/** After a write: what was queued to run once its events were published has run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

describe('choosing whether to track when opening a local document', () => {
  test.each([true, false, 'peer', '', 1])(
    'invalid sync option %s fails before opening',
    async (sync) => {
      await expect(
        engine.open({ kind: 'bytes', bytes: original.slice() }, { sync: sync as 'client' }),
      ).rejects.toMatchObject({ code: 'InvalidArg' });
    },
  );

  test('a literal order is available inside a named function and across views', async () => {
    const input = () => ({ kind: 'bytes' as const, bytes: original.slice() });
    const server = await engine.open(input(), { sync: 'server', scope: ['*'] });
    const client = await engine.open(input(), { sync: 'client', scope: ['*'] });
    try {
      async function pending() {
        return server.with({ view: 'other' }).sync.pending();
      }
      expect(await pending()).toEqual([]);
      const stop = client.with({}).sync.onChange(() => {});
      stop();
      expectTypeOf(server.sync.order).toEqualTypeOf<'server'>();
      expectTypeOf(client.sync.order).toEqualTypeOf<'client'>();
    } finally {
      await server.close();
      await client.close();
    }
  });

  test.each(['client', 'server'] as const)(
    'apply points callers to parseSyncSnapshot for snapshot JSON in %s order',
    async (sync) => {
      const doc = await engine.open(
        { kind: 'bytes', bytes: original.slice() },
        { sync, scope: ['*'] },
      );
      try {
        const snapshot = await doc.sync.snapshot();
        const text = stringifySyncSnapshot(snapshot);
        await expect(doc.sync.apply(JSON.parse(text))).rejects.toMatchObject({
          code: 'InvalidArg',
          message: 'sync snapshot: use parseSyncSnapshot(text) before calling apply()',
        });
        await doc.sync.apply(await parseSyncSnapshot(text));
        expect(await doc.sync.snapshot()).toEqual(snapshot);
      } finally {
        await doc.close();
      }
    },
  );

  test('omitting sync skips key scans and preserves editing and undo', async () => {
    const doc = await engine.open(
      { kind: 'bytes', id: `without-sync-${++copies}`, bytes: original.slice() },
      { scope: ['*'] },
    );
    try {
      const { annotation } = await doc.page(pageRef).annotations.create(circle('local'));
      const deletion = await doc.page(pageRef).annotations.delete(annotation.ref);
      await doc.apply({ undoOf: deletion.meta.opId });
      expect(await contentsOf(doc)).toContain('local');
      expect(pagesWrittenBy).not.toHaveBeenCalled();
      expect(readPageKeys).not.toHaveBeenCalled();
      const disabled = { code: 'Conflict', details: { reason: 'sync-disabled' } };
      const snapshot = { base: await doc.version(), records: [], resources: {} };
      await expect(doc.sync.snapshot()).rejects.toMatchObject(disabled);
      await expect(doc.sync.apply(snapshot)).rejects.toMatchObject(disabled);
      await expect(doc.sync.keyOf(annotation.ref)).rejects.toMatchObject(disabled);
      await expect(
        doc.sync.refOf({ kind: 'named', page: pageRef, name: 'local' }),
      ).rejects.toMatchObject(disabled);
      expectTypeOf(doc.sync.order).toEqualTypeOf<null>();
      expect(doc.sync.order).toBeNull();
      expect(() => Reflect.get(doc.sync, 'onChange').call(doc.sync, () => {})).toThrow(
        expect.objectContaining(disabled),
      );
      await expect(doc.with({}).sync.snapshot()).rejects.toMatchObject(disabled);
      expect(readPageKeys).not.toHaveBeenCalled();
    } finally {
      await doc.close();
    }
  });

  test.each([null, 'client', 'server'] as const)(
    'JavaScript calls outside the chosen order (%s) report a sync conflict',
    async (order) => {
      const doc = await engine.open(
        { kind: 'bytes', bytes: original.slice() },
        { sync: order, scope: ['*'] },
      );
      try {
        const sync = doc.with({}).sync;
        expect(sync.order).toBe(order);
        const conflict = (expected: 'client' | 'server') =>
          expect.objectContaining({
            code: 'Conflict',
            details:
              order === null
                ? { reason: 'sync-disabled' }
                : { reason: 'wrong-sync-order', expected, actual: order },
          });
        if (order !== 'client') {
          expect(() => Reflect.get(sync, 'onChange').call(sync, () => {})).toThrow(
            conflict('client'),
          );
        }
        if (order !== 'server') {
          expect(() => Reflect.get(sync, 'onPending').call(sync, () => {})).toThrow(
            conflict('server'),
          );
          await expect(Reflect.get(sync, 'pending').call(sync)).rejects.toEqual(conflict('server'));
          await expect(Reflect.get(sync, 'answer').call(sync, {})).rejects.toEqual(
            conflict('server'),
          );
        }
        if (order === null) expect(readPageKeys).not.toHaveBeenCalled();
      } finally {
        await doc.close();
      }
    },
  );

  test('the original open choice applies to every handle, including after a queued open', async () => {
    const options = { sync: 'client' as 'client' | 'server', scope: ['*'] };
    const opening = engine.open(
      { kind: 'bytes', id: `sync-queued-${++copies}`, bytes: original.slice() },
      options,
    );
    options.sync = 'server';
    const doc = await opening;
    try {
      expect(doc.with({}).sync.order).toBe('client');
      await doc.with({}).page(pageRef).annotations.create(circle('early'));
      expect((await doc.sync.snapshot()).records[0]?.data?.contents).toBe('early');
    } finally {
      await doc.close();
    }
  });
});

describe('an opted-in document before its first sync call', () => {
  test('server ordering retries an injected read failure without queuing a partial write', async () => {
    const doc = await engine.open(
      { kind: 'bytes', bytes: original.slice() },
      { scope: ['*'], sync: 'server' },
    );
    try {
      const sync = doc.sync;
      const wake = vi.fn();
      sync.onPending(wake);
      failNextKeyRead();
      await expect(doc.page(pageRef).annotations.create(circle('refused'))).rejects.toThrow(
        'cannot be read',
      );
      expect(await sync.pending()).toEqual([]);
      expect(wake).not.toHaveBeenCalled();
      await doc.page(pageRef).annotations.create(circle('retry'));
      expect(wake).toHaveBeenCalledTimes(1);
      await sync.answer(refuse((await sync.pending())[0]!));
      expect(await contentsOf(doc)).not.toContain('refused');
    } finally {
      await doc.close();
    }
  });

  test('a failed key read rejects the first write and the same document can retry', async () => {
    const doc = await openCopy('unreadable');
    try {
      const page = doc.page(pageRef);
      failNextKeyRead();
      await expect(page.annotations.create(circle('refused'))).rejects.toThrow(
        'the keys of this page cannot be read',
      );
      expect(await contentsOf(doc)).not.toContain('refused');
      expect((await doc.sync.snapshot()).records).toEqual([]);

      const { annotation } = await page.annotations.create(circle('retry'));
      expect(readPageKeys).toHaveBeenCalledTimes(2);
      const key = await doc.sync.keyOf(annotation.ref);
      expect(key).not.toBeNull();
      expect((await doc.sync.snapshot()).records).toMatchObject([
        { key, rev: { n: 1 }, data: { contents: 'retry' } },
      ]);
    } finally {
      await doc.close();
    }
  });

  test.each(['update', 'delete'] as const)(
    'a failure collecting records rolls back a first %s and its linked annotations',
    async (operation) => {
      const doc = await openCopy('rollback-' + operation);
      try {
        const note = await find(doc, (annotation) => annotation.nm === 'file-note');
        const before = await listed(doc, pageRef);
        const page = doc.page(pageRef);
        nameNoPagesOnce();
        const write =
          operation === 'update'
            ? page.annotations.update(note, { contents: 'changed' })
            : page.annotations.delete(note);
        await expect(write).rejects.toThrow('were not read before this write');
        expect(readPageKeys).not.toHaveBeenCalled();
        expect(await listed(doc, pageRef)).toEqual(before);
        expect((await doc.sync.snapshot()).records).toEqual([]);

        const changed = await page.annotations.update(note, { contents: 'retry' });
        expect((await doc.sync.snapshot()).records).toMatchObject([
          { rev: { n: 1 }, data: { contents: 'retry' } },
        ]);
        await doc.apply({ undoOf: changed.meta.opId });
        expect(await listed(doc, pageRef)).toEqual(before);
      } finally {
        await doc.close();
      }
    },
  );

  test('a cancelled write stays cancelled, and the sync stays', async () => {
    const doc = await openCopy('cancelled');
    const write = doc.page(pageRef).annotations.create(circle('cancelled'));
    write.abort();
    await expect(write).rejects.toMatchObject({ name: 'AbortError' });
    await doc.page(pageRef).annotations.create(circle('made'));
    expect((await doc.sync.snapshot()).records).toHaveLength(1);
    await doc.close();
  });
});

describe('a document whose sync is used', () => {
  test('with a handler from before the write: the failure refuses the write, and the sync goes on', async () => {
    const doc = await openCopy('handler');
    const sent: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      sent.push(change);
    });
    failNextKeyRead();
    await expect(doc.page(pageRef).annotations.create(circle('refused'))).rejects.toThrow(
      'the keys of this page cannot be read',
    );
    expect(await contentsOf(doc)).not.toContain('refused');

    await doc.page(pageRef).annotations.create(circle('made'));
    await settled();
    expect(sent.map((change) => change.records.map((record) => record.data?.contents))).toEqual([
      ['made'],
    ]);
    expect((await doc.sync.snapshot()).records).toHaveLength(1);
    await doc.close();
  });

  test('after a snapshot, with no handler: the failure refuses the write too', async () => {
    const doc = await openCopy('snapshot');
    expect((await doc.sync.snapshot()).records).toEqual([]);
    failNextKeyRead();
    await expect(doc.page(pageRef).annotations.create(circle('refused'))).rejects.toThrow(
      'the keys of this page cannot be read',
    );
    expect(await contentsOf(doc)).not.toContain('refused');
    await doc.page(pageRef).annotations.create(circle('made'));
    expect((await doc.sync.snapshot()).records).toHaveLength(1);
    await doc.close();
  });
});

describe('an engine call', () => {
  const request = (jobId: number) =>
    wirePack({
      kind: 'close',
      effect: 'close',
      jobId,
      docId: 'doc',
    } as unknown as WorkerJobRequest);

  test("is answered with the queue's own promise: the sync adds no turn to it", () => {
    const answer = AbortablePromise.resolveValue({
      tag: 'close',
    } as unknown as WorkerResultPayload);
    const queue = { enqueue: () => answer as never } as unknown as JobQueue;
    const table = new LocalSyncTable(new EventHub());
    const noticing = noticingSyncChanges(queue, table);
    expect(noticing.enqueue({ buildPack: request })).toBe(answer);
    table.close();
  });

  test('the sync hears an answer before the caller that asked for it', async () => {
    const order: string[] = [];
    const payload = { tag: 'close' } as unknown as WorkerResultPayload;
    const queue = {
      enqueue: () => AbortablePromise.resolveValue(payload) as never,
    } as unknown as JobQueue;
    const table = new LocalSyncTable(new EventHub());
    vi.spyOn(table, 'notice').mockImplementation(() => {
      order.push('sync');
    });
    const asked = noticingSyncChanges(queue, table).enqueue({ buildPack: request });
    await asked.then(() => order.push('caller'));
    expect(order).toEqual(['sync', 'caller']);
    table.close();
  });

  test('a refused call is refused once: the sync leaves no rejection of its own', async () => {
    const refusal = new Error('refused');
    const queue = {
      enqueue: () => AbortablePromise.rejectReason(refusal) as never,
    } as unknown as JobQueue;
    const table = new LocalSyncTable(new EventHub());
    const unhandled = vi.fn();
    process.on('unhandledRejection', unhandled);
    try {
      await expect(noticingSyncChanges(queue, table).enqueue({ buildPack: request })).rejects.toBe(
        refusal,
      );
      await settled();
      expect(unhandled).not.toHaveBeenCalled();
    } finally {
      process.off('unhandledRejection', unhandled);
      table.close();
    }
  });
});
