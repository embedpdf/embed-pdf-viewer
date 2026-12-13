/**
 * The saved layer a document was opened with is part of the file its
 * records belong to, whether the layer came as bytes or as a file on disk
 * (Node, on the native runtime). Its hash is worked out once, when a sync
 * job or a write a handler listens to first needs it: a document that
 * never syncs never hashes its layer.
 */
import { createHash } from 'node:crypto';
import { mkdtemp, rm, writeFile } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, beforeEach, describe, expect, test, vi } from 'vitest';
import type { Annotation, AnnotationRef, PageRef, SyncChange } from '@embedpdf/engine-core/runtime';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';
import { sha256HexOf, sha256HexOfFile } from '../../services/src/runtime/digest';
import { annotationsByKey, listed, sortedSnapshot, syncFile } from './helpers/syncNetwork';

// Each hash the worker takes of bytes or of a file: the same functions, watched.
vi.mock('../../services/src/runtime/digest', async (importOriginal) => {
  const original = await importOriginal<typeof import('../../services/src/runtime/digest')>();
  return {
    ...original,
    sha256HexOf: vi.fn(original.sha256HexOf),
    sha256HexOfFile: vi.fn(original.sha256HexOfFile),
  };
});

let engine: LocalEngine;
let dir: string;
let basePath: string;
let layerPath: string;
let baseBytes: Uint8Array;
let layerBytes: Uint8Array;
let pageRef: PageRef;
/** Whether this machine has the native runtime: only it opens a file from disk. */
let available = false;

let copies = 0;
const id = (label: string) => `sync-layer-file-${label}-${++copies}`;
const as = (userId: string) => ({
  sync: true,
  scope: ['*'],
  identity: { userId, displayName: userId },
});

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'native' } });
  dir = await mkdtemp(join(tmpdir(), 'epdf-sync-layer-file-'));
  basePath = join(dir, 'base.pdf');
  layerPath = join(dir, 'layer.bin');
  ({ bytes: baseBytes, page: pageRef } = await syncFile(engine));
  await writeFile(basePath, baseBytes);
  let maker: LocalDocumentHandle;
  try {
    maker = await engine.open({ kind: 'layerFile', id: id('maker'), basePath }, as('maker'));
  } catch (error) {
    if (!/native Node runtime|Native runtime/.test(String(error))) throw error;
    console.warn('layer file sync tests skipped: native runtime unavailable');
    return;
  }
  // The layer: a circle made over the file.
  await maker.page(pageRef).annotations.create({
    subtype: 'circle',
    rect: { x: 200, y: 200, width: 30, height: 30 },
    nm: 'layer-circle',
  });
  layerBytes = await maker.downloadLayer();
  await maker.close();
  await writeFile(layerPath, layerBytes);
  available = true;
});

afterAll(async () => {
  await engine.destroy();
  await rm(dir, { recursive: true, force: true });
});

beforeEach(() => {
  vi.mocked(sha256HexOf).mockClear();
  vi.mocked(sha256HexOfFile).mockClear();
});

/** The file and its layer, both read from disk. */
const openOnFiles = (label: string) =>
  engine.open(
    {
      kind: 'layerFile',
      id: id(label),
      basePath,
      layer: { kind: 'artifact-file', path: layerPath },
    },
    as(label),
  );

/** The same file and layer, both as bytes. */
const openOnBytes = (label: string) =>
  engine.open(
    {
      kind: 'layerBytes',
      id: id(label),
      baseBytes: baseBytes.slice(),
      layer: { kind: 'artifact', bytes: layerBytes.slice() },
    },
    as(label),
  );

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

/** Found without `doc.sync`: a lookup there is a use of the sync. */
async function find(
  doc: LocalDocumentHandle,
  test: (annotation: Annotation) => boolean,
): Promise<AnnotationRef> {
  const found = (await listed(doc, pageRef)).find(test);
  if (!found) throw new Error('the document lacks an annotation the test names');
  return found.ref;
}
const circleOf = (doc: LocalDocumentHandle) => find(doc, (a) => a.nm === 'layer-circle');
const noteOf = (doc: LocalDocumentHandle) => find(doc, (a) => a.nm === 'file-note');

/** How often the worker hashed the layer's bytes. */
const layerBytesHashed = () =>
  vi
    .mocked(sha256HexOf)
    .mock.calls.filter(([, , bytes]) => bytes.byteLength === layerBytes.byteLength).length;

describe('doc.sync on a document opened with a saved layer, as a file or as bytes', () => {
  test('a layer file and the same layer as bytes are one file: each names the layer by its hash, once, and takes the other’s records', async () => {
    if (!available) return;
    const onFiles = await openOnFiles('files');
    const onBytes = await openOnBytes('bytes');
    const hash = createHash('sha256').update(layerBytes).digest('hex');
    const fromFiles = listen(onFiles);
    const fromBytes = listen(onBytes);

    const base = { ...(await onFiles.version()), layerSha256: hash };
    expect(await onBytes.version()).toEqual(await onFiles.version());
    expect((await onFiles.sync.snapshot()).base).toEqual(base);
    expect((await onBytes.sync.snapshot()).base).toEqual(base);

    await onFiles.page(pageRef).annotations.update(await circleOf(onFiles), {
      contents: 'from the files',
    });
    await onBytes.page(pageRef).annotations.update(await noteOf(onBytes), {
      contents: 'from the bytes',
    });
    await settled();
    expect(fromFiles[0]!.base).toEqual(base);
    expect(fromBytes[0]!.base).toEqual(base);
    expect((await onBytes.sync.apply(fromFiles[0]!)).applied).toHaveLength(1);
    expect((await onFiles.sync.apply(fromBytes[0]!)).applied).toHaveLength(1);

    expect(await annotationsByKey(onBytes, pageRef)).toEqual(
      await annotationsByKey(onFiles, pageRef),
    );
    expect(sortedSnapshot(await onBytes.sync.snapshot())).toEqual(
      sortedSnapshot(await onFiles.sync.snapshot()),
    );
    // Each layer was hashed once, for all of the above.
    expect(vi.mocked(sha256HexOfFile)).toHaveBeenCalledTimes(1);
    expect(layerBytesHashed()).toBe(1);
    await onFiles.close();
    await onBytes.close();
  });

  test('a document that never syncs never hashes its layer, whatever it writes', async () => {
    if (!available) return;
    for (const open of [openOnFiles, openOnBytes]) {
      const doc = await open('quiet');
      // A delete keeps its records also before the sync starts, so what it
      // took can come back; its undo and a plain update follow.
      const { meta } = await doc.page(pageRef).annotations.delete(await circleOf(doc));
      await doc.apply({ undoOf: meta.opId });
      await doc.page(pageRef).annotations.update(await noteOf(doc), { contents: 'changed' });
      expect(vi.mocked(sha256HexOfFile)).not.toHaveBeenCalled();
      expect(layerBytesHashed()).toBe(0);
      await doc.close();
    }
  });

  test('a write asked for while no handler listens names no file; the next one a handler gets does', async () => {
    if (!available) return;
    const doc = await openOnFiles('late');
    const { meta } = await doc.page(pageRef).annotations.delete(await circleOf(doc));
    expect(vi.mocked(sha256HexOfFile)).not.toHaveBeenCalled();

    const sent = listen(doc);
    await doc.apply({ undoOf: meta.opId });
    await settled();
    expect(sent).toHaveLength(1);
    expect(sent[0]!.base.layerSha256).toBe(createHash('sha256').update(layerBytes).digest('hex'));
    expect(vi.mocked(sha256HexOfFile)).toHaveBeenCalledTimes(1);
    await doc.close();
  });
});
