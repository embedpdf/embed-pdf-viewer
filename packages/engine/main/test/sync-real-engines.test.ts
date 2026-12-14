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
import { creatables, iconRect } from '@embedpdf/engine-core/conformance';
import {
  EngineError,
  EngineErrorCode,
  decodeSyncKey,
  encodeSyncKey,
  semanticEqual,
  type AnnotationRef,
  type DocumentEvent,
  type PageRef,
  type SyncChange,
} from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { clientSync } from './helpers/syncHandles';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import {
  Random,
  SyncNetwork,
  annotationsByKey,
  expectVisibleRecords,
  keyText,
  listed,
  mixedBatch,
  randomEdit,
  shownAt,
  sortedSnapshot,
  syncFile,
  tinyPng,
} from './helpers/syncNetwork';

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
  ({ bytes: original, page: pageRef, NOTE, NOTE_POPUP, REPLY, SQUARE } = await syncFile(engine));
});

afterAll(async () => {
  await engine.destroy();
});

let copies = 0;
async function openCopy(
  label: string,
  userId = 'user',
  bytes = original,
): Promise<LocalDocumentHandle> {
  return engine.open(
    { kind: 'bytes', id: `sync-real-${label}-${++copies}`, bytes: bytes.slice() },
    { sync: 'client' as const, scope: ['*'], identity: { userId, displayName: userId } },
  );
}

const network = (devices: number) => SyncNetwork.open(engine, original, pageRef, devices);

