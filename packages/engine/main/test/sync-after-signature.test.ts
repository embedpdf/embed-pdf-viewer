/**
 * A signature that completes puts the session on new bytes: the signed
 * file. Its sync starts over there, as on a copy opened on that file: the
 * same keys, the same file version, nothing written since, and the records
 * of the file before are refused. The signing reads no key of the bytes it
 * leaves.
 */
import { createHash } from 'node:crypto';

import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  decodeSyncKey,
  encodeSyncKey,
  semanticEqual,
  type Annotation,
  type AnnotationRef,
  type FormFieldRef,
  type PageRef,
  type SyncChange,
} from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';

import { clientSync, serverSync, refuse } from './helpers/syncHandles';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import {
  annotationsByKey,
  keyText,
  listed,
  shownAt,
  sortedSnapshot,
  syncFile,
} from './helpers/syncNetwork';
import { readPageKeys } from '../../services/src/features/sync/internal/readPageKeys';

// Each read of a page's keys: the same function, watched.
vi.mock('../../services/src/features/sync/internal/readPageKeys', async (importOriginal) => {
  const original =
    await importOriginal<typeof import('../../services/src/features/sync/internal/readPageKeys')>();
  return { readPageKeys: vi.fn(original.readPageKeys) };
});

/** Stands in for a signer's CMS: the local engine checks its place and size, not who signed. */
const FAKE_CMS = new Uint8Array([0x30, 3, 2, 1, 1]);
const SIG: FormFieldRef = { kind: 'fqn', name: 'sig' };

let engine: LocalEngine;
/** The sync file, with a signature field no one signed. */
let file: Uint8Array;
let pageRef: PageRef;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  const made = await syncFile(engine);
  pageRef = made.page;
  const doc = await engine.open(
    { kind: 'bytes', id: 'sync-after-signature-file', bytes: made.bytes.slice() },
    as('author'),
  );
  await doc.forms.create({
    kind: 'signature',
    name: 'sig',
    widgets: [{ page: pageRef, rect: { x: 50, y: 500, width: 200, height: 70 } }],
  });
  file = await doc.download();
  await doc.close();
});

afterAll(async () => {
  await engine.destroy();
});

beforeEach(() => {
  vi.mocked(readPageKeys).mockClear();
});

let copies = 0;
const id = (label: string) => `sync-after-signature-${label}-${++copies}`;
function as(userId: string) {
  return { sync: 'client' as const, scope: ['*'], identity: { userId, displayName: userId } };
}

