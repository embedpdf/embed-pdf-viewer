/**
 * Cases every `doc.sync` has to answer, wherever it keeps its tables: a
 * listener added after edits, a file opened with a saved layer, a local
 * write that meets an apply, and a stamp replaced right after its write.
 * Where the answer is not decided, a test states what this engine does
 * today and says so, so a change to it shows.
 */
import { createHash } from 'node:crypto';

import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  DEFAULT_BUNDLE_LIMITS,
  EngineErrorCode,
  decodeSyncKey,
  encodeSyncKey,
  semanticEqual,
  type AnnotationRef,
  type BundleLimits,
  type PageRef,
  type SyncChange,
  type SyncRecord,
  type SyncSnapshot,
  type WorkerResponse,
} from '@embedpdf/engine-core/runtime';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { WorkerHost } from '@embedpdf/engine-services';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { clientSync } from './helpers/syncHandles';
import { LocalEngine, type LocalDocumentHandle } from '../src/index';
import {
  annotationsByKey,
  keyText,
  listed,
  makePng,
  shownAt,
  sortedSnapshot,
  syncFile,
} from './helpers/syncNetwork';

let engine: LocalEngine;
let nextLimits: Partial<BundleLimits> | undefined;
let original: Uint8Array;
let pageRef: PageRef;
let NOTE: string;
let REPLY: string;
let SQUARE: string;

beforeAll(async () => {
  // Exercise the same ownership transfer as a module worker in both directions.
  const runtime = await createPdfRuntime({ prefer: 'wasm' });
  const listeners = new Set<(message: WorkerResponse) => void>();
  const host = new WorkerHost(runtime, (pack) => {
    const message = structuredClone(pack.payload, { transfer: [...pack.transfer] });
    for (const listener of listeners) listener(message);
  });
  engine = LocalEngine.fromTransport({
    transport: {
      send(pack) {
        const message = structuredClone(pack.payload, { transfer: [...pack.transfer] });
        if (message.kind === 'sync.apply' && nextLimits) {
          const limits = { ...DEFAULT_BUNDLE_LIMITS, ...nextLimits };
          nextLimits = undefined;
          queueMicrotask(() => host.receive({ ...message, limits }));
        } else queueMicrotask(() => host.receive(message));
      },
      onMessage(listener) {
        listeners.add(listener);
        return () => listeners.delete(listener);
      },
      async terminate() {
        listeners.clear();
      },
    },
  });
  ({ bytes: original, page: pageRef, NOTE, REPLY, SQUARE } = await syncFile(engine));
});

afterAll(async () => {
  await engine.destroy();
});

let copies = 0;
const id = (label: string) => `sync-acceptance-${label}-${++copies}`;
const as = (userId: string) => ({
  sync: 'client' as const,
  scope: ['*'],
  identity: { userId, displayName: userId },
});

/** A copy of the file, as an app opens it from its bytes. */
function openCopy(label: string, userId: string): Promise<LocalDocumentHandle> {
  return engine.open({ kind: 'bytes', id: id(label), bytes: original.slice() }, as(userId));
}

/** Every change `doc` sends from now on. Adding the handler starts the sync. */
function listen(doc: LocalDocumentHandle): SyncChange[] {
  const sent: SyncChange[] = [];
  clientSync(doc).onChange((change) => {
    sent.push(change);
  });
  return sent;
}

/** After a write: what was queued to run once its events were published has run. */
const settled = () => new Promise((done) => setTimeout(done, 0));

async function refAt(doc: LocalDocumentHandle, key: string): Promise<AnnotationRef> {
  for (const annotation of await listed(doc, pageRef)) {
    if ((await keyText(doc, annotation.ref)) === key) return annotation.ref;
  }
  throw new Error(`nothing shows under ${key}`);
}

function recordAt(records: SyncChange | SyncSnapshot, key: string): SyncRecord | undefined {
  return records.records.find((record) => encodeSyncKey(record.key) === key);
}

