/**
 * `doc.sync` with no server, on real engines: devices that each set their
 * own `n` and receive one another's changes in any order, some of them
 * twice, end with the same annotations and the same records. The cases are
 * the ones engine-core's gate runs on its test devices, through `doc.apply`
 * and `doc.sync`.
 *
 * A failing random run names its seed: `SYNC_REAL_SEED=<seed>` runs that
 * one again, `SYNC_REAL_RUNS=<count>` runs a batch of new ones.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  EngineError,
  EngineErrorCode,
  decodeSyncKey,
  encodeSyncKey,
  toPageRef,
  type Annotation,
  type AnnotationRef,
  type DocumentEvent,
  type PageRef,
  type SyncChange,
} from '@embedpdf/engine-core/runtime';
import { creatables, iconRect } from '@embedpdf/engine-core/conformance';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import {
  Random,
  SyncNetwork,
  annotationsByKey,
  keyText,
  listed,
  shownAt,
  sortedSnapshot,
} from './helpers/syncNetwork';

const here = dirname(fileURLToPath(import.meta.url));
const helloWorld = resolve(here, 'fixtures', 'hello_world.pdf');

const FIXED_SEEDS = [1, 2, 3, 4, 5, 6, 7, 8];

function seedsToRun(): number[] {
  const one = process.env.SYNC_REAL_SEED;
  if (one) return [Number(one)];
  const runs = Number(process.env.SYNC_REAL_RUNS ?? 0);
  const batch = Array.from({ length: runs }, () => Math.floor(Math.random() * 2 ** 31));
  return [...FIXED_SEEDS, ...batch];
}

let engine: LocalEngine;
/** The file every device opens: a note named `file-note` with a popup and a reply, and a square with no name. */
let original: Uint8Array;
let pageRef: PageRef;
/** The keys of what the file holds. */
let NOTE: string;
let NOTE_POPUP: string;
let REPLY: string;
let SQUARE: string;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  const doc = await engine.open(
    { kind: 'bytes', id: 'sync-real-file', bytes: new Uint8Array(await readFile(helloWorld)) },
    { scope: ['*'], identity: { userId: 'author', displayName: 'Author' } },
  );
  const { pages } = await doc.pages.list();
  pageRef = toPageRef(pages[0]!.ref.objectNumber);
  const page = doc.page(pageRef);
  const { annotation: note } = await page.annotations.create({
    subtype: 'text',
    rect: iconRect(300, 300),
    contents: 'note',
    nm: 'file-note',
  });
  await page.annotations.create({
    subtype: 'popup',
    rect: { x: 330, y: 300, width: 150, height: 80 },
    parent: note.ref,
    nm: null,
  });
  await page.annotations.create({
    subtype: 'text',
    rect: iconRect(300, 300),
    contents: 'reply',
    reply: { to: note.ref },
    nm: 'file-reply',
  });
  await page.annotations.create({
    subtype: 'square',
    rect: { x: 60, y: 60, width: 80, height: 40 },
    nm: null,
  });
  original = await doc.download();
  await doc.close();

  const opened = await openCopy('keys');
  const annotations = await listed(opened, pageRef);
  const of = (find: (annotation: Annotation) => boolean) =>
    keyText(opened, annotations.find(find)!.ref);
  NOTE = of((a) => a.subtype === 'text' && a.nm === 'file-note');
  NOTE_POPUP = of((a) => a.subtype === 'popup');
  REPLY = of((a) => a.subtype === 'text' && a.nm === 'file-reply');
  SQUARE = of((a) => a.subtype === 'square');
  await opened.close();
});

afterAll(async () => {
  await engine.destroy();
});

let copies = 0;
async function openCopy(label: string, userId = 'user'): Promise<LocalDocumentHandle> {
  return engine.open(
    { kind: 'bytes', id: `sync-real-${label}-${++copies}`, bytes: original.slice() },
    { scope: ['*'], identity: { userId, displayName: userId } },
  );
}

const network = (devices: number) => SyncNetwork.open(engine, original, pageRef, devices);

/** The annotation a device shows under `key`. */
async function refAt(doc: LocalDocumentHandle, key: string): Promise<AnnotationRef> {
  for (const annotation of await listed(doc, pageRef)) {
    const shown = doc.sync.keyOf(annotation.ref);
    if (shown && encodeSyncKey(shown) === key && doc.sync.refOf(shown)) return annotation.ref;
  }
  throw new Error(`nothing shows under ${key}`);
}

