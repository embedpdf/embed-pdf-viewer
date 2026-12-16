/**
 * A document tracking from open needs the same records before and after the
 * first listener. A handler gets the writes asked for while it listens: from
 * the moment it joined to the moment it stopped, or the document closed.
 *
 * A failing random run names its seed: `SYNC_REAL_SEED=<seed>` runs that
 * one again, `SYNC_REAL_RUNS=<count>` runs a batch of new ones.
 */
import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  EventHub,
  encodeSyncKey,
  type PageRef,
  type SyncChange,
  type SyncRecord,
  type SyncSnapshot,
  type SyncWriteFacts,
} from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test, vi } from 'vitest';

import { clientSync, serverSync } from './helpers/syncHandles';
import { RawAnnotationReader } from '../../services/src/features/annotations/RawAnnotationReader';
import { LocalSyncTable } from '../src/document/LocalDocumentSync';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import {
  Random,
  annotationsByKey,
  expectVisibleRecords,
  keyText,
  listed,
  randomEdit,
  shownAt,
  syncFile,
  tinyPng,
} from './helpers/syncNetwork';
import type { WorkerResultPayload } from '../src/worker/protocol';

const FIXED_SEEDS = [1, 2, 3, 4];

function seedsToRun(): number[] {
  const one = process.env.SYNC_REAL_SEED;
  if (one) return [Number(one)];
  const runs = Number(process.env.SYNC_REAL_RUNS ?? 0);
  const batch = Array.from({ length: runs }, () => Math.floor(Math.random() * 2 ** 31));
  return [...FIXED_SEEDS, ...batch];
}

let engine: LocalEngine;
/** The document with no listener runs on a separate engine. */
let second: LocalEngine;
let original: Uint8Array;
let pageRef: PageRef;
let NOTE: string;
let NOTE_POPUP: string;
let REPLY: string;
let SQUARE: string;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  second = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  ({ bytes: original, page: pageRef, NOTE, NOTE_POPUP, REPLY, SQUARE } = await syncFile(engine));
});

afterAll(async () => {
  await engine.destroy();
  await second.destroy();
});