const contentsAt = async (doc: LocalDocumentHandle, key: string) =>
  (await shownAt(doc, pageRef, key))?.contents;

/** The devices show the same annotations and hold the same records. */
async function expectSame(docs: readonly LocalDocumentHandle[], context: string): Promise<void> {
  const [first, ...rest] = docs;
  const shown = await annotationsByKey(first!, pageRef);
  const records = sortedSnapshot(await first!.sync.snapshot());
  for (const [index, doc] of rest.entries()) {
    const theirShown = await annotationsByKey(doc, pageRef);
    const theirRecords = sortedSnapshot(await doc.sync.snapshot());
    const label = `${context}, device ${index + 1}`;
    // The deep compare names what differs.
    if (!semanticEqual(theirShown, shown)) expect(theirShown, label).toEqual(shown);
    if (!semanticEqual(theirRecords, records)) expect(theirRecords, label).toEqual(records);
  }
}

async function closeAll(...docs: LocalDocumentHandle[]): Promise<void> {
  for (const doc of docs) await doc.close();
}

describe('a reply removed in the batch that edited it', () => {
  test('the editor, a live peer and a reopened snapshot restore the same reply', async () => {
    const editor = await openCopy('editor', 'editor');
    const peer = await openCopy('peer', 'peer');
    const restored = await openCopy('restored', 'restored');
    const other = await openCopy('other', 'other');
    try {
      const sent = listen(editor);
      const note = await refAt(editor, NOTE);
      const child = await refAt(editor, REPLY);
      await editor.page(pageRef).annotations.update(child, { contents: 'old' });
      await editor.apply({
        ops: [
          { type: 'annotations.update', ref: child, patch: { contents: 'edited' } },
          { type: 'annotations.delete', ref: note },
        ],
      });
      await settled();
      const saved = await editor.sync.snapshot();
      expect(recordAt(saved, REPLY)).toEqual(recordAt(sent[1]!, REPLY));
      await peer.sync.apply(sent[1]!);
      await restored.sync.apply(saved);
      for (const contents of ['first', 'newer']) {
        await other.page(pageRef).annotations.update(await refAt(other, NOTE), { contents });
      }
      const newer = await other.sync.snapshot();
      for (const doc of [editor, peer, restored]) {
        await doc.sync.apply(newer);
        expect((await doc.sync.apply(sent[0]!)).superseded).toHaveLength(1);
        expect(await contentsAt(doc, REPLY)).toBe('edited');
      }
      await expectSame([editor, peer, restored], 'parent returned');
    } finally {
      await closeAll(editor, peer, restored, other);
    }
  });

  test('a new attached reply sent with a parent delete survives transfer, undo and redo', async () => {
    const doc = await openCopy('new-reply', 'editor');
    try {
      const sent = listen(doc);
      const note = await refAt(doc, NOTE);
      const file = new Uint8Array([1, 2, 3, 4]);
      const { meta } = await doc.apply({
        ops: [
          {
            type: 'annotations.create',
            page: pageRef,
            data: {
              subtype: 'file-attachment',
              rect: iconRect(10, 10),
              file: { name: 'example.bin' },
              reply: { to: note },
            },
            resources: { file: file.slice() },
          },
          { type: 'annotations.delete', ref: note },
        ],
      });
      await settled();
      const saved = await doc.sync.snapshot();
      expect(Object.values(saved.resources)).toEqual([file]);
      expect(saved.resources).toEqual(sent[0]!.resources);
      const child = saved.records.find((r) => r.data?.subtype === 'file-attachment')!;
      expect(child.data?.reply?.to).toEqual(decodeSyncKey(NOTE));
      const undo = await doc.apply({ undoOf: meta.opId });
      expect(recordAt(await doc.sync.snapshot(), encodeSyncKey(child.key))?.data).toBeNull();
      await doc.apply({ undoOf: undo.meta.opId });
      const redone = await doc.sync.snapshot();
      expect(recordAt(redone, encodeSyncKey(child.key))?.data).toEqual(child.data);
      expect(redone.resources).toEqual(saved.resources);
    } finally {
      await doc.close();
    }
  });

  test('undo and redo of the batch keep the reply at the revision of the last write', async () => {
    const doc = await openCopy('undo-batch', 'editor');
    try {
      const original = await contentsAt(doc, REPLY);
      const changed = await doc.apply({
        ops: [
          {
            type: 'annotations.update',
            ref: await refAt(doc, REPLY),
            patch: { contents: 'edited' },
          },
          { type: 'annotations.delete', ref: await refAt(doc, NOTE) },
        ],
      });
      const undo = await doc.apply({ undoOf: changed.meta.opId });
      expect(await contentsAt(doc, REPLY)).toBe(original);
      await doc.apply({ undoOf: undo.meta.opId });
      expect(await shownAt(doc, pageRef, REPLY)).toBeNull();
      expect(recordAt(await doc.sync.snapshot(), REPLY)).toMatchObject({
        rev: { n: 3 },
        data: { contents: 'edited' },
      });
    } finally {
      await doc.close();
    }
  });
});