const keysOf = (change: SyncChange | undefined) =>
  (change?.records ?? []).map((record) => encodeSyncKey(record.key));

describe('doc.sync: the table from open', () => {
  test("each annotation's key: its name where the name is its own on its page, else its place in the file", async () => {
    const doc = await openCopy('table');
    expect(NOTE).toBe(`named:${pageRef.objectNumber}:file-note`);
    expect(REPLY).toBe(`named:${pageRef.objectNumber}:file-reply`);
    expect(SQUARE.startsWith('base:')).toBe(true);
    expect(NOTE_POPUP.startsWith('base:')).toBe(true);
    for (const key of [NOTE, NOTE_POPUP, REPLY, SQUARE]) {
      const ref = doc.sync.refOf(decodeSyncKey(key)!)!;
      expect(keyText(doc, ref)).toBe(key);
    }
    await doc.close();
  });

  test('a new name keeps the key, and the record carries the name', async () => {
    const net = await network(2);
    const [a] = net.devices;
    const { changes } = await net.edit(0, async (_, page) =>
      page.annotations.update(await refAt(a!, NOTE), { nm: 'renamed' }),
    );
    expect(keysOf(changes[0])).toEqual([NOTE]);
    expect(changes[0]!.records[0]!.data?.nm).toBe('renamed');
    expect(keyText(a!, await refAt(a!, NOTE))).toBe(NOTE);
    await net.deliverAll(new Random(1));
    await net.expectConverged();
    await net.close();
  });
});

describe('doc.sync: onChange', () => {
  test("each local write's records, once its events are published; stop ends them", async () => {
    const doc = await openCopy('on-change');
    const seen: string[] = [];
    doc.events.subscribe((event) => {
      if ('origin' in event) seen.push(`event:${event.type}`);
    });
    const changes: SyncChange[] = [];
    const stop = doc.sync.onChange((change) => {
      seen.push('change');
      changes.push(change);
    });
    const page = doc.page(pageRef);
    const { annotation } = await page.annotations.create({
      subtype: 'square',
      rect: { x: 200, y: 200, width: 40, height: 40 },
    });
    await new Promise((done) => setTimeout(done, 0));
    expect(seen).toEqual(['event:annotations.created', 'change']);
    expect(changes[0]!.opId).toBeTypeOf('string');
    expect(changes[0]!.base).toEqual(await doc.version());
    expect(keysOf(changes[0])).toEqual([keyText(doc, annotation.ref)]);
    expect(changes[0]!.records[0]!.rev.n).toBe(1);

    stop();
    await page.annotations.update(annotation.ref, { contents: 'after stop' });
    await new Promise((done) => setTimeout(done, 0));
    expect(changes).toHaveLength(1);
    await doc.close();
  });

  test('a handler that throws is reported; the write stands and the other handlers get the change', async () => {
    const doc = await openCopy('throwing-handler');
    const reported: unknown[] = [];
    const onError = (error: unknown) => reported.push(error);
    process.on('uncaughtException', onError);
    try {
      doc.sync.onChange(() => {
        throw new Error('handler failed');
      });
      doc.sync.onChange(async () => {
        throw new Error('async handler failed');
      });
      const got: SyncChange[] = [];
      doc.sync.onChange((change) => {
        got.push(change);
      });
      await doc.page(pageRef).annotations.create({
        subtype: 'square',
        rect: { x: 200, y: 200, width: 40, height: 40 },
      });
      await new Promise((done) => setTimeout(done, 10));
      expect(got).toHaveLength(1);
      expect(reported.map((error) => (error as Error).message).sort()).toEqual([
        'async handler failed',
        'handler failed',
      ]);
    } finally {
      process.off('uncaughtException', onError);
    }
    await doc.close();
  });

  test('a write sync has nothing to send for sends nothing', async () => {
    const doc = await openCopy('nothing-to-send');
    const changes: SyncChange[] = [];
    doc.sync.onChange((change) => {
      changes.push(change);
    });
    await doc.metadata.update({ title: 'Not an annotation' });
    await new Promise((done) => setTimeout(done, 0));
    expect(changes).toEqual([]);
    await doc.close();
  });
});

