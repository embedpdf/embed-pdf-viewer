/**
 * An ordinary open has no tracker. When an app opts in but has not yet
 * used the sync, a tracking failure disables it. The write continues
 * and `doc.sync` explains why tracking stopped.
 * Once the sync is used, the same failure refuses the write: a write whose
 * records can't be kept must not stand.
 *
 * And every engine call is answered with the queue's own promise, so the
 * sync adds no turn to any answer.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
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
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import { LocalSyncTable, noticingSyncChanges } from '../src/document/LocalDocumentSync';
import type { WorkerResultPayload } from '../src/worker/protocol';
import type { JobQueue } from '../src/worker/WorkerQueue';
import { pagesWrittenBy } from '../../services/src/features/sync/internal/pagesWrittenBy';
import { readPageKeys } from '../../services/src/features/sync/internal/readPageKeys';
import { listed, syncFile } from './helpers/syncNetwork';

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
    { kind: 'bytes', id: `sync-never-used-${label}-${++copies}`, bytes: original.slice() },
    { sync: true, scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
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

/** Found without `doc.sync`: a lookup there is a use of the sync. */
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

const GIVEN_UP = { code: 'Unknown', details: { reason: 'sync-unavailable' } };

describe('choosing whether to track when opening a local document', () => {
  test.each([undefined, false])(
    'sync %s skips key scans and preserves editing and undo',
    async (sync) => {
      const doc = await engine.open(
        { kind: 'bytes', id: `without-sync-${++copies}`, bytes: original.slice() },
        { scope: ['*'], ...(sync === undefined ? {} : { sync }) },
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
        expect(() => doc.sync.onChange(() => {})).toThrow(expect.objectContaining(disabled));
        await expect(doc.with({}).sync.snapshot()).rejects.toMatchObject(disabled);
        expect(readPageKeys).not.toHaveBeenCalled();
      } finally {
        await doc.close();
      }
    },
  );

  test('the original open choice applies to every handle, including after a queued open', async () => {
    const options = { sync: true, scope: ['*'] };
    const opening = engine.open(
      { kind: 'bytes', id: `sync-queued-${++copies}`, bytes: original.slice() },
      options,
    );
    options.sync = false;
    const doc = await opening;
    try {
      await doc.with({}).page(pageRef).annotations.create(circle('early'));
      expect((await doc.sync.snapshot()).records[0]?.data?.contents).toBe('early');
    } finally {
      await doc.close();
    }
  });
});

describe('an opted-in document before its first sync call', () => {
  test('a write goes on when the keys of its page cannot be read, and doc.sync says why it cannot be used', async () => {
    const doc = await openCopy('unreadable');
    failNextKeyRead();
    const { annotation: made } = await doc.page(pageRef).annotations.create(circle('made'));
    expect(vi.mocked(readPageKeys)).toHaveBeenCalledTimes(1);
    expect(await contentsOf(doc)).toContain('made');

    // The document goes on as one that keeps no sync: write, delete, undo, redo.
    await doc.page(pageRef).annotations.update(made.ref, { contents: 'changed' });
    const removed = await doc.page(pageRef).annotations.delete(made.ref);
    expect(await contentsOf(doc)).not.toContain('changed');
    const undone = await doc.apply({ undoOf: removed.meta.opId });
    expect(await contentsOf(doc)).toContain('changed');
    await doc.apply({ undoOf: undone.meta.opId });
    expect(await contentsOf(doc)).not.toContain('changed');
    // No page's keys were read again: the sync is let go.
    expect(vi.mocked(readPageKeys)).toHaveBeenCalledTimes(1);

    // Every call of `doc.sync` is refused, with what failed.
    const refusal = {
      ...GIVEN_UP,
      message: expect.stringContaining('the keys of this page cannot be read'),
    };
    await expect(doc.sync.snapshot()).rejects.toMatchObject(refusal);
    await expect(doc.sync.keyOf(made.ref)).rejects.toMatchObject(refusal);
    await expect(
      doc.sync.apply({ base: await doc.version(), records: [], resources: {} }),
    ).rejects.toMatchObject(refusal);

    // A handler waits for records that can't be made: the write is refused.
    const sent: SyncChange[] = [];
    const stop = doc.sync.onChange((change) => {
      sent.push(change);
    });
    await expect(doc.page(pageRef).annotations.create(circle('heard'))).rejects.toMatchObject(
      refusal,
    );
    expect(await contentsOf(doc)).not.toContain('heard');
    // With no handler, a write runs again.
    stop();
    await doc.page(pageRef).annotations.create(circle('unheard'));
    expect(await contentsOf(doc)).toContain('unheard');
    await settled();
    expect(sent).toEqual([]);
    await doc.close();
  });

  test('a write whose kind names too few pages goes on', async () => {
    const doc = await openCopy('too-few-pages');
    const note = await find(doc, (annotation) => annotation.nm === 'file-note');
    nameNoPagesOnce();
    await doc.page(pageRef).annotations.update(note, { contents: 'changed' });
    expect(await contentsOf(doc)).toContain('changed');
    // The page's keys can't be read once the write has changed it.
    expect(vi.mocked(readPageKeys)).not.toHaveBeenCalled();
    await expect(doc.sync.snapshot()).rejects.toMatchObject({
      ...GIVEN_UP,
      message: expect.stringContaining('were not read before this write'),
    });
    await doc.close();
  });

  test('a delete whose kind names too few pages goes on, and so does its undo', async () => {
    const doc = await openCopy('too-few-pages-delete');
    const note = await find(doc, (annotation) => annotation.nm === 'file-note');
    nameNoPagesOnce();
    // The note goes with its popup and its reply.
    const removed = await doc.page(pageRef).annotations.delete(note);
    expect(await contentsOf(doc)).not.toContain('note');
    await doc.apply({ undoOf: removed.meta.opId });
    expect(await contentsOf(doc)).toEqual(expect.arrayContaining(['note', 'reply']));
    await expect(doc.sync.snapshot()).rejects.toMatchObject(GIVEN_UP);
    await doc.close();
  });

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
    doc.sync.onChange((change) => {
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
    const queue: JobQueue = { enqueue: () => answer as never };
    const table = new LocalSyncTable(new EventHub());
    const noticing = noticingSyncChanges(queue, table);
    expect(noticing.enqueue({ buildPack: request })).toBe(answer);
    table.close();
  });

  test('the sync hears an answer before the caller that asked for it', async () => {
    const order: string[] = [];
    const payload = { tag: 'close' } as unknown as WorkerResultPayload;
    const queue: JobQueue = { enqueue: () => AbortablePromise.resolveValue(payload) as never };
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
    const queue: JobQueue = { enqueue: () => AbortablePromise.rejectReason(refusal) as never };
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