describe('transferring resources that wait for a parent', () => {
  test('each writer can retain a file even when another writer has filled their byte limit', async () => {
    const from = await openCopy('from', 'from');
    const to = await openCopy('to', 'to');
    const restored = await openCopy('restored', 'restored');
    try {
      const sent = listen(from);
      const page = from.page(pageRef).annotations;
      const { annotation } = await page.create({ subtype: 'text', rect: iconRect(10, 10) });
      for (const byte of [1, 2]) {
        await page.create(
          {
            subtype: 'file-attachment',
            rect: iconRect(10, 50),
            file: { name: byte + '.bin' },
            reply: { to: annotation.ref },
          },
          { resources: { file: new Uint8Array(9 * 1024).fill(byte) } },
        );
      }
      await settled();
      const [parent, first, second] = sent;
      const sync = clientSync(to);
      const author = { identity: { userId: 'from' }, scope: ['*'] };
      nextLimits = { bundleBytes: 16 * 1024 };
      expect((await sync.apply(first!, { author })).waiting).toHaveLength(1);
      const before = await sync.snapshot();
      nextLimits = { bundleBytes: 16 * 1024 };
      expect((await sync.apply(second!, { author })).dropped).toEqual([
        { record: second!.records[0], reason: 'waiting-full', authorId: 'from' },
      ]);
      expect(await sync.snapshot()).toEqual(before);
      nextLimits = { bundleBytes: 16 * 1024 };
      const other = { identity: { userId: 'other' }, scope: ['*'] };
      expect((await sync.apply(second!, { author: other })).waiting).toHaveLength(1);
      const together = (await from.sync.snapshot()).resources;
      expect(Object.keys(together)).toHaveLength(2);
      expect((await sync.snapshot()).resources).toEqual(together);
      // A trusted reload can span transfers. It recovers the first writer's
      // allowance from the stamped row, even before its parent arrives.
      const replay = clientSync(restored);
      nextLimits = { bundleBytes: 16 * 1024 };
      await replay.apply(before);
      nextLimits = { bundleBytes: 16 * 1024 };
      expect((await replay.apply(second!, { author })).dropped).toEqual([
        { record: second!.records[0], reason: 'waiting-full', authorId: 'from' },
      ]);
      nextLimits = { bundleBytes: 16 * 1024 };
      expect((await replay.apply(second!)).waiting).toHaveLength(1);
      expect((await replay.snapshot()).resources).toEqual(together);
      for (const target of [sync, replay]) {
        await target.apply(parent!);
        for (const reply of [first!, second!]) {
          expect(await target.refOf(reply.records[0]!.key)).not.toBeNull();
        }
        expect((await target.snapshot()).resources).toEqual(together);
      }
    } finally {
      nextLimits = undefined;
      await closeAll(from, to, restored);
    }
  });

  test.each(['stamp', 'file-attachment'] as const)(
    'two %s replies keep their shared bytes through two snapshots',
    async (subtype) => {
      const from = await openCopy('from', 'from');
      const to = await openCopy('to', 'to');
      try {
        const page = from.page(pageRef).annotations;
        const { annotation: parent } = await page.create({
          subtype: 'text',
          contents: 'parent',
          rect: iconRect(10, 10),
        });
        const reply = { to: parent.ref };
        const drawing = makePng(8, 4, [255, 0, 0, 255]);
        for (const x of [50, 100]) {
          if (subtype === 'stamp') {
            await page.create(
              { subtype, reply, rect: { x, y: 50, width: 160, height: 80 }, name: 'Approved' },
              { resources: { appearance: drawing.slice() } },
            );
          } else {
            await page.create(
              { subtype, reply, rect: iconRect(x, 50), file: { name: 'shared.bin' } },
              { resources: { file: new Uint8Array([5, 4, 3]) } },
            );
          }
        }
        const snap = await from.sync.snapshot();
        const children = snap.records.filter((r) => r.data?.subtype === subtype);
        const note = snap.records.find((r) => r.data?.subtype === 'text')!;
        expect(children).toHaveLength(2);
        const { resources } = snap;
        // Keep the write queued. Once dispatched a worker can commit
        // before it receives the caller's abort.
        const reading = to.sync.snapshot();
        const cancelled = to.sync.apply({ ...snap, records: children });
        cancelled.abort();
        await expect(cancelled).rejects.toThrow();
        await reading;
        nextLimits = { resourceBytes: 1 };
        await expect(to.sync.apply({ ...snap, records: children })).rejects.toMatchObject({
          code: EngineErrorCode.PayloadTooLarge,
          details: { limit: 'resourceBytes' },
        });
        expect((await to.sync.snapshot()).records).toHaveLength(0);
        expect(Object.keys(resources)).toHaveLength(1);
        const sync = clientSync(to);
        const writers = ['Ana', 'Carol'].map((userId) => ({ identity: { userId }, scope: ['*'] }));
        for (const [i, child] of children.entries()) {
          const result = await sync.apply({ ...snap, records: [child] }, { author: writers[i]! });
          expect(result.waiting).toEqual([child]);
        }
        for (let i = 0; i < 2; i++) {
          const saved = await to.sync.snapshot();
          expect(saved.resources).toEqual(resources);
          for (const [id, bytes] of Object.entries(saved.resources)) {
            expect('sha256-' + createHash('sha256').update(bytes).digest('hex')).toBe(id);
            structuredClone(bytes, { transfer: [bytes.buffer as ArrayBuffer] });
            expect(bytes.byteLength).toBe(0);
          }
        }
        const remove = (record: SyncRecord) => ({
          ...record,
          rev: { ...record.rev, n: 2 },
          data: null,
          resources: {},
        });
        const removal = remove(children[0]!);
        const deleted = await sync.apply(
          { ...snap, records: [removal], resources: {} },
          {
            author: writers[0]!,
          },
        );
        expect(deleted.applied).toEqual([removal]);
        expect((await to.sync.snapshot()).resources).toEqual(resources);
        await to.sync.apply({ ...snap, records: [note], resources: {} });
        expect((await listed(to, pageRef)).filter((a) => a.subtype === subtype)).toHaveLength(1);
        expect((await to.annotations.export()).resources).toMatchObject(resources);
        // A later job's limit does not include visible resources already in the PDF.
        nextLimits = { resourceBytes: 1 };
        await to.sync.apply({ ...snap, records: [note], resources: {} });
        // Visible records keep the same resource identity as waiting ones.
        // Neither the caller's buffer nor an older row can replace its bytes.
        const copy = await to.sync.snapshot();
        const resource = Object.values(copy.resources)[0]!;
        resource.fill(0);
        await to.sync.apply({ ...snap, records: children, resources: copy.resources });
        expect((await to.sync.snapshot()).resources).toEqual(resources);
        await to.sync.apply({ ...snap, records: [remove(children[1]!)], resources: {} });
        expect((await to.sync.snapshot()).resources).toEqual({});
      } finally {
        await closeAll(from, to);
      }
    },
  );
});