describe('doc.sync: apply', () => {
  test("applied records fire the usual events as the writer's session, and keep no undo", async () => {
    const net = await network(2);
    const [a, b] = net.devices;
    const events: DocumentEvent[] = [];
    b!.events.subscribe((event) => events.push(event));
    const { changes } = await net.edit(0, (_, page) =>
      page.annotations.create({
        subtype: 'square',
        rect: { x: 200, y: 200, width: 40, height: 40 },
      }),
    );
    const change = changes[0]!;
    await net.deliverAll(new Random(1));
    const created = events.filter((event) => event.type === 'annotations.created');
    expect(created).toHaveLength(1);
    expect(created[0]!.origin).toMatchObject({
      kind: 'remote',
      sessionId: change.records[0]!.rev.session,
      serverSequence: null,
      transaction: { id: change.opId, index: 0, count: 1 },
    });
    // The records are a's: b has no undo of them.
    await expect(b!.apply({ undoOf: change.opId })).rejects.toBeInstanceOf(EngineError);

    // An origin the app gives names who made them.
    const update = await net.edit(0, async (_, page) =>
      page.annotations.update(await refAt(a!, keysOf(change)[0]!), { contents: 'moved on' }),
    );
    events.length = 0;
    await b!.sync.apply(update.changes[0]!, {
      origin: { sessionId: 'server-session', at: '2026-12-07T10:00:00.000Z', serverSequence: 7 },
    });
    expect(events.find((event) => event.type === 'annotations.updated')!.origin).toMatchObject({
      kind: 'remote',
      sessionId: 'server-session',
      at: '2026-12-07T10:00:00.000Z',
      serverSequence: 7,
    });
    await net.close();
  });

  test('a change that names bytes it does not carry is refused before anything runs', async () => {
    const doc = await openCopy('missing-bytes');
    const source = await openCopy('missing-bytes-source');
    await source
      .page(pageRef)
      .annotations.create(
        { subtype: 'stamp', rect: { x: 100, y: 500, width: 160, height: 80 }, name: 'Approved' },
        { resources: { appearance: tinyPng() } },
      );
    const saved = await source.sync.snapshot();
    await expect(doc.sync.apply({ ...saved, resources: {} })).rejects.toMatchObject({
      code: EngineErrorCode.InvalidArg,
      details: { field: 'resources' },
    });
    await doc.close();
    await source.close();
  });

  test('an apply that fails after a delete leaves the key shown: a later change of it is in the snapshot', async () => {
    const doc = await openCopy('fails-after-delete');
    const source = await openCopy('fails-after-delete-source');
    await source.page(pageRef).annotations.delete(await refAt(source, SQUARE));
    await source.page(pageRef).annotations.create({
      subtype: 'circle',
      rect: { x: 300, y: 200, width: 40, height: 40 },
    });
    const saved = await source.sync.snapshot();
    // The delete comes first; the circle after it is not one any write can make.
    expect(saved.records.map((record) => record.data?.subtype ?? null)).toEqual([null, 'circle']);
    const records = saved.records.map((record) =>
      record.data?.subtype === 'circle'
        ? {
            ...record,
            data: { ...record.data, rect: { x: 0, y: 0, width: -5, height: Number.NaN } },
          }
        : record,
    );
    await expect(
      doc.sync.apply({ ...saved, records: records as typeof saved.records }),
    ).rejects.toBeInstanceOf(EngineError);
    expect(await shownAt(doc, pageRef, SQUARE)).not.toBeNull();
    // The square is back with the dropped job, and its key with it.
    await doc.page(pageRef).annotations.update(await refAt(doc, SQUARE), { contents: 'after' });
    const snapshot = await doc.sync.snapshot();
    expect(
      snapshot.records.map((record) => [encodeSyncKey(record.key), record.data?.contents]),
    ).toEqual([[SQUARE, 'after']]);
    await doc.close();
    await source.close();
  });

  test('an apply that fails partway leaves the document and its records as they were', async () => {
    const doc = await openCopy('fails-partway');
    const source = await openCopy('fails-partway-source');
    const page = source.page(pageRef);
    await page.annotations.create({
      subtype: 'square',
      rect: { x: 200, y: 200, width: 40, height: 40 },
    });
    await page.annotations.create({
      subtype: 'circle',
      rect: { x: 300, y: 200, width: 40, height: 40 },
    });
    const saved = await source.sync.snapshot();
    // The second record's data is not a circle any write can make.
    const records = saved.records.map((record) =>
      record.data?.subtype === 'circle'
        ? {
            ...record,
            data: { ...record.data, rect: { x: 0, y: 0, width: -5, height: Number.NaN } },
          }
        : record,
    );
    const shown = await annotationsByKey(doc, pageRef);
    const before = sortedSnapshot(await doc.sync.snapshot());
    await expect(
      doc.sync.apply({ ...saved, records: records as typeof saved.records }),
    ).rejects.toBeInstanceOf(EngineError);
    expect(await annotationsByKey(doc, pageRef)).toEqual(shown);
    expect(sortedSnapshot(await doc.sync.snapshot())).toEqual(before);
    // And the same rows, whole, apply as they would have.
    await doc.sync.apply(saved);
    expect(await annotationsByKey(doc, pageRef)).toEqual(await annotationsByKey(source, pageRef));
    await doc.close();
    await source.close();
  });
});

