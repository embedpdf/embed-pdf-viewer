/**
 * `doc.sync` before it starts, on real engines. Until the first `onChange`
 * or `apply`, a write that needs no record keeps its keys and revisions
 * only (`keysOnlyChangeOf`): a document that never syncs ends as one that
 * syncs from open. And a handler gets the writes asked for after it was
 * added, never one asked for before.
 *
 * A failing random run names its seed: `SYNC_REAL_SEED=<seed>` runs that
 * one again, `SYNC_REAL_RUNS=<count>` runs a batch of new ones.
 */
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import {
  encodeSyncKey,
  keysOnlyChangeOf,
  type PageRef,
  type SyncChange,
  type SyncRecord,
  type SyncSnapshot,
} from '@embedpdf/engine-core/runtime';
import { iconRect } from '@embedpdf/engine-core/conformance';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import {
  Random,
  annotationsByKey,
  keyText,
  randomEdit,
  shownAt,
  syncFile,
  tinyPng,
} from './helpers/syncNetwork';

// Counts the writes that kept their keys only: the same function, watched.
vi.mock('@embedpdf/engine-core/runtime', async (importOriginal) => {
  const runtime = await importOriginal<typeof import('@embedpdf/engine-core/runtime')>();
  return { ...runtime, keysOnlyChangeOf: vi.fn(runtime.keysOnlyChangeOf) };
});

const FIXED_SEEDS = [1, 2, 3, 4];

function seedsToRun(): number[] {
  const one = process.env.SYNC_REAL_SEED;
  if (one) return [Number(one)];
  const runs = Number(process.env.SYNC_REAL_RUNS ?? 0);
  const batch = Array.from({ length: runs }, () => Math.floor(Math.random() * 2 ** 31));
  return [...FIXED_SEEDS, ...batch];
}

let engine: LocalEngine;
/** A second engine: the document that never syncs runs on its own. */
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

beforeEach(() => {
  vi.mocked(keysOnlyChangeOf).mockClear();
});

let copies = 0;
async function openCopy(label: string, on: LocalEngine = engine): Promise<LocalDocumentHandle> {
  return on.open(
    { kind: 'bytes', id: `sync-before-start-${label}-${++copies}`, bytes: original.slice() },
    { scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
  );
}

/** How many writes kept their keys only since the test began. */
const keysOnlyWrites = () =>
  vi
    .mocked(keysOnlyChangeOf)
    .mock.results.filter((result) => result.type === 'return' && result.value !== null).length;

/** After a write: what was queued to run once its events were published has run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

async function refAt(doc: LocalDocumentHandle, key: string) {
  for (const annotation of (await doc.page(pageRef).annotations.list()).annotations) {
    if (keyText(doc, annotation.ref) === key) return annotation.ref;
  }
  throw new Error(`nothing shows under ${key}`);
}

const contentsOf = (changes: readonly SyncChange[]) =>
  changes.map((change) => change.records.map((record) => record.data?.contents ?? null));

describe('doc.sync before it starts', () => {
  test('a write keeps its keys only until the first onChange or apply; a snapshot does not start the sync', async () => {
    const quiet = await openCopy('quiet');
    const square = await refAt(quiet, SQUARE);
    await quiet.page(pageRef).annotations.update(square, { contents: 'one' });
    await quiet.page(pageRef).annotations.create({
      subtype: 'circle',
      rect: { x: 200, y: 200, width: 30, height: 30 },
    });
    expect(keysOnlyWrites()).toBe(2);
    await quiet.sync.snapshot();
    await quiet.page(pageRef).annotations.update(square, { contents: 'two' });
    expect(keysOnlyWrites()).toBe(3);
    // An apply starts it: every write after takes the records' path.
    const source = await openCopy('quiet-source');
    await quiet.sync.apply(await source.sync.snapshot());
    await quiet.page(pageRef).annotations.update(square, { contents: 'three' });
    expect(keysOnlyWrites()).toBe(3);

    // And so does a handler, even one that stopped listening.
    const heard = await openCopy('heard');
    heard.sync.onChange(() => {})();
    await heard.page(pageRef).annotations.update(await refAt(heard, SQUARE), { contents: 'one' });
    expect(keysOnlyWrites()).toBe(3);
    for (const doc of [quiet, source, heard]) await doc.close();
  });

  test('a write that needs its records takes their path before the sync starts too: a delete, an undo, a reply, a popup', async () => {
    const quiet = await openCopy('records');
    const page = quiet.page(pageRef);
    const { annotation: circle } = await page.annotations.create({
      subtype: 'circle',
      rect: { x: 200, y: 200, width: 30, height: 30 },
    });
    expect(keysOnlyWrites()).toBe(1);
    const { annotation: comment } = await page.annotations.create({
      subtype: 'text',
      rect: iconRect(100, 100),
      contents: 'comment',
    });
    expect(keysOnlyWrites()).toBe(2);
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
    expect(keysOnlyWrites()).toBe(2);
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
    doc.sync.onChange((change) => {
      got.push(change);
    });
    const after = page.annotations.update(square, { contents: 'asked after' });
    const { annotation: circle } = await before;
    await after;
    await settled();
    expect(contentsOf(got)).toEqual([['asked after']]);
    const { records } = await doc.sync.snapshot();
    expect(records.map((record) => [encodeSyncKey(record.key), record.data?.contents])).toEqual([
      [keyText(doc, circle.ref), 'asked before'],
      [SQUARE, 'asked after'],
    ]);
    await doc.close();
  });

  test('a handler added later gets the writes asked for from then on; one added before gets them all', async () => {
    const doc = await openCopy('two-handlers');
    const square = await refAt(doc, SQUARE);
    const first: SyncChange[] = [];
    const later: SyncChange[] = [];
    doc.sync.onChange((change) => {
      first.push(change);
    });
    const one = doc.page(pageRef).annotations.update(square, { contents: 'one' });
    doc.sync.onChange((change) => {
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

describe('doc.sync: a document that never syncs', () => {
  test('ends as one that syncs from open: the same writes, then the same records, then the same writes', async () => {
    for (const seed of seedsToRun()) {
      vi.mocked(keysOnlyChangeOf).mockClear();
      // One with a handler from open, one with none, each on its own engine.
      const heard = await openCopy('heard');
      heard.sync.onChange(() => {});
      const quiet = await openCopy('quiet', second);
      const source = await openCopy('source');
      const docs = [heard, quiet];
      /** The same write on both, one after the other: what each returned. */
      const both = async <T>(
        write: (doc: LocalDocumentHandle, index: number) => Promise<T>,
      ): Promise<T[]> => {
        const out: T[] = [];
        for (const [index, doc] of docs.entries()) out.push(await write(doc, index));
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
          doc
            .page(pageRef)
            .annotations.create(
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
        // The document that never synced kept many of them from their keys alone.
        expect(keysOnlyWrites()).toBeGreaterThan(5);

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