describe('a listener added after edits', () => {
  // Opening with sync tracks each write, even if the first listener
  // arrives after the annotation was changed back to its original value.
  test.each(['the older record first', 'the snapshot first'] as const)(
    'A to B and back to A before the first listener, then an older B arrives: %s',
    async (order) => {
      const late = await openCopy('a-b-a-late', 'late');
      const other = await openCopy('a-b-a-other', 'other');
      const otherSent = listen(other);

      const note = await refAt(late, NOTE);
      await late.page(pageRef).annotations.update(note, { contents: 'B' });
      await late.page(pageRef).annotations.update(note, { contents: 'note' });
      await other.page(pageRef).annotations.update(await refAt(other, NOTE), { contents: 'B' });
      await settled();
      expect(recordAt(otherSent[0]!, NOTE)?.rev.n).toBe(1);

      listen(late);
      const snapshot = await late.sync.snapshot();
      // Restoring the original value still advances the revision.
      expect(recordAt(snapshot, NOTE)?.data?.contents).toBe('note');
      expect(recordAt(snapshot, NOTE)?.rev.n).toBe(2);

      let older;
      if (order === 'the older record first') {
        older = await late.sync.apply(otherSent[0]!);
        await other.sync.apply(snapshot);
      } else {
        await other.sync.apply(snapshot);
        older = await late.sync.apply(otherSent[0]!);
      }
      expect(older.superseded).toHaveLength(1);
      await settled();
      await expectSame([late, other], order);
      expect(await contentsAt(late, NOTE)).toBe('note');
      await closeAll(late, other);
    },
  );

  test('a create and its delete before the first listener: no change ever names the key', async () => {
    const late = await openCopy('create-delete', 'late');
    const { annotation: circle } = await late.page(pageRef).annotations.create({
      subtype: 'circle',
      rect: { x: 200, y: 200, width: 30, height: 30 },
    });
    // A key this engine minted: no other device can make one like it.
    const key = await keyText(late, circle.ref);
    expect(decodeSyncKey(key)).toMatchObject({ kind: 'named', name: circle.nm });
    await late.page(pageRef).annotations.delete(circle.ref);

    const sent = listen(late);
    const snapshot = await late.sync.snapshot();
    // A snapshot includes the tombstone even when no handler saw the create.
    expect(recordAt(snapshot, key)).toMatchObject({ data: null, rev: { n: 2 } });

    const other = await openCopy('create-delete-other', 'other');
    await other.sync.apply(snapshot);
    expect(await shownAt(other, pageRef, key)).toBeNull();
    await expectSame([late, other], 'after the snapshot');
    expect(sent).toEqual([]);
    await closeAll(late, other);
  });

  test('a snapshot taken between a create and its delete: the delete reaches whoever got the create', async () => {
    const late = await openCopy('snapshot-between', 'late');
    const other = await openCopy('snapshot-between-other', 'other');
    const { annotation: circle } = await late.page(pageRef).annotations.create({
      subtype: 'circle',
      rect: { x: 200, y: 200, width: 30, height: 30 },
    });
    const key = await keyText(late, circle.ref);

    // The first snapshot leaves the device with the create in it: what
    // comes after has to be counted, whether or not a snapshot starts the
    // sync.
    const first = await late.sync.snapshot();
    await other.sync.apply(first);
    expect(await shownAt(other, pageRef, key)).not.toBeNull();

    await late.page(pageRef).annotations.delete(circle.ref);
    const second = await late.sync.snapshot();
    await other.sync.apply(second);
    expect(await shownAt(other, pageRef, key)).toBeNull();
    // The older create, again, brings nothing back.
    const again = await other.sync.apply(first);
    expect(again.applied).toEqual([]);
    expect(await shownAt(other, pageRef, key)).toBeNull();
    await expectSame([late, other], 'after both snapshots');
    await closeAll(late, other);
  });
});