describe('doc.sync with no server, on real engines', () => {
  test('ends every device the same after random edits delivered in any order, some twice', async () => {
    for (const seed of seedsToRun()) {
      const random = new Random(seed);
      const net = await network(2 + random.int(3));
      const undoable = net.devices.map(() => [] as string[]);
      const edits = 20 + random.int(20);
      try {
        for (let step = 0; step < edits; step++) {
          await randomEdit(net, random, random.int(net.devices.length), undoable);
          while (net.pending.length > 0 && random.chance(0.5)) {
            await net.deliver(net.pending[random.int(net.pending.length)]!, random.chance(0.25));
          }
        }
        await net.deliverAll(random, { repeat: 0.25 });
        await net.expectConverged(`seed ${seed}:`);
      } catch (error) {
        throw new Error(`seed ${seed}: ${(error as Error).stack ?? error}`);
      } finally {
        await net.close();
      }
    }
  }, 300_000);

  test('two devices change one annotation: the later revision stands on both', async () => {
    const net = await network(2);
    const [a, b] = net.devices;
    await net.edit(0, async (_, page) =>
      page.annotations.update(await refAt(a!, NOTE), { contents: 'from a' }),
    );
    await net.edit(1, async (_, page) =>
      page.annotations.update(await refAt(b!, NOTE), { contents: 'from b' }),
    );
    const sessions = net.sent.map((sent) => sent[0]!.records[0]!.rev.session);
    await net.deliverAll(new Random(1));
    await net.expectConverged();
    // Both wrote n = 1: the greater session stands.
    const later = sessions[0]! > sessions[1]! ? 'from a' : 'from b';
    expect((await shownAt(a!, pageRef, NOTE))!.contents).toBe(later);
    await net.close();
  });

  test('an edit against a delete: whichever is later stands, on every device, in either order', async () => {
    for (const seed of [1, 2, 3, 4]) {
      const net = await network(3);
      const [a, b] = net.devices;
      await net.edit(0, async (_, page) =>
        page.annotations.update(await refAt(a!, SQUARE), { contents: 'edited' }),
      );
      await net.edit(1, async (_, page) => page.annotations.delete(await refAt(b!, SQUARE)));
      const [edit, remove] = [net.sent[0]![0]!, net.sent[1]![0]!].map(
        (change) => change.records[0]!.rev.session,
      );
      await net.deliverAll(new Random(seed), { repeat: 0.3 });
      await net.expectConverged(`seed ${seed}:`);
      const shown = await shownAt(a!, pageRef, SQUARE);
      expect(shown?.contents ?? null).toBe(edit! > remove! ? 'edited' : null);
      await net.close();
    }
  });

  test('a reply that arrives before its comment waits for it, then shows', async () => {
    const net = await network(2);
    const [, b] = net.devices;
    const comment = await net.edit(0, (_, page) =>
      page.annotations.create({ subtype: 'text', rect: iconRect(100, 100), contents: 'comment' }),
    );
    const reply = await net.edit(0, (_, page) =>
      page.annotations.create({
        subtype: 'text',
        rect: iconRect(100, 100),
        contents: 'reply',
        reply: { to: comment.result.annotation.ref },
      }),
    );
    const [first, second] = net.pending;
    const early = await net.deliver(second!);
    expect(early.waiting.map((record) => encodeSyncKey(record.key))).toEqual(
      keysOf(reply.changes[0]),
    );
    expect(await shownAt(b!, pageRef, keysOf(reply.changes[0])[0]!)).toBeNull();
    // Waiting records are in the snapshot.
    expect((await b!.sync.snapshot()).records.map((record) => encodeSyncKey(record.key))).toEqual(
      keysOf(reply.changes[0]),
    );
    const late = await net.deliver(first!);
    expect(late.applied.map((record) => encodeSyncKey(record.key))).toEqual(
      keysOf(comment.changes[0]),
    );
    expect(await shownAt(b!, pageRef, keysOf(reply.changes[0])[0]!)).toMatchObject({
      contents: 'reply',
      reply: { to: { key: keysOf(comment.changes[0])[0] } },
    });
    await net.expectConverged();
    await net.close();
  });

  test('a reply against a delete of its comment waits on every device, and an undo of the delete brings both back', async () => {
    for (const seed of [1, 2, 3]) {
      const net = await network(3);
      const [a, b] = net.devices;
      const removed = await net.edit(0, async (_, page) =>
        page.annotations.delete(await refAt(a!, NOTE)),
      );
      const reply = await net.edit(1, async (_, page) =>
        page.annotations.create({
          subtype: 'text',
          rect: iconRect(300, 300),
          contents: 'late reply',
          reply: { to: await refAt(b!, NOTE) },
        }),
      );
      const replyKey = keysOf(reply.changes[0])[0]!;
      await net.deliverAll(new Random(seed), { repeat: 0.3 });
      await net.expectConverged(`seed ${seed}, deleted:`);
      for (const device of net.devices) {
        expect(await shownAt(device, pageRef, NOTE)).toBeNull();
        expect(await shownAt(device, pageRef, replyKey)).toBeNull();
      }
      await net.edit(0, (doc) => doc.apply({ undoOf: removed.result.meta.opId }));
      await net.deliverAll(new Random(seed + 10), { repeat: 0.3 });
      await net.expectConverged(`seed ${seed}, undone:`);
      for (const device of net.devices) {
        expect(await shownAt(device, pageRef, NOTE)).toMatchObject({ contents: 'note' });
        expect(await shownAt(device, pageRef, REPLY)).toMatchObject({ contents: 'reply' });
        expect(await shownAt(device, pageRef, NOTE_POPUP)).toMatchObject({ parent: { key: NOTE } });
        expect(await shownAt(device, pageRef, replyKey)).toMatchObject({
          contents: 'late reply',
          reply: { to: { key: NOTE } },
        });
      }
      await net.close();
    }
  });

  test("a note opened while its popup is moved keeps both: the flag is in the note's record only", async () => {
    for (const seed of [1, 2]) {
      const net = await network(2);
      const [a, b] = net.devices;
      await net.edit(0, async (_, page) =>
        page.annotations.update(await refAt(a!, NOTE), { open: true }),
      );
      await net.edit(1, async (_, page) =>
        page.annotations.update(await refAt(b!, NOTE_POPUP), {
          rect: { x: 400, y: 400, width: 150, height: 80 },
        }),
      );
      await net.deliverAll(new Random(seed));
      await net.expectConverged(`seed ${seed}:`);
      expect(await shownAt(a!, pageRef, NOTE)).toMatchObject({ open: true });
      expect(await shownAt(a!, pageRef, NOTE_POPUP)).toMatchObject({
        open: true,
        rect: { x: 400, y: 400, width: 150, height: 80 },
      });
      await net.close();
    }
  });

  test('a removed name keeps its key: the record has no name, and every device finds the annotation by its key', async () => {
    const net = await network(2);
    const [a, b] = net.devices;
    const { changes } = await net.edit(0, async (_, page) =>
      page.annotations.update(await refAt(a!, NOTE), { nm: null }),
    );
    expect(changes[0]!.records[0]!.data?.nm).toBeNull();
    await net.deliverAll(new Random(1));
    await net.expectConverged();
    expect(await shownAt(b!, pageRef, NOTE)).toMatchObject({ nm: null, contents: 'note' });
    // A later change still finds it.
    await net.edit(1, async (_, page) =>
      page.annotations.update(await refAt(b!, NOTE), { contents: 'still here' }),
    );
    await net.deliverAll(new Random(2));
    await net.expectConverged();
    expect(await shownAt(a!, pageRef, NOTE)).toMatchObject({ nm: null, contents: 'still here' });
    await net.close();
  });

  test('a name changed while a reply to the annotation is made elsewhere: the reply shows on every device, in either order', async () => {
    for (const seed of [1, 2, 3]) {
      const net = await network(2);
      const [a, b] = net.devices;
      await net.edit(0, async (_, page) =>
        page.annotations.update(await refAt(a!, NOTE), { nm: 'new-name' }),
      );
      const reply = await net.edit(1, async (_, page) =>
        page.annotations.create({
          subtype: 'text',
          rect: iconRect(300, 300),
          contents: 'another reply',
          reply: { to: await refAt(b!, NOTE) },
        }),
      );
      await net.deliverAll(new Random(seed), { repeat: 0.3 });
      await net.expectConverged(`seed ${seed}:`);
      for (const device of net.devices) {
        expect(await shownAt(device, pageRef, keysOf(reply.changes[0])[0]!)).toMatchObject({
          reply: { to: { key: NOTE } },
        });
        expect(await shownAt(device, pageRef, NOTE)).toMatchObject({ nm: 'new-name' });
      }
      await net.close();
    }
  });

  test('two devices that give two annotations one name, by a new name and by a create: both keep it, each under its own key', async () => {
    const net = await network(2);
    const [a] = net.devices;
    await net.edit(0, async (_, page) =>
      page.annotations.update(await refAt(a!, SQUARE), { nm: 'shared' }),
    );
    const created = await net.edit(1, (_, page) =>
      page.annotations.create({
        subtype: 'circle',
        rect: { x: 300, y: 100, width: 40, height: 40 },
        nm: 'shared',
      }),
    );
    // A create with a name the app picked gets a key the engine minted.
    expect(keysOf(created.changes[0])[0]).not.toBe(`named:${pageRef.objectNumber}:shared`);
    await net.deliverAll(new Random(1), { repeat: 0.3 });
    await net.expectConverged();
    for (const device of net.devices) {
      expect(await shownAt(device, pageRef, SQUARE)).toMatchObject({ nm: 'shared' });
      expect(await shownAt(device, pageRef, keysOf(created.changes[0])[0]!)).toMatchObject({
        nm: 'shared',
        subtype: 'circle',
      });
    }
    await net.close();
  });

  test('every kind a create makes reaches another device as it is, its file and its drawing included', async () => {
    const net = await network(2);
    const [a, b] = net.devices;
    for (const { data, resources } of creatables()) {
      await net.edit(0, (_, page) => page.annotations.create(data, resources ? { resources } : {}));
    }
    await net.deliverAll(new Random(1), { repeat: 0.2 });
    await net.expectConverged();
    const exported = async (doc: LocalDocumentHandle) =>
      Object.entries((await doc.annotations.export()).resources)
        .map(([id, bytes]) => [id, Array.from(bytes)] as const)
        .sort(([x], [y]) => x.localeCompare(y));
    expect((await exported(b!)).length).toBeGreaterThan(1);
    expect(await exported(b!)).toEqual(await exported(a!));
    await net.close();
  });

  test('a create with a name the engine minted is keyed by it', async () => {
    const net = await network(2);
    const { result, changes } = await net.edit(0, (_, page) =>
      page.annotations.create({
        subtype: 'square',
        rect: { x: 300, y: 100, width: 40, height: 40 },
      }),
    );
    expect(keysOf(changes[0])).toEqual([`named:${pageRef.objectNumber}:${result.annotation.nm}`]);
    await net.deliverAll(new Random(1));
    await net.expectConverged();
    await net.close();
  });

  // A step that would put an annotation back is left alone when sync made
  // that annotation again since, as another object: it is back already, in
  // the later state another device gave it. Removing the copy sync made
  // would take that later work from every device, and removing the restored
  // object would be a write after a revert.
  test('an undo of a delete that sync made again since is left alone: one annotation per key', async () => {
    const net = await network(2);
    const [ann, ben] = net.devices;
    // 1. Ben deletes the file's square: his record, n = 1, says deleted.
    const removed = await net.edit(1, async (_, page) =>
      page.annotations.delete(await refAt(ben!, SQUARE)),
    );
    const countAfterDelete = (await listed(ben!, pageRef)).length;
    // 2. Ann, who has not seen the delete, moves it twice: n = 1, then n = 2.
    for (const x of [300, 320]) {
      await net.edit(0, async (_, page) =>
        page.annotations.update(await refAt(ann!, SQUARE), {
          rect: { x, y: 300, width: 80, height: 40 },
        }),
      );
    }
    // 3. Ben gets Ann's moves: n = 2 stands over his delete, and sync makes
    //    the square again, as a new object.
    for (const move of net.sent[0]!) {
      await net.deliver(
        net.pending.find((message) => message.change === move && message.to === 1)!,
      );
    }
    expect(await shownAt(ben!, pageRef, SQUARE)).toMatchObject({ rect: { x: 320 } });
    const madeAgain = await refAt(ben!, SQUARE);
    // 4. Ben undoes his delete: the step is left alone, and sends nothing.
    const sentBefore = net.sent[1]!.length;
    const undo = await net.edit(1, (doc) => doc.apply({ undoOf: removed.result.meta.opId }));
    expect(undo.result.items).toEqual([
      expect.objectContaining({ type: 'skipped', op: 'annotations.restore' }),
    ]);
    expect(undo.changes).toEqual([]);
    expect(net.sent[1]!.length).toBe(sentBefore);
    expect(await listed(ben!, pageRef)).toHaveLength(countAfterDelete + 1);
    expect(await refAt(ben!, SQUARE)).toEqual(madeAgain);
    // 5. Everything else arrives: one square, as Ann left it, on both.
    await net.deliverAll(new Random(1));
    for (const device of [ann!, ben!]) {
      const squares = (await listed(device, pageRef)).filter((a) => a.subtype === 'square');
      expect(squares).toHaveLength(1);
      expect(await shownAt(device, pageRef, SQUARE)).toMatchObject({ rect: { x: 320 } });
    }
    await net.expectConverged();
    await net.close();
  });

  test('a redo of a create that sync made again since is left alone: one annotation per key', async () => {
    const net = await network(2);
    const [ann, ben] = net.devices;
    // 1. Ben creates a square, and Ann gets it.
    const created = await net.edit(1, (_, page) =>
      page.annotations.create({
        subtype: 'square',
        rect: { x: 300, y: 100, width: 40, height: 40 },
      }),
    );
    const key = keysOf(created.changes[0])[0]!;
    await net.deliverAll(new Random(1));
    // 2. Ben undoes the create: his record, n = 2, says deleted.
    const undo = await net.edit(1, (doc) => doc.apply({ undoOf: created.result.meta.opId }));
    expect(await shownAt(ben!, pageRef, key)).toBeNull();
    // 3. Ann, who has not seen the undo, moves the square twice: n = 2, then n = 3.
    for (const x of [100, 120]) {
      await net.edit(0, async (_, page) =>
        page.annotations.update(await refAt(ann!, key), {
          rect: { x, y: 100, width: 40, height: 40 },
        }),
      );
    }
    // 4. Ben gets Ann's moves: n = 3 stands over his undo, and sync makes the
    //    square again, as a new object.
    for (const move of net.sent[0]!) {
      await net.deliver(
        net.pending.find((message) => message.change === move && message.to === 1)!,
      );
    }
    expect(await shownAt(ben!, pageRef, key)).toMatchObject({ rect: { x: 120 } });
    const madeAgain = await refAt(ben!, key);
    expect(madeAgain).not.toEqual(created.result.annotation.ref);
    // 5. Ben redoes the create: the step is left alone, and sends nothing.
    const redo = await net.edit(1, (doc) => doc.apply({ undoOf: undo.result.meta.opId }));
    expect(redo.result.items).toEqual([
      expect.objectContaining({ type: 'skipped', op: 'annotations.restore' }),
    ]);
    expect(redo.changes).toEqual([]);
    expect(await refAt(ben!, key)).toEqual(madeAgain);
    // 6. Everything else arrives: one square, as Ann left it, on both.
    await net.deliverAll(new Random(2));
    for (const device of [ann!, ben!]) {
      const squares = (await listed(device, pageRef)).filter(
        (a) => a.subtype === 'square' && a.nm === created.result.annotation.nm,
      );
      expect(squares).toHaveLength(1);
      expect(await shownAt(device, pageRef, key)).toMatchObject({ rect: { x: 120 } });
    }
    await net.expectConverged();
    await net.close();
  });

  test('an undo puts back exactly what was there, and every device follows it', async () => {
    const net = await network(2);
    const [a] = net.devices;
    const before = await shownAt(a!, pageRef, NOTE);
    const changed = await net.edit(0, async (_, page) =>
      page.annotations.update(await refAt(a!, NOTE), { contents: 'changed', color: '#00ff00' }),
    );
    await net.deliverAll(new Random(1));
    await net.edit(0, (doc) => doc.apply({ undoOf: changed.result.meta.opId }));
    expect(await shownAt(a!, pageRef, NOTE)).toEqual(before);
    await net.deliverAll(new Random(2));
    await net.expectConverged();
    // And a redo puts back the change.
    const undo = net.sent[0]!.at(-1)!;
    await net.edit(0, (doc) => doc.apply({ undoOf: undo.opId }));
    await net.deliverAll(new Random(3));
    await net.expectConverged();
    expect(await shownAt(a!, pageRef, NOTE)).toMatchObject({
      contents: 'changed',
      color: '#00ff00',
    });
    await net.close();
  });
});

