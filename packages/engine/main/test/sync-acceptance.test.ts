/**
 * Cases every `doc.sync` has to answer, wherever it keeps its tables: a
 * sync that starts after edits, a file opened with a saved layer, a local
 * write that meets an apply, and a stamp replaced right after its write.
 * Where the answer is not decided, a test states what this engine does
 * today and says so, so a change to it shows.
 */
import { createHash } from 'node:crypto';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  decodeSyncKey,
  encodeSyncKey,
  semanticEqual,
  type AnnotationRef,
  type PageRef,
  type SyncChange,
  type SyncRecord,
  type SyncSnapshot,
} from '@embedpdf/engine-core/runtime';
import { iconRect } from '@embedpdf/engine-core/conformance';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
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
let original: Uint8Array;
let pageRef: PageRef;
let NOTE: string;
let REPLY: string;
let SQUARE: string;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  ({ bytes: original, page: pageRef, NOTE, REPLY, SQUARE } = await syncFile(engine));
});

afterAll(async () => {
  await engine.destroy();
});

let copies = 0;
const id = (label: string) => `sync-acceptance-${label}-${++copies}`;
const as = (userId: string) => ({ scope: ['*'], identity: { userId, displayName: userId } });

/** A copy of the file, as an app opens it from its bytes. */
function openCopy(label: string, userId: string): Promise<LocalDocumentHandle> {
  return engine.open({ kind: 'bytes', id: id(label), bytes: original.slice() }, as(userId));
}

/** Every change `doc` sends from now on. Adding the handler starts the sync. */
function listen(doc: LocalDocumentHandle): SyncChange[] {
  const sent: SyncChange[] = [];
  doc.sync.onChange((change) => {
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

describe('a sync that starts after edits', () => {
  // Not decided: whether a sync that starts late counts each write made
  // before it (what this engine does: it keeps keys and revisions from
  // open), or starts its history at the first sync call, where what came
  // before is one change from the file as opened. Both end with every
  // device the same; they differ in which of two writes made at the same
  // moment wins.
  test.each(['the older record first', 'the snapshot first'] as const)(
    'A to B and back to A before the sync starts, then an older B arrives: %s',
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
      // Today the late device sends the note as the file has it, at the
      // revision of its two writes. A history that starts here would send
      // nothing for it.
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
      // Today the late device's A wins. A history that starts at the first
      // sync call gives B.
      expect(await contentsAt(late, NOTE)).toBe('note');
      await closeAll(late, other);
    },
  );

  test('a create and its delete before the sync starts: no change ever names the key', async () => {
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
    // Today the snapshot carries the delete. Nothing before it named the
    // key, so no record anywhere can bring the circle back; a history that
    // starts here would leave the record out.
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