describe('a file opened with a saved layer', () => {
  /** The file's edits saved as a layer: a circle made there, and the note given a new name. */
  async function savedLayer(): Promise<Uint8Array> {
    const doc = await engine.open(
      { kind: 'layerBytes', id: id('layer-maker'), baseBytes: original.slice() },
      as('maker'),
    );
    await doc.page(pageRef).annotations.create({
      subtype: 'circle',
      rect: { x: 200, y: 200, width: 30, height: 30 },
      nm: 'layer-circle',
    });
    await doc.page(pageRef).annotations.update(await refAt(doc, NOTE), { nm: 'renamed-note' });
    const layer = await doc.downloadLayer();
    await doc.close();
    return layer;
  }

  function openWithLayer(label: string, userId: string, layer: Uint8Array) {
    return engine.open(
      {
        kind: 'layerBytes',
        id: id(label),
        baseBytes: original.slice(),
        layer: { kind: 'artifact', bytes: layer.slice() },
      },
      as(userId),
    );
  }

  async function refNamed(doc: LocalDocumentHandle, nm: string): Promise<AnnotationRef> {
    const found = (await listed(doc, pageRef)).find((annotation) => annotation.nm === nm);
    if (!found) throw new Error(`no annotation named ${nm}`);
    return found.ref;
  }

  test('the keys and the snapshot start from the file and its layer as opened', async () => {
    const layer = await savedLayer();
    const a = await openWithLayer('layer-a', 'a', layer);
    const b = await openWithLayer('layer-b', 'b', layer);

    // Nothing differs from the file as opened: the layer is part of it.
    expect((await a.sync.snapshot()).records).toEqual([]);
    // The circle the layer made, and the note it renamed, are keyed by the
    // names they have as opened.
    const circleKey = await keyText(a, await refNamed(a, 'layer-circle'));
    const noteKey = await keyText(a, await refNamed(a, 'renamed-note'));
    expect(decodeSyncKey(circleKey)).toMatchObject({ kind: 'named', name: 'layer-circle' });
    expect(decodeSyncKey(noteKey)).toMatchObject({ kind: 'named', name: 'renamed-note' });
    expect(noteKey).not.toBe(NOTE);
    expect(await annotationsByKey(b, pageRef)).toEqual(await annotationsByKey(a, pageRef));

    // A write on one reaches the other by those keys.
    const aSent = listen(a);
    listen(b);
    await a.page(pageRef).annotations.update(await refNamed(a, 'layer-circle'), {
      contents: 'from a',
    });
    await a.page(pageRef).annotations.update(await refNamed(a, 'renamed-note'), {
      contents: 'from a',
    });
    await settled();
    for (const change of aSent) await b.sync.apply(change);
    expect(await contentsAt(b, circleKey)).toBe('from a');
    expect(await contentsAt(b, noteKey)).toBe('from a');
    await expectSame([a, b], 'after the writes');
    await closeAll(a, b);
  });

  // Records belong to the file as opened, and the layer is part of it: a
  // copy opened without the layer doesn't know the note's new name, and
  // would show a second note. `version()` names the saved bytes only, so
  // the records carry the layer's hash beside it.
  test('a copy opened without the layer refuses the records of a copy opened with it, and the other way round', async () => {
    const layer = await savedLayer();
    const layered = await openWithLayer('with-layer', 'layered', layer);
    const plain = await openCopy('without-layer', 'plain');
    expect(await plain.version()).toEqual(await layered.version());

    const fromLayered = listen(layered);
    const fromPlain = listen(plain);
    await layered.page(pageRef).annotations.update(await refNamed(layered, 'renamed-note'), {
      contents: 'from the layer',
    });
    await plain.page(pageRef).annotations.update(await refAt(plain, NOTE), {
      contents: 'from the plain copy',
    });
    await settled();
    const hash = createHash('sha256').update(layer).digest('hex');
    expect(fromLayered[0]!.base).toEqual({ ...(await layered.version()), layerSha256: hash });
    expect(fromPlain[0]!.base).toEqual(await plain.version());
    expect((await layered.sync.snapshot()).base).toEqual(fromLayered[0]!.base);

    const otherVersion = { code: 'Conflict', details: { reason: 'other-version' } };
    await expect(plain.sync.apply(fromLayered[0]!)).rejects.toMatchObject(otherVersion);
    await expect(layered.sync.apply(fromPlain[0]!)).rejects.toMatchObject(otherVersion);
    await expect(plain.sync.apply(await layered.sync.snapshot())).rejects.toMatchObject(
      otherVersion,
    );
    // Nothing was applied on either.
    expect(await contentsAt(plain, NOTE)).toBe('from the plain copy');
    const notes = (await listed(plain, pageRef)).filter(
      (annotation) => annotation.subtype === 'text' && !annotation.reply,
    );
    expect(notes.map((note) => note.nm)).toEqual(['file-note']);
    await closeAll(layered, plain);
  });

  test('a copy opened with another layer refuses them too', async () => {
    const layer = await savedLayer();
    const layered = await openWithLayer('one-layer', 'one', layer);
    // The same edits made again are another layer: its circle is another object.
    const other = await openWithLayer('other-layer', 'other', await savedLayer());

    const sent = listen(layered);
    await layered.page(pageRef).annotations.update(await refNamed(layered, 'layer-circle'), {
      contents: 'from one layer',
    });
    await settled();
    expect(sent[0]!.base.layerSha256).not.toBe((await other.sync.snapshot()).base.layerSha256);
    await expect(other.sync.apply(sent[0]!)).rejects.toMatchObject({
      code: 'Conflict',
      details: { reason: 'other-version' },
    });
    await closeAll(layered, other);
  });
});