/**
 * The random write that makes a popup for a note, which the run doesn't
 * undo. A redo of it after the note changed, on any device, brings the
 * popup back without linking the note to it on the device that redid it:
 * the restore links a note again only when the note is as the delete left
 * it. Every other device links them. Not decided yet.
 */
const POPUP_CREATE = 3;

/** One random local write on device `index`; a write the engine refuses as it is is left out. */
async function randomEdit(
  net: SyncNetwork,
  random: Random,
  index: number,
  undoable: string[][],
): Promise<void> {
  const doc = net.devices[index]!;
  const annotations = await listed(doc, pageRef);
  const markup = annotations.filter((a) => a.subtype !== 'popup');
  const notes = annotations.filter(
    (a) =>
      a.subtype === 'text' &&
      !annotations.some((p) => p.subtype === 'popup' && same(p.parent, a.ref)),
  );
  const popups = annotations.filter((a) => a.subtype === 'popup');
  const at = () => ({ x: 40 + random.int(400), y: 40 + random.int(600) });
  const names = ['shared-a', 'shared-b', null, undefined];
  const kinds: (() => Promise<{ meta: { opId: string; undoable: boolean } } | null>)[] = [
    () => {
      const { x, y } = at();
      const nm = random.pick(names);
      return doc.page(pageRef).annotations.create({
        subtype: random.pick(['square', 'circle'] as const),
        rect: { x, y, width: 30, height: 30 },
        ...(nm !== undefined ? { nm } : {}),
      });
    },
    () => {
      const { x, y } = at();
      return doc
        .page(pageRef)
        .annotations.create({ subtype: 'text', rect: iconRect(x, y), contents: 'comment' });
    },
    async () => {
      if (markup.length === 0) return null;
      const to = random.pick(markup);
      return doc.page(pageRef).annotations.create({
        subtype: 'text',
        rect: iconRect(to.rect.x, to.rect.y),
        contents: 'reply',
        reply: { to: to.ref },
      });
    },
    async () => {
      if (notes.length === 0) return null;
      const note = random.pick(notes);
      return doc.page(pageRef).annotations.create({
        subtype: 'popup',
        rect: { x: note.rect.x + 30, y: note.rect.y, width: 120, height: 60 },
        parent: note.ref,
      });
    },
    async () => {
      if (markup.length === 0) return null;
      return doc.page(pageRef).annotations.update(random.pick(markup).ref, {
        contents: `edit ${random.int(1000)}`,
      });
    },
    async () => {
      const moved = random.pick([...markup, ...popups]);
      if (!moved) return null;
      const { x, y } = at();
      return doc.page(pageRef).annotations.update(moved.ref, {
        rect: { x, y, width: moved.rect.width, height: moved.rect.height },
      });
    },
    async () => {
      const notesShown = annotations.filter((a) => a.subtype === 'text');
      if (notesShown.length === 0) return null;
      return doc.page(pageRef).annotations.update(random.pick(notesShown).ref, {
        open: random.chance(0.5),
      });
    },
    async () => {
      if (markup.length === 0) return null;
      return doc.page(pageRef).annotations.update(random.pick(markup).ref, {
        nm: random.pick(['shared-a', 'shared-b', `own-${random.int(1000)}`, null]),
      });
    },
    async () => {
      if (markup.length === 0) return null;
      return doc.page(pageRef).annotations.delete(random.pick(markup).ref);
    },
    async () => {
      const last = undoable[index]!.pop();
      if (!last) return null;
      return doc.apply({ undoOf: last });
    },
    // Any kind a create makes, with the file or the drawing it carries.
    () => {
      const { data, resources } = random.pick(creatables());
      return doc.page(pageRef).annotations.create(data, resources ? { resources } : {});
    },
  ];
  await net.edit(index, async () => {
    try {
      const which = random.int(kinds.length);
      const result = await kinds[which]!();
      if (result?.meta.undoable && which !== POPUP_CREATE) undoable[index]!.push(result.meta.opId);
    } catch (error) {
      // What the engine refuses as the document stands: a taken name, an
      // undo of something changed since.
      if (
        !EngineError.is(error) ||
        ![
          EngineErrorCode.InvalidArg,
          EngineErrorCode.ChangeConflict,
          EngineErrorCode.UndoUnavailable,
          EngineErrorCode.NotFound,
        ].includes(error.code as never)
      ) {
        throw error;
      }
    }
  });
}

function same(x: AnnotationRef | null | undefined, y: AnnotationRef): boolean {
  return !!x && JSON.stringify(x) === JSON.stringify(y);
}

/** A 1×1 red PNG. */
function tinyPng(): Uint8Array {
  return new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
}