/** The annotation a device shows under `key`. */
async function refAt(
  doc: LocalDocumentHandle,
  key: string,
  page = pageRef,
): Promise<AnnotationRef> {
  for (const annotation of await listed(doc, page)) {
    const shown = await doc.sync.keyOf(annotation.ref);
    if (shown && encodeSyncKey(shown) === key && (await doc.sync.refOf(shown))) {
      return annotation.ref;
    }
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
      const ref = (await doc.sync.refOf(decodeSyncKey(key)!))!;
      expect(await keyText(doc, ref)).toBe(key);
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
    expect(await keyText(a!, await refAt(a!, NOTE))).toBe(NOTE);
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
    const stop = clientSync(doc).onChange((change) => {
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
    expect(keysOf(changes[0])).toEqual([await keyText(doc, annotation.ref)]);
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
      clientSync(doc).onChange(() => {
        throw new Error('handler failed');
      });
      clientSync(doc).onChange(async () => {
        throw new Error('async handler failed');
      });
      const got: SyncChange[] = [];
      clientSync(doc).onChange((change) => {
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
    clientSync(doc).onChange((change) => {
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
  test.each([0, 90, 180, 270] as const)(
    'a mixed batch on a %i degree page keeps one final value per key through undo and redo',
    async (rotation) => {
      const file = await syncFile(engine, rotation);
      const net = await SyncNetwork.open(engine, file.bytes, file.page, 2);
      const editor = net.devices[0]!;
      const random = new Random(rotation);
      try {
        const square = await refAt(editor, file.SQUARE, file.page);
        const reply = await refAt(editor, file.REPLY, file.page);
        const before = await annotationsByKey(editor, file.page);
        const batch = await net.edit(0, (doc) =>
          mixedBatch(doc, file.page, square, reply, 'final'),
        );
        expect(batch.changes).toHaveLength(1);
        const records = batch.changes[0]!.records;
        expect(records).toHaveLength(3);
        expect(records.find((r) => encodeSyncKey(r.key) === file.SQUARE)).toMatchObject({
          rev: { n: 1 },
          data: { contents: 'final' },
        });
        expect(records.find((r) => encodeSyncKey(r.key) === file.REPLY)?.data).toBeNull();
        expect(records.some((r) => r.data?.contents === 'created in batch')).toBe(true);
        const after = await annotationsByKey(editor, file.page);
        await net.deliverAll(random, { repeat: 0.25 });
        await net.expectConverged();
        const undo = await net.edit(0, (doc) => doc.apply({ undoOf: batch.result.meta.opId }));
        await net.deliverAll(random, { repeat: 0.25 });
        expect(await annotationsByKey(editor, file.page)).toEqual(before);
        await net.expectConverged();
        await net.edit(0, (doc) => doc.apply({ undoOf: undo.result.meta.opId }));
        await net.deliverAll(random, { repeat: 0.25 });
        expect(await annotationsByKey(editor, file.page)).toEqual(after);
        await net.expectConverged();
      } finally {
        await net.close();
      }
    },
  );

  test('ends every device the same after random edits delivered in any order, some twice', async () => {
    const files = [];
    for (const rotation of [0, 90, 180, 270] as const) files.push(await syncFile(engine, rotation));
    for (const seed of seedsToRun()) {
      const random = new Random(seed);
      const file = files[(seed >>> 0) % files.length]!;
      const net = await SyncNetwork.open(engine, file.bytes, file.page, 2 + random.int(3));
      const undoable = net.devices.map(() => [] as string[]);
      const edits = 20 + random.int(20);
      const boundary = random.int(edits);
      const reopened = await openCopy('snapshot', 'user', file.bytes);
      const observed = random.int(net.devices.length);
      const delivered: SyncChange[] = [];
      try {
        for (let step = 0; step < edits; step++) {
          const index = random.int(net.devices.length);
          await net.edit(index, (doc) => randomEdit(doc, file.page, random, undoable[index]!));
          if (step === boundary) {
            await reopened.sync.apply(await net.devices[observed]!.sync.snapshot());
            await expectVisibleRecords(reopened, file.page);
            // Messages still queued for this device and all later local
            // changes also reach its reopened copy, in a different order.
            delivered.push(...net.pending.filter((m) => m.to === observed).map((m) => m.change));
            for (const device of net.devices)
              clientSync(device).onChange((change) => {
                delivered.push(change);
              });
          }
          while (net.pending.length > 0 && random.chance(0.5)) {
            await net.deliver(net.pending[random.int(net.pending.length)]!, random.chance(0.25));
          }
        }
        await net.deliverAll(random, { repeat: 0.25 });
        await net.expectConverged(`seed ${seed}:`);
        for (const change of delivered.reverse()) {
          await reopened.sync.apply(change);
          await expectVisibleRecords(reopened, file.page);
        }
        const live = net.devices[observed]!;
        const saved = await live.sync.snapshot();
        const restored = await reopened.sync.snapshot();
        expect(semanticEqual(sortedSnapshot(restored), sortedSnapshot(saved))).toBe(true);
        expect(restored.resources).toEqual(saved.resources);
        expect(
          semanticEqual(
            await annotationsByKey(live, file.page),
            await annotationsByKey(reopened, file.page),
          ),
        ).toBe(true);
      } catch (error) {
        throw new Error(`seed ${seed}: ${(error as Error).stack ?? error}`);
      } finally {
        await reopened.close();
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

  describe.each(['trusted', 'checked'] as const)('popup creation with %s delivery', (mode) => {
    test.each([
      { before: false, requested: true },
      { before: true, requested: false },
      { before: false, requested: false },
      { before: true, requested: undefined },
    ])('note open $before, popup open $requested', async ({ before, requested }) => {
      const net = await SyncNetwork.open(engine, original, pageRef, 2, mode);
      try {
        const { changes: notes } = await net.edit(0, (_, page) =>
          page.annotations.create({ subtype: 'text', rect: iconRect(100, 100), open: before }),
        );
        const note = keysOf(notes[0])[0]!;
        await net.deliverAll(new Random(1));
        const { changes } = await net.edit(1, async (doc, page) =>
          page.annotations.create({
            subtype: 'popup',
            rect: { x: 200, y: 200, width: 120, height: 60 },
            parent: await refAt(doc, note),
            open: requested,
          }),
        );
        const popup = keysOf(changes[0])[0]!;
        const open = requested ?? before;
        expect(keysOf(changes[0])).toEqual(open === before ? [popup] : [popup, note]);
        expect(changes[0]!.records[0]!.data).not.toHaveProperty('open');
        await net.deliverAll(new Random(2));
        await net.expectConverged();
        for (const device of net.devices) {
          expect(await shownAt(device, pageRef, note)).toMatchObject({
            open,
            userId: 'user-0',
            modifiedBy: open === before ? 'user-0' : 'user-1',
          });
          expect(await shownAt(device, pageRef, popup)).toMatchObject({ open });
        }
      } finally {
        await net.close();
      }
    });
  });

  test('opening a popup attributes its note to the opener and undo restores the exact attribution', async () => {
    const net = await network(2);
    try {
      const first = net.devices[0]!;
      const before = await shownAt(first, pageRef, NOTE);
      const { result } = await net.edit(0, async (_, page) =>
        page.annotations.update(await refAt(first, NOTE_POPUP), { open: true }),
      );
      await net.deliverAll(new Random(5));
      await net.expectConverged();
      expect(await shownAt(first, pageRef, NOTE)).toMatchObject({
        modifiedBy: 'user-0',
        open: true,
      });
      await net.edit(0, (doc) => doc.apply({ undoOf: result.meta.opId }));
      await net.deliverAll(new Random(8));
      await net.expectConverged();
      expect(await shownAt(first, pageRef, NOTE)).toEqual(before);
    } finally {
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

describe('doc.sync: a popup comes back with its link to its note, or not at all', () => {
  /**
   * What a device's file holds, as an incremental save writes it: equal when
   * nothing was written. The second half of the file's `/ID` is left out: a
   * save of a changed file gives it a new one each time.
   */
  const bytesOf = async (doc: LocalDocumentHandle) =>
    Buffer.from(await doc.download({ mode: 'incremental' }))
      .toString('latin1')
      .replace(/(\/ID\s*\[\s*<[0-9A-Fa-f]*>\s*)<[0-9A-Fa-f]*>/g, '$1<>');
  const popupFor = (note: AnnotationRef) => ({
    subtype: 'popup' as const,
    rect: { x: 300, y: 300, width: 120, height: 60 },
    parent: note,
  });
  const leftAlone = [expect.objectContaining({ type: 'skipped', op: 'annotations.restore' })];

  test("the redo of a popup's create after its note changed is left alone: no record, and no device shows the popup", async () => {
    // The note changes on the device that redoes, then on another device.
    for (const changedBy of [0, 1]) {
      const net = await network(2);
      const [ann] = net.devices;
      const note = await net.edit(0, (_, page) =>
        page.annotations.create({
          subtype: 'text',
          rect: iconRect(100, 100),
          contents: 'question',
        }),
      );
      const noteKey = await keyText(ann!, note.result.annotation.ref);
      const created = await net.edit(0, (_, page) =>
        page.annotations.create(popupFor(note.result.annotation.ref)),
      );
      const popupKey = await keyText(ann!, created.result.annotation.ref);
      await net.deliverAll(new Random(1));
      const undo = await net.edit(0, (doc) => doc.apply({ undoOf: created.result.meta.opId }));
      await net.deliverAll(new Random(2));
      const changer = net.devices[changedBy]!;
      await net.edit(changedBy, async (_, page) =>
        page.annotations.update(await refAt(changer, noteKey), { contents: 'question, changed' }),
      );
      await net.deliverAll(new Random(3));

      const bytes = await bytesOf(ann!);
      const sent = net.sent[0]!.length;
      const redo = await net.edit(0, (doc) => doc.apply({ undoOf: undo.result.meta.opId }));
      expect(redo.result.items).toEqual(leftAlone);
      expect(redo.changes).toEqual([]);
      expect(net.sent[0]!.length).toBe(sent);
      expect(await bytesOf(ann!)).toBe(bytes);

      await net.deliverAll(new Random(4));
      await net.expectConverged(`changed by ${changedBy}:`);
      for (const device of net.devices) {
        expect(await shownAt(device, pageRef, popupKey)).toBeNull();
        expect(await shownAt(device, pageRef, noteKey)).toMatchObject({
          contents: 'question, changed',
          popup: null,
        });
      }
      await net.close();
    }
  });

  test("the undo of a popup's delete after its note changed is left alone: no record, and no device shows the popup", async () => {
    for (const changedBy of [0, 1]) {
      const net = await network(2);
      const [ann] = net.devices;
      const removed = await net.edit(0, async (_, page) =>
        page.annotations.delete(await refAt(ann!, NOTE_POPUP)),
      );
      await net.deliverAll(new Random(1));
      const changer = net.devices[changedBy]!;
      await net.edit(changedBy, async (_, page) =>
        page.annotations.update(await refAt(changer, NOTE), { contents: 'note, changed' }),
      );
      await net.deliverAll(new Random(2));

      const bytes = await bytesOf(ann!);
      const sent = net.sent[0]!.length;
      const undo = await net.edit(0, (doc) => doc.apply({ undoOf: removed.result.meta.opId }));
      expect(undo.result.items).toEqual(leftAlone);
      expect(undo.changes).toEqual([]);
      expect(net.sent[0]!.length).toBe(sent);
      expect(await bytesOf(ann!)).toBe(bytes);

      await net.deliverAll(new Random(3));
      await net.expectConverged(`changed by ${changedBy}:`);
      for (const device of net.devices) {
        expect(await shownAt(device, pageRef, NOTE_POPUP)).toBeNull();
        expect(await shownAt(device, pageRef, NOTE)).toMatchObject({
          contents: 'note, changed',
          popup: null,
        });
      }
      await net.close();
    }
  });

  test("the undo of a popup's delete when its note has another popup by then is left alone: the note keeps its one popup", async () => {
    // The other popup is made on the device that undoes, then on another device.
    for (const madeBy of [0, 1]) {
      const net = await network(2);
      const [ann] = net.devices;
      const removed = await net.edit(0, async (_, page) =>
        page.annotations.delete(await refAt(ann!, NOTE_POPUP)),
      );
      await net.deliverAll(new Random(1));
      const maker = net.devices[madeBy]!;
      const other = await net.edit(madeBy, async (_, page) =>
        page.annotations.create(popupFor(await refAt(maker, NOTE))),
      );
      const otherKey = await keyText(maker, other.result.annotation.ref);
      await net.deliverAll(new Random(2));

      const bytes = await bytesOf(ann!);
      const undo = await net.edit(0, (doc) => doc.apply({ undoOf: removed.result.meta.opId }));
      expect(undo.result.items).toEqual(leftAlone);
      expect(undo.changes).toEqual([]);
      expect(await bytesOf(ann!)).toBe(bytes);

      await net.deliverAll(new Random(3));
      await net.expectConverged(`made by ${madeBy}:`);
      for (const device of net.devices) {
        const popups = (await listed(device, pageRef)).filter((a) => a.subtype === 'popup');
        expect(popups).toHaveLength(1);
        expect(await shownAt(device, pageRef, NOTE_POPUP)).toBeNull();
        expect(await shownAt(device, pageRef, otherKey)).toMatchObject({ parent: { key: NOTE } });
        expect(await shownAt(device, pageRef, NOTE)).toMatchObject({ popup: { key: otherKey } });
      }
      await net.close();
    }
  });

  test('with the note as the delete left it, the popup comes back linked on every device, the bytes as before', async () => {
    const net = await network(2);
    const [ann] = net.devices;
    // The undo of the file popup's delete.
    const beforeDelete = await bytesOf(ann!);
    const removed = await net.edit(0, async (_, page) =>
      page.annotations.delete(await refAt(ann!, NOTE_POPUP)),
    );
    await net.deliverAll(new Random(1));
    const undo = await net.edit(0, (doc) => doc.apply({ undoOf: removed.result.meta.opId }));
    expect(undo.result.items).toEqual([expect.objectContaining({ type: 'annotations.restore' })]);
    expect(await bytesOf(ann!)).toBe(beforeDelete);
    await net.deliverAll(new Random(2));
    await net.expectConverged('undo of the delete:');
    for (const device of net.devices) {
      expect(await shownAt(device, pageRef, NOTE_POPUP)).toMatchObject({ parent: { key: NOTE } });
      expect(await shownAt(device, pageRef, NOTE)).toMatchObject({ popup: { key: NOTE_POPUP } });
    }

    // The redo of a popup's create, for a note of its own.
    const note = await net.edit(0, (_, page) =>
      page.annotations.create({ subtype: 'text', rect: iconRect(100, 100), contents: 'question' }),
    );
    const noteKey = await keyText(ann!, note.result.annotation.ref);
    const created = await net.edit(0, (_, page) =>
      page.annotations.create(popupFor(note.result.annotation.ref)),
    );
    const popupKey = await keyText(ann!, created.result.annotation.ref);
    const afterCreate = await bytesOf(ann!);
    await net.deliverAll(new Random(3));
    const undoCreate = await net.edit(0, (doc) => doc.apply({ undoOf: created.result.meta.opId }));
    await net.deliverAll(new Random(4));
    const redo = await net.edit(0, (doc) => doc.apply({ undoOf: undoCreate.result.meta.opId }));
    expect(redo.result.items).toEqual([expect.objectContaining({ type: 'annotations.restore' })]);
    expect(await bytesOf(ann!)).toBe(afterCreate);
    await net.deliverAll(new Random(5));
    await net.expectConverged('redo of the create:');
    for (const device of net.devices) {
      expect(await shownAt(device, pageRef, popupKey)).toMatchObject({ parent: { key: noteKey } });
      expect(await shownAt(device, pageRef, noteKey)).toMatchObject({ popup: { key: popupKey } });
    }
    await net.close();
  });

  test('the undo of a delete of the note itself brings it back with its popup and its reply, linked, the bytes as before', async () => {
    const net = await network(2);
    const [ann] = net.devices;
    const before = await bytesOf(ann!);
    const removed = await net.edit(0, async (_, page) =>
      page.annotations.delete(await refAt(ann!, NOTE)),
    );
    await net.deliverAll(new Random(1));
    const undo = await net.edit(0, (doc) => doc.apply({ undoOf: removed.result.meta.opId }));
    expect(undo.result.items).toEqual([expect.objectContaining({ type: 'annotations.restore' })]);
    expect(await bytesOf(ann!)).toBe(before);
    await net.deliverAll(new Random(2));
    await net.expectConverged();
    for (const device of net.devices) {
      expect(await shownAt(device, pageRef, NOTE)).toMatchObject({ popup: { key: NOTE_POPUP } });
      expect(await shownAt(device, pageRef, NOTE_POPUP)).toMatchObject({ parent: { key: NOTE } });
      expect(await shownAt(device, pageRef, REPLY)).toMatchObject({ reply: { to: { key: NOTE } } });
    }
    await net.close();
  });
});