describe('a local write that meets an apply', () => {
  // The two writes are asked for in one turn, so neither answers before
  // the other is on its way: whatever plans the apply has to see the
  // delete, or find out at the write, and every device ends the same.
  test.each(['the delete first', 'the apply first'] as const)(
    'a new reply from elsewhere, and a local delete of what it answers: %s',
    async (order) => {
      const here = await openCopy('new-reply-here', 'here');
      const there = await openCopy('new-reply-there', 'there');
      const hereSent = listen(here);
      const thereSent = listen(there);

      const { annotation: reply } = await there.page(pageRef).annotations.create({
        subtype: 'text',
        rect: iconRect(60, 60),
        contents: 'reply',
        reply: { to: await refAt(there, SQUARE) },
      });
      await settled();
      const replyKey = await keyText(there, reply.ref);

      const square = await refAt(here, SQUARE);
      const remove = () => here.page(pageRef).annotations.delete(square);
      const apply = () => here.sync.apply(thereSent[0]!);
      const [result] =
        order === 'the delete first'
          ? [(await Promise.all([remove(), apply()]))[1]]
          : [(await Promise.all([apply(), remove()]))[0]];
      await settled();
      // After the delete, the reply waits for what it answers; before it,
      // the reply is made and the delete takes it.
      expect(result.waiting).toHaveLength(order === 'the delete first' ? 1 : 0);
      expect(result.applied).toHaveLength(order === 'the delete first' ? 0 : 1);
      expect(await shownAt(here, pageRef, SQUARE)).toBeNull();
      expect(await shownAt(here, pageRef, replyKey)).toBeNull();

      for (const change of hereSent) await there.sync.apply(change);
      await settled();
      expect(await shownAt(there, pageRef, replyKey)).toBeNull();
      await expectSame([here, there], order);
      await closeAll(here, there);
    },
  );

  test.each(['the delete first', 'the apply first'] as const)(
    'a change from elsewhere to a reply, and a local delete of what it answers: %s',
    async (order) => {
      const here = await openCopy('changed-reply-here', 'here');
      const there = await openCopy('changed-reply-there', 'there');
      const hereSent = listen(here);
      const thereSent = listen(there);

      await there.page(pageRef).annotations.update(await refAt(there, REPLY), {
        contents: 'changed there',
      });
      await settled();

      const note = await refAt(here, NOTE);
      const remove = () => here.page(pageRef).annotations.delete(note);
      const apply = () => here.sync.apply(thereSent[0]!);
      const [result] =
        order === 'the delete first'
          ? [(await Promise.all([remove(), apply()]))[1]]
          : [(await Promise.all([apply(), remove()]))[0]];
      await settled();
      // After the delete, the changed reply waits for its note; before it,
      // the change is written and the delete takes the reply.
      expect(result.waiting).toHaveLength(order === 'the delete first' ? 1 : 0);
      expect(result.applied).toHaveLength(order === 'the delete first' ? 0 : 1);
      expect(await shownAt(here, pageRef, NOTE)).toBeNull();
      expect(await shownAt(here, pageRef, REPLY)).toBeNull();

      for (const change of hereSent) await there.sync.apply(change);
      await settled();
      expect(await shownAt(there, pageRef, REPLY)).toBeNull();
      await expectSame([here, there], order);
      await closeAll(here, there);
    },
  );
});