let copies = 0;
async function openCopy(label: string, on: LocalEngine = engine): Promise<LocalDocumentHandle> {
  return on.open(
    { kind: 'bytes', id: `sync-listener-timing-${label}-${++copies}`, bytes: original.slice() },
    { sync: 'client' as const, scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
  );
}

/** After a write: what was queued to run once its events were published has run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

async function refAt(doc: LocalDocumentHandle, key: string) {
  for (const annotation of (await doc.page(pageRef).annotations.list()).annotations) {
    if ((await keyText(doc, annotation.ref)) === key) return annotation.ref;
  }
  throw new Error(`nothing shows under ${key}`);
}

const contentsOf = (changes: readonly SyncChange[]) =>
  changes.map((change) => change.records.map((record) => record.data?.contents ?? null));

describe('tracking from open', () => {
  test('snapshots read committed records without scanning the PDF, before or after a listener', async () => {
    const doc = await openCopy('quiet');
    const page = doc.page(pageRef);
    const square = await refAt(doc, SQUARE);
    await page.annotations.update(square, { contents: 'one' });
    const read = vi.spyOn(RawAnnotationReader.prototype, 'listOne');
    try {
      const { annotation: parent } = await page.annotations.create({
        subtype: 'text',
        rect: iconRect(100, 100),
      });
      await page.annotations.create({
        subtype: 'text',
        rect: iconRect(100, 120),
        reply: { to: parent.ref },
      });
      const first = await doc.sync.snapshot();
      expect(first.records).toHaveLength(3);
      expect(read).not.toHaveBeenCalled();
      clientSync(doc).onChange(() => {})();
      await page.annotations.update(square, { contents: 'two' });
      read.mockClear();
      const later = await doc.sync.snapshot();
      expect(
        later.records.find((record) => record.data?.subtype === 'square')?.data?.contents,
      ).toBe('two');
      expect(read).not.toHaveBeenCalled();
    } finally {
      read.mockRestore();
      await doc.close();
    }
  });

  test('the application cannot mutate the store through a result, event or snapshot', async () => {
    const source = await openCopy('source-owned');
    const peer = await openCopy('peer-owned');
    try {
      const events: SyncChange[] = [];
      clientSync(source).onChange((change) => {
        events.push(change);
      });
      const created = await source.page(pageRef).annotations.create({
        subtype: 'text',
        rect: iconRect(10, 10),
        contents: 'original',
      });
      await settled();
      const expected = await source.sync.snapshot();
      const payload = await source.sync.snapshot();
      const result = await peer.sync.apply(payload);
      const key = expected.records[0]!.key;
      const ref = structuredClone(await peer.sync.refOf(key));
      const returnedKey = await source.sync.keyOf(created.annotation.ref);
      Object.assign(returnedKey!, { name: 'lookup' });
      Object.assign((await peer.sync.refOf(key))!, { objectNumber: -1 });
      Object.assign(events[0]!.records[0]!.key, { name: 'event' });
      Object.assign(payload.records[0]!.key, { name: 'input' });
      expect(await source.sync.keyOf(created.annotation.ref)).toEqual(key);
      expect(await peer.sync.refOf(key)).toEqual(ref);
      expect(await peer.sync.keyOf(ref!)).toEqual(key);
      Object.assign(created.annotation, { contents: 'caller' });
      Object.assign(events[0]!.records[0]!.data!, { contents: 'event' });
      Object.assign(payload.records[0]!.data!, { contents: 'payload' });
      Object.assign(result.applied[0]!.rev, { n: 1000 });
      expect(await source.sync.snapshot()).toEqual(expected);
      await source.page(pageRef).annotations.update(created.annotation.ref, { contents: 'next' });
      await settled();
      Object.assign(events[1]!.records[0]!.key, { name: 'updated' });
      expect(await source.sync.keyOf(created.annotation.ref)).toEqual(key);
      expect(await peer.sync.snapshot()).toEqual(expected);
      expect(
        (await listed(peer, pageRef)).some((annotation) => annotation.contents === 'original'),
      ).toBe(true);
    } finally {
      await source.close();
      await peer.close();
    }
  });

  test('a delete and undo before the first listener preserve the reply and popup records', async () => {
    const quiet = await openCopy('records');
    const page = quiet.page(pageRef);
    const { annotation: circle } = await page.annotations.create({
      subtype: 'circle',
      rect: { x: 200, y: 200, width: 30, height: 30 },
    });
    expect((await quiet.sync.snapshot()).records).toHaveLength(1);
    const { annotation: comment } = await page.annotations.create({
      subtype: 'text',
      rect: iconRect(100, 100),
      contents: 'comment',
    });
    expect((await quiet.sync.snapshot()).records).toHaveLength(2);
    await page.annotations.create({
      subtype: 'text',
      rect: iconRect(100, 100),
      contents: 'reply',
      reply: { to: comment.ref },
    });
    await page.annotations.create({
      subtype: 'popup',
      rect: { x: 130, y: 100, width: 120, height: 60 },
      parent: comment.ref,
    });
    const removed = await page.annotations.delete(circle.ref);
    await quiet.apply({ undoOf: removed.meta.opId });
    expect((await quiet.sync.snapshot()).records).toHaveLength(4);
    await quiet.close();
  });

  test("a delete before the first sync call keeps what went with it: a record that stands over the delete brings the file's reply and popup back", async () => {
    const quiet = await openCopy('deleted-note');
    const source = await openCopy('deleted-note-source');
    await quiet.page(pageRef).annotations.delete(await refAt(quiet, NOTE));
    expect(await shownAt(quiet, pageRef, REPLY)).toBeNull();
    // Two changes: n = 2 stands over the delete's n = 1.
    for (const contents of ['later', 'later still']) {
      await source.page(pageRef).annotations.update(await refAt(source, NOTE), { contents });
    }
    const result = await quiet.sync.apply(await source.sync.snapshot());
    expect(result.applied.map((record) => encodeSyncKey(record.key))).toEqual([NOTE]);
    expect(await shownAt(quiet, pageRef, NOTE)).toMatchObject({ contents: 'later still' });
    expect(await shownAt(quiet, pageRef, REPLY)).toMatchObject({
      contents: 'reply',
      reply: { to: { key: NOTE } },
    });
    expect(await shownAt(quiet, pageRef, NOTE_POPUP)).toMatchObject({ parent: { key: NOTE } });
    expect(await annotationsByKey(quiet, pageRef)).toEqual(await annotationsByKey(source, pageRef));
    await quiet.close();
    await source.close();
  });
});

describe('doc.sync: what a handler gets', () => {
  test('each write asked for after onChange returned; one asked for before, still running, is not sent, and the snapshot has it', async () => {
    const doc = await openCopy('asked-before');
    const page = doc.page(pageRef);
    const square = await refAt(doc, SQUARE);
    // Asked for before the handler, and still running when it is added.
    const before = page.annotations.create({
      subtype: 'circle',
      rect: { x: 200, y: 200, width: 30, height: 30 },
      contents: 'asked before',
    });
    const got: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const after = page.annotations.update(square, { contents: 'asked after' });
    const { annotation: circle } = await before;
    await after;
    await settled();
    expect(contentsOf(got)).toEqual([['asked after']]);
    const { records } = await doc.sync.snapshot();
    expect(records.map((record) => [encodeSyncKey(record.key), record.data?.contents])).toEqual([
      [await keyText(doc, circle.ref), 'asked before'],
      [SQUARE, 'asked after'],
    ]);
    await doc.close();
  });

  test('a handler added later gets the writes asked for from then on; one added before gets them all', async () => {
    const doc = await openCopy('two-handlers');
    const square = await refAt(doc, SQUARE);
    const first: SyncChange[] = [];
    const later: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      first.push(change);
    });
    const one = doc.page(pageRef).annotations.update(square, { contents: 'one' });
    clientSync(doc).onChange((change) => {
      later.push(change);
    });
    const two = doc.page(pageRef).annotations.update(square, { contents: 'two' });
    await one;
    await two;
    await settled();
    expect(contentsOf(first)).toEqual([['one'], ['two']]);
    expect(contentsOf(later)).toEqual([['two']]);
    await doc.close();
  });
});

describe.each(['wasm', 'native'] as const)('doc.sync on %s: where a handler ends', (prefer) => {
  let own: LocalEngine;

  beforeAll(async () => {
    own = await createLocalEngine({ runtime: { prefer } });
  });

  afterAll(async () => {
    await own.destroy();
  });

  const circle = (contents: string) => ({
    subtype: 'circle' as const,
    rect: { x: 200, y: 200, width: 30, height: 30 },
    contents,
  });

  test('a write still running when its handler stops is sent to it; one asked for after is not', async () => {
    const doc = await openCopy('stopped', own);
    const page = doc.page(pageRef);
    const square = await refAt(doc, SQUARE);
    const got: SyncChange[] = [];
    const stop = clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const running = page.annotations.update(square, { contents: 'asked before stop' });
    stop();
    const after = page.annotations.update(square, { contents: 'asked after stop' });
    await running;
    await after;
    await settled();
    expect(contentsOf(got)).toEqual([['asked before stop']]);
    await doc.close();
  });

  test('every write still running when the handler stops is sent, in the order asked for', async () => {
    const doc = await openCopy('stopped-five', own);
    const page = doc.page(pageRef);
    const got: SyncChange[] = [];
    const stop = clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const names = ['one', 'two', 'three', 'four', 'five'];
    const running = names.map((name) => page.annotations.create(circle(name)));
    stop();
    await Promise.all(running);
    await settled();
    expect(contentsOf(got)).toEqual(names.map((name) => [name]));
    await doc.close();
  });

  test('a handler that takes over gets the writes asked for from then on: each write goes to one of them', async () => {
    const doc = await openCopy('hand-over', own);
    const page = doc.page(pageRef);
    const square = await refAt(doc, SQUARE);
    const first: SyncChange[] = [];
    const next: SyncChange[] = [];
    const stop = clientSync(doc).onChange((change) => {
      first.push(change);
    });
    const one = page.annotations.update(square, { contents: 'one' });
    stop();
    clientSync(doc).onChange((change) => {
      next.push(change);
    });
    const two = page.annotations.update(square, { contents: 'two' });
    await one;
    await two;
    await settled();
    expect(contentsOf(first)).toEqual([['one']]);
    expect(contentsOf(next)).toEqual([['two']]);
    await doc.close();
  });

  test('the same function, stopped and added again, gets a running write once', async () => {
    const doc = await openCopy('added-again', own);
    const page = doc.page(pageRef);
    const square = await refAt(doc, SQUARE);
    const got: SyncChange[] = [];
    const handler = (change: SyncChange) => {
      got.push(change);
    };
    const stop = clientSync(doc).onChange(handler);
    const running = page.annotations.update(square, { contents: 'running' });
    stop();
    clientSync(doc).onChange(handler);
    await running;
    await settled();
    expect(contentsOf(got)).toEqual([['running']]);
    await doc.close();
  });

  test('a write is sent before its own promise resolves', async () => {
    const doc = await openCopy('before-answer', own);
    const page = doc.page(pageRef);
    const got: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const { annotation } = await page.annotations.create(circle('created'));
    expect(got).toHaveLength(1);
    await page.annotations.update(annotation.ref, { contents: 'updated' });
    expect(got).toHaveLength(2);
    const removed = await page.annotations.delete(annotation.ref);
    expect(got).toHaveLength(3);
    await doc.apply({ undoOf: removed.meta.opId });
    expect(got).toHaveLength(4);
    await doc.close();
  });

  test('close() hands over a write still running before it resolves', async () => {
    const doc = await openCopy('closing', own);
    const got: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const running = doc.page(pageRef).annotations.create(circle('asked before close'));
    await doc.close();
    expect(contentsOf(got)).toEqual([['asked before close']]);
    await expect(running).resolves.toMatchObject({
      annotation: { contents: 'asked before close' },
    });
  });

  test('close() hands over every write still running, in the order asked for', async () => {
    const doc = await openCopy('closing-five', own);
    const page = doc.page(pageRef);
    const got: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const names = ['one', 'two', 'three', 'four', 'five'];
    const running = names.map((name) => page.annotations.create(circle(name)));
    await doc.close();
    expect(contentsOf(got)).toEqual(names.map((name) => [name]));
    await Promise.all(running);
  });

  test('a second close() resolves after the write is handed over, as the first does', async () => {
    const doc = await openCopy('closing-twice', own);
    const got: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const running = doc.page(pageRef).annotations.create(circle('asked before both'));
    const first = doc.close();
    await doc.close();
    expect(contentsOf(got)).toEqual([['asked before both']]);
    await first;
    await running;
  });

  test('a close() no longer waited for still closes, and hands the running write over', async () => {
    const doc = await openCopy('closing-cancelled', own);
    const got: SyncChange[] = [];
    clientSync(doc).onChange((change) => {
      got.push(change);
    });
    const running = doc.page(pageRef).annotations.create(circle('asked before the cancel'));
    const closing = doc.close();
    closing.abort(new Error('stopped waiting'));
    await expect(closing).rejects.toThrow('stopped waiting');
    await expect(running).resolves.toMatchObject({
      annotation: { contents: 'asked before the cancel' },
    });
    // The close went on: a later call joins it, and resolves after the handler has the write.
    await doc.close();
    expect(contentsOf(got)).toEqual([['asked before the cancel']]);
    await expect(doc.pages.list()).rejects.toMatchObject({ code: 'DocNotOpen' });
  });

  test('close() does not wait for what a handler returns', async () => {
    const doc = await openCopy('slow-handler', own);
    let finish!: () => void;
    const sending = new Promise<void>((done) => {
      finish = done;
    });
    let sent = false;
    clientSync(doc).onChange(async () => {
      await sending;
      sent = true;
    });
    await doc.page(pageRef).annotations.create(circle('slow'));
    await doc.close();
    expect(sent).toBe(false);
    finish();
    await settled();
    expect(sent).toBe(true);
  });

  test('a stop called again leaves the same function listening, when it was added again', async () => {
    const doc = await openCopy('stop-again', own);
    const page = doc.page(pageRef);
    const square = await refAt(doc, SQUARE);
    const got: SyncChange[] = [];
    const handler = (change: SyncChange) => {
      got.push(change);
    };
    const stop = clientSync(doc).onChange(handler);
    stop();
    clientSync(doc).onChange(handler);
    stop();
    await page.annotations.update(square, { contents: 'after both stops' });
    await settled();
    expect(contentsOf(got)).toEqual([['after both stops']]);
    await doc.close();
  });

  test('a function added twice gets a write once, and listens until both have stopped', async () => {
    const doc = await openCopy('added-twice', own);
    const page = doc.page(pageRef);
    const square = await refAt(doc, SQUARE);
    const got: SyncChange[] = [];
    const handler = (change: SyncChange) => {
      got.push(change);
    };
    const stopFirst = clientSync(doc).onChange(handler);
    const stopSecond = clientSync(doc).onChange(handler);
    await page.annotations.update(square, { contents: 'both listen' });
    stopFirst();
    await page.annotations.update(square, { contents: 'one listens' });
    stopSecond();
    await page.annotations.update(square, { contents: 'none listens' });
    await settled();
    expect(contentsOf(got)).toEqual([['both listen'], ['one listens']]);
    await doc.close();
  });

  test('stopping twice, or after the document closed, does nothing', async () => {
    const doc = await openCopy('stop-twice', own);
    const stop = clientSync(doc).onChange(() => {});
    stop();
    stop();
    await doc.close();
    expect(() => stop()).not.toThrow();
  });

  test('a closing document sends no hint of pending work: pending() could not answer it', async () => {
    const doc = await own.open(
      { kind: 'bytes', id: `sync-listener-timing-server-${++copies}`, bytes: original.slice() },
      { sync: 'server' as const, scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
    );
    const hinted = vi.fn();
    serverSync(doc).onPending(hinted);
    const running = doc.page(pageRef).annotations.create(circle('asked before close'));
    await doc.close();
    await running;
    await settled();
    expect(hinted).not.toHaveBeenCalled();
  });
});

describe('the sync table at close', () => {
  const facts = (opId: string): SyncWriteFacts => ({
    opId,
    base: { sha256: 'file', sizeBytes: 1 },
    records: [{ key: { name: opId } } as unknown as SyncRecord],
    resources: {},
    settled: [],
  });
  const answer = (opId: string) =>
    ({ tag: 'annotations.create', sync: facts(opId) }) as unknown as WorkerResultPayload;

  test('a write answered, with its events still to come, is handed over when the close is answered', () => {
    const table = new LocalSyncTable(new EventHub());
    const got: string[] = [];
    table.onChange((change) => {
      got.push(change.opId);
    });
    table.notice(answer('write'), table.ask());
    expect(got).toEqual([]);
    table.close();
    expect(got).toEqual(['write']);
  });

  test('it goes to the handlers that listened as it was asked for, and once', async () => {
    const hub = new EventHub();
    const table = new LocalSyncTable(hub);
    const first: string[] = [];
    const later: string[] = [];
    const stop = table.onChange((change) => {
      first.push(change.opId);
    });
    const ask = table.ask();
    stop();
    table.onChange((change) => {
      later.push(change.opId);
    });
    table.notice(answer('write'), ask);
    table.close();
    await settled();
    expect(first).toEqual(['write']);
    expect(later).toEqual([]);
  });
});

describe('doc.sync: tracking without a listener', () => {
  test('keeps the same records with and without a listener from open', async () => {
    for (const seed of seedsToRun()) {
      // One with a handler from open, one with none, each on its own engine.
      const heard = await openCopy('heard');
      clientSync(heard).onChange(() => {});
      const quiet = await openCopy('quiet', second);
      const source = await openCopy('source');
      const docs = [heard, quiet];
      /** The same write on both, one after the other: what each returned. */
      const both = async <T>(
        write: (doc: LocalDocumentHandle, index: number) => Promise<T>,
      ): Promise<T[]> => {
        const out: T[] = [];
        for (const [index, doc] of docs.entries()) {
          out.push(await write(doc, index));
          await expectVisibleRecords(doc, pageRef);
        }
        return out;
      };
      try {
        // A create the engine names and one the app names, an update, a new
        // /NM, a stamp and its update, a delete, its undo and its redo, a
        // change of the file's square, and a delete that takes a reply and
        // a popup with it.
        const made = await both((doc) =>
          doc.page(pageRef).annotations.create({
            subtype: 'square',
            rect: { x: 200, y: 200, width: 30, height: 30 },
          }),
        );
        const named = await both((doc) =>
          doc.page(pageRef).annotations.create({
            subtype: 'circle',
            rect: { x: 250, y: 200, width: 30, height: 30 },
            nm: 'app-picked',
          }),
        );
        await both((doc, index) =>
          doc
            .page(pageRef)
            .annotations.update(made[index]!.annotation.ref, { contents: 'changed' }),
        );
        await both((doc, index) =>
          doc.page(pageRef).annotations.update(made[index]!.annotation.ref, { nm: 'renamed' }),
        );
        const stamps = await both((doc) =>
          doc.page(pageRef).annotations.create(
            {
              subtype: 'stamp',
              rect: { x: 100, y: 500, width: 160, height: 80 },
              name: 'Approved',
            },
            { resources: { appearance: tinyPng() } },
          ),
        );
        await both((doc, index) =>
          doc
            .page(pageRef)
            .annotations.update(stamps[index]!.annotation.ref, { contents: 'stamped' }),
        );
        const removed = await both((doc, index) =>
          doc.page(pageRef).annotations.delete(named[index]!.annotation.ref),
        );
        const undone = await both((doc, index) => doc.apply({ undoOf: removed[index]!.meta.opId }));
        await both((doc, index) => doc.apply({ undoOf: undone[index]!.meta.opId }));
        await both(async (doc) =>
          doc.page(pageRef).annotations.update(await refAt(doc, SQUARE), { contents: 'square' }),
        );
        await both(async (doc) => doc.page(pageRef).annotations.delete(await refAt(doc, NOTE)));

        // Random writes, the same on both.
        const randoms = docs.map(() => new Random(seed));
        const undoable = docs.map(() => [] as string[]);
        const randomWrites = async (count: number) => {
          for (let step = 0; step < count; step++) {
            await both((doc, index) => randomEdit(doc, pageRef, randoms[index]!, undoable[index]!));
          }
        };
        await randomWrites(15);
        expect(await sameAsHeard(quiet)).toEqual(await sameAsHeard(heard));

        // Records from elsewhere, later than anything both wrote for their
        // keys: the note's two changes stand over its delete, and bring
        // what went with it back.
        for (const contents of ['elsewhere', 'elsewhere again']) {
          await source.page(pageRef).annotations.update(await refAt(source, NOTE), { contents });
        }
        await source.page(pageRef).annotations.update(await refAt(source, REPLY), {
          contents: 'reply elsewhere',
        });
        const { annotation: circle } = await source.page(pageRef).annotations.create({
          subtype: 'circle',
          rect: { x: 400, y: 400, width: 30, height: 30 },
        });
        await source.page(pageRef).annotations.create({
          subtype: 'text',
          rect: iconRect(400, 400),
          contents: 'reply to a circle',
          reply: { to: circle.ref },
        });
        const saved = await source.sync.snapshot();
        await both((doc) => doc.sync.apply(saved));
        expect(await shownAt(quiet, pageRef, REPLY)).toMatchObject({ contents: 'reply elsewhere' });

        await randomWrites(10);
        await settled();
        expect(await sameAsHeard(quiet)).toEqual(await sameAsHeard(heard));
      } catch (error) {
        throw new Error(`seed ${seed}: ${(error as Error).stack ?? error}`);
      } finally {
        for (const doc of [heard, quiet, source]) await doc.close();
      }
    }
  }, 300_000);
});

const UUID = /[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}/g;
const DATE = /^(D:)?\d{4}-?\d{2}-?\d{2}(T|\d)/;

/**
 * What two documents that made the same writes must agree on: the records
 * of their snapshot, in its order, and the annotations they show. The ids
 * each mints for itself (its session, the names of what it made) are
 * named by where they first appear, and the moments of its writes left
 * out.
 */
async function sameAsHeard(doc: LocalDocumentHandle): Promise<unknown> {
  const snapshot: SyncSnapshot = await doc.sync.snapshot();
  const json = JSON.stringify(
    {
      records: snapshot.records as SyncRecord[],
      resources: Object.keys(snapshot.resources).sort(),
      shown: await annotationsByKey(doc, pageRef),
    },
    (_, value: unknown) => (typeof value === 'string' && DATE.test(value) ? 'a date' : value),
  );
  const ids = new Map<string, string>();
  return JSON.parse(
    json.replace(UUID, (id) => {
      if (!ids.has(id)) ids.set(id, `id-${ids.size + 1}`);
      return ids.get(id)!;
    }),
  );
}