/** A copy of `bytes`, as an app opens it. */
function openCopy(label: string, userId: string, bytes: Uint8Array = file) {
  return engine.open({ kind: 'bytes', id: id(label), bytes: bytes.slice() }, as(userId));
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

/** Sign the file's signature field: the session moves to the signed bytes. */
async function sign(doc: LocalDocumentHandle): Promise<void> {
  const prepared = await doc.signatures.prepare({ field: SIG });
  const result = await doc.signatures.complete({
    signingId: prepared.signingId,
    expectedVersion: prepared.expectedVersion,
    cms: FAKE_CMS,
  });
  expect(result.status).toBe('completed');
}

async function find(
  doc: LocalDocumentHandle,
  test: (annotation: Annotation) => boolean,
): Promise<AnnotationRef> {
  const found = (await listed(doc, pageRef)).find(test);
  if (!found) throw new Error('the document lacks an annotation the test names');
  return found.ref;
}

const noteOf = (doc: LocalDocumentHandle) =>
  find(doc, (annotation) => annotation.nm === 'file-note');
const circleOf = (doc: LocalDocumentHandle) =>
  find(doc, (annotation) => annotation.subtype === 'circle');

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

/**
 * Writes that leave the signer's table unlike a fresh one: a circle whose
 * key is a name only the records hold, the file's note written three times,
 * the file's square deleted. What `signer` sent for them.
 */
async function editBeforeSigning(signer: LocalDocumentHandle): Promise<SyncChange[]> {
  const sent = listen(signer);
  const page = signer.page(pageRef);
  await page.annotations.create({
    subtype: 'circle',
    rect: { x: 200, y: 200, width: 30, height: 30 },
    nm: null,
  });
  for (const contents of ['one', 'two', 'three']) {
    await page.annotations.update(await noteOf(signer), { contents });
  }
  await page.annotations.delete(
    await find(signer, (annotation) => annotation.subtype === 'square'),
  );
  await settled();
  expect(sent).toHaveLength(5);
  return sent;
}

test('signing releases storage for the old base, the signed file needs a fresh open', async () => {
  const release = vi.fn();
  const doc = await engine.open(
    { kind: 'bytes', bytes: file.slice() },
    {
      ...as('ann'),
      sync: 'server',
      syncStorage: {
        async acquire() {
          return {
            async load() {
              return null;
            },
            async commit() {
              return 'stored';
            },
            release,
          };
        },
      },
    },
  );
  try {
    const sync = serverSync(doc);
    await sign(doc);
    expect(sync.recovery?.state).toBe('reopen');
    expect(release).toHaveBeenCalledTimes(1);
    await expect(sync.snapshot()).rejects.toMatchObject({ details: { reason: 'needs-new-base' } });
  } finally {
    await doc.close();
  }
});

test('signing waits for submissions, respects cancellation and preserves retries on the signed base', async () => {
  const doc = await engine.open(
    { kind: 'bytes', bytes: file.slice() },
    { ...as('ann'), sync: 'server' },
  );
  try {
    const sync = serverSync(doc);
    const original = await doc.version();
    const edit = () => doc.page(pageRef).annotations.update(named, { contents: 'pending' });
    const named = await noteOf(doc);
    await edit();
    const answer = refuse((await sync.pending())[0]!);
    await expect(doc.signatures.prepare({ field: SIG })).rejects.toMatchObject({
      code: 'Conflict',
      details: { reason: 'pending-submissions' },
    });
    expect(await doc.version()).toEqual(original);
    await sync.answer(answer);
    const first = await doc.signatures.prepare({ field: SIG });
    await doc.signatures.cancel(first.signingId);
    const prepared = await doc.signatures.prepare({ field: SIG });
    const input = {
      signingId: prepared.signingId,
      expectedVersion: prepared.expectedVersion,
      cms: FAKE_CMS,
    };
    expect((await doc.signatures.complete(input)).status).toBe('completed');
    await expect(sync.answer(answer)).rejects.toMatchObject({
      details: { reason: 'other-version' },
    });
    const signed = await doc.version();
    expect(signed).not.toEqual(original);
    expect((await sync.snapshot()).base).toEqual(signed);
    await edit();
    expect((await doc.signatures.complete(input)).status).toBe('already-completed');
    const pending = await sync.pending();
    expect(pending).toHaveLength(1);
    expect(pending[0]!.change.base).toEqual(signed);
    await sync.answer(refuse(pending[0]!));
  } finally {
    await doc.close();
  }
});

describe('doc.sync after a signature completed in the session', () => {
  test('the signer and a copy opened on the signed file name every annotation alike, with nothing written since', async () => {
    const signer = await openCopy('signer', 'signer');
    await editBeforeSigning(signer);
    const circleBefore = await keyText(signer, await circleOf(signer));
    expect(decodeSyncKey(circleBefore)).toMatchObject({ kind: 'named' });
    expect((await signer.sync.snapshot()).records).toHaveLength(3);

    await sign(signer);
    const fresh = await openCopy('fresh', 'fresh', await signer.download());

    const version = await fresh.version();
    expect(await signer.version()).toEqual(version);
    expect(await signer.sync.snapshot()).toEqual({ base: version, records: [], resources: {} });
    expect(await fresh.sync.snapshot()).toEqual({ base: version, records: [], resources: {} });
    // The circle has no name in the signed file: both know it by its ref there.
    const circleNow = await keyText(signer, await circleOf(signer));
    expect(decodeSyncKey(circleNow)).toMatchObject({ kind: 'base' });
    expect(circleNow).toBe(await keyText(fresh, await circleOf(fresh)));
    await expectSame([signer, fresh], 'after the signature');
    await closeAll(signer, fresh);
  });

  test('a write on either reaches the other, whatever was written before the signature', async () => {
    const signer = await openCopy('signer', 'signer');
    const fromSigner = await editBeforeSigning(signer);
    await sign(signer);
    const fresh = await openCopy('fresh', 'fresh', await signer.download());
    const fromFresh = listen(fresh);
    const before = fromSigner.length;

    // The note's first record on the signed file: the signer wrote it three
    // times before, on the file that is gone.
    const noteKey = await keyText(fresh, await noteOf(fresh));
    await fresh.page(pageRef).annotations.update(await noteOf(fresh), { contents: 'from fresh' });
    await settled();
    const fromNote = await signer.sync.apply(fromFresh[0]!);
    expect(fromNote.applied.map((record) => encodeSyncKey(record.key))).toEqual([noteKey]);
    expect(await contentsAt(signer, noteKey)).toBe('from fresh');

    // The circle the signer made before, written on the signed file.
    const circleKey = await keyText(signer, await circleOf(signer));
    await signer.page(pageRef).annotations.update(await circleOf(signer), {
      contents: 'from the signer',
    });
    await settled();
    expect(fromSigner).toHaveLength(before + 1);
    expect(fromSigner.at(-1)!.base).toEqual(await fresh.version());
    const fromCircle = await fresh.sync.apply(fromSigner.at(-1)!);
    expect(fromCircle.applied.map((record) => encodeSyncKey(record.key))).toEqual([circleKey]);
    expect(await contentsAt(fresh, circleKey)).toBe('from the signer');
    expect((await listed(fresh, pageRef)).filter((a) => a.subtype === 'circle')).toHaveLength(1);

    await expectSame([signer, fresh], 'after a write on each');
    await closeAll(signer, fresh);
  });

  test('the records of the file before the signature are refused, by the signer too', async () => {
    const signer = await openCopy('signer', 'signer');
    const other = await openCopy('other', 'other');
    const fromOther = listen(other);
    await other.page(pageRef).annotations.update(await noteOf(other), { contents: 'from other' });
    await settled();
    const fromSigner = await editBeforeSigning(signer);
    const snapshotBefore = await signer.sync.snapshot();

    await sign(signer);
    const fresh = await openCopy('fresh', 'fresh', await signer.download());
    const otherVersion = { code: 'Conflict', details: { reason: 'other-version' } };
    for (const doc of [signer, fresh]) {
      await expect(doc.sync.apply(fromOther[0]!)).rejects.toMatchObject(otherVersion);
      await expect(doc.sync.apply(fromSigner[0]!)).rejects.toMatchObject(otherVersion);
      await expect(doc.sync.apply(snapshotBefore)).rejects.toMatchObject(otherVersion);
    }
    // Nothing was applied on either.
    await expectSame([signer, fresh], 'after the refusals');
    // And the signed file's records, by a copy of the file before.
    await signer.page(pageRef).annotations.update(await noteOf(signer), { contents: 'signed' });
    await settled();
    await expect(other.sync.apply(fromSigner.at(-1)!)).rejects.toMatchObject(otherVersion);
    expect(await contentsAt(other, await keyText(other, await noteOf(other)))).toBe('from other');
    await closeAll(signer, other, fresh);
  });

  test('a file opened with a saved layer, then signed: the signed file holds the layer, and its version names no layer', async () => {
    const maker = await engine.open(
      { kind: 'layerBytes', id: id('layer-maker'), baseBytes: file.slice() },
      as('maker'),
    );
    await maker.page(pageRef).annotations.create({
      subtype: 'text',
      rect: iconRect(100, 100),
      contents: 'from the layer',
      nm: 'layer-note',
    });
    const layer = await maker.downloadLayer();
    await maker.close();

    const signer = await engine.open(
      {
        kind: 'layerBytes',
        id: id('layered-signer'),
        baseBytes: file.slice(),
        layer: { kind: 'artifact', bytes: layer.slice() },
      },
      as('signer'),
    );
    const hash = createHash('sha256').update(layer).digest('hex');
    expect((await signer.sync.snapshot()).base).toEqual({
      ...(await signer.version()),
      layerSha256: hash,
    });

    await sign(signer);
    const fresh = await openCopy('fresh', 'fresh', await signer.download());
    expect((await signer.sync.snapshot()).base).toEqual(await fresh.version());
    expect((await signer.sync.snapshot()).base).not.toHaveProperty('layerSha256');

    const sent = listen(signer);
    const layerNote = await find(signer, (annotation) => annotation.nm === 'layer-note');
    await signer.page(pageRef).annotations.update(layerNote, { contents: 'after the signature' });
    await settled();
    const applied = await fresh.sync.apply(sent[0]!);
    expect(applied.applied).toHaveLength(1);
    await expectSame([signer, fresh], 'after a write on the signed file');
    await closeAll(signer, fresh);
  });

  test("the signing reads no page's keys, and the next need reads them from the signed file", async () => {
    // Signing before the first lookup leaves the page keys unread.
    const quiet = await openCopy('quiet', 'quiet');
    await sign(quiet);
    await quiet.page(pageRef).annotations.update(await noteOf(quiet), { contents: 'signed' });
    expect(vi.mocked(readPageKeys)).toHaveBeenCalledTimes(1);
    await quiet.close();

    // A document whose pages were read: read again, once, after the signature.
    const read = await openCopy('read', 'read');
    await read.sync.keyOf(await noteOf(read));
    vi.mocked(readPageKeys).mockClear();
    await sign(read);
    expect(vi.mocked(readPageKeys)).not.toHaveBeenCalled();
    const key = await read.sync.keyOf(await noteOf(read));
    expect(key).toMatchObject({ kind: 'named', name: 'file-note' });
    await read.sync.keyOf(await circleOrNote(read));
    expect(vi.mocked(readPageKeys)).toHaveBeenCalledTimes(1);
    await read.close();
  });
});

/** Any annotation of the page: a second lookup on a page already read. */
const circleOrNote = (doc: LocalDocumentHandle) => find(doc, () => true);