describe('a stamp replaced right after its write', () => {
  const RED = makePng(8, 4, [255, 0, 0, 255]);
  const BLUE = makePng(8, 4, [0, 0, 255, 255]);

  /** Each resource a change names, with bytes whose hash is its id. */
  function expectBytesFor(change: SyncChange): void {
    for (const record of change.records) {
      for (const resource of Object.values(record.resources)) {
        const bytes = change.resources[resource!];
        expect(bytes, `the bytes of ${resource}`).toBeDefined();
        const sha = createHash('sha256').update(bytes!).digest('hex');
        expect(`sha256-${sha}`).toBe(resource);
      }
    }
  }

  /** The drawing of each stamp `doc` shows, as an export carries it. */
  async function drawings(doc: LocalDocumentHandle): Promise<number[][]> {
    const bundle = await doc.annotations.export();
    return Object.values(bundle.resources).map((bytes) => Array.from(bytes));
  }

  test.each(['replaced', 'deleted'] as const)(
    'the change of the create carries the first drawing when the stamp is %s before the create answers',
    async (then) => {
      const here = await openCopy(`stamp-${then}-here`, 'here');
      const there = await openCopy(`stamp-${then}-there`, 'there');
      const hereSent = listen(here);

      // The ref is known before the create answers, so the second write is
      // asked for in the same turn.
      await here.objectNumbers.reserve(1);
      const objectNumber = here.objectNumbers.take()!;
      const ref: AnnotationRef = { kind: 'objectNumber', page: pageRef, objectNumber };
      const page = here.page(pageRef);
      const create = page.annotations.create(
        { subtype: 'stamp', rect: { x: 100, y: 500, width: 160, height: 80 }, name: 'Approved' },
        { resources: { appearance: RED }, objectNumber },
      );
      const next =
        then === 'replaced'
          ? page.annotations.update(ref, {}, { resources: { appearance: BLUE } })
          : page.annotations.delete(ref);
      await Promise.all([create, next]);
      await settled();

      expect(hereSent).toHaveLength(2);
      const [made, after] = hereSent as [SyncChange, SyncChange];
      expectBytesFor(made);
      expectBytesFor(after);
      const key = encodeSyncKey(made.records[0]!.key);

      // The create alone shows the first drawing elsewhere.
      await there.sync.apply(made);
      expect(await shownAt(there, pageRef, key)).not.toBeNull();
      const first = await drawings(there);
      expect(first).toHaveLength(1);
      expect(first[0]).toEqual(Array.from(Object.values(made.resources)[0]!));

      await there.sync.apply(after);
      if (then === 'replaced') {
        const second = await drawings(there);
        expect(second).toHaveLength(1);
        expect(second[0]).not.toEqual(first[0]);
      } else {
        expect(await shownAt(there, pageRef, key)).toBeNull();
      }
      await expectSame([here, there], then);
      await closeAll(here, there);
    },
  );
});
