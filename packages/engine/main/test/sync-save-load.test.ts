import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import {
  EngineErrorCode,
  encodeSyncKey,
  toPageRef,
  type Annotation,
  type AnnotationRef,
  type PageRef,
  type SyncSnapshot,
} from '@embedpdf/engine-core/runtime';
import { iconRect } from '@embedpdf/engine-core/conformance';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));
const helloWorld = resolve(here, 'fixtures', 'hello_world.pdf');

/**
 * Save and load, from end to end, on a real engine: everything a session
 * changed, stored as rows and applied to the file as it was opened, gives
 * the same annotations. The edits come before any sync call: the table is
 * kept from the moment the document opens.
 */
describe('doc.sync: save and load (engine-local, wasm runtime)', () => {
  let engine: LocalEngine;
  /** The file an app stores: two comments, one with a reply and a popup. */
  let original: Uint8Array;
  let pageRef: PageRef;
  let opened = 0;

  const open = async (bytes: Uint8Array): Promise<LocalDocumentHandle> =>
    engine.open(
      { kind: 'bytes', id: `sync-save-load-${++opened}`, bytes: bytes.slice() },
      {
        scope: ['*'],
        identity: { userId: 'alice', displayName: 'Alice' },
      },
    );

  beforeAll(async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await open(new Uint8Array(await readFile(helloWorld)));
    const { pages } = await doc.pages.list();
    pageRef = toPageRef(pages[0]!.ref.objectNumber);
    const page = doc.page(pageRef);
    const { annotation: answered } = await page.annotations.create({
      subtype: 'text',
      rect: iconRect(300, 300),
      contents: 'answered',
    });
    await page.annotations.create({
      subtype: 'popup',
      rect: { x: 330, y: 300, width: 150, height: 80 },
      parent: answered.ref,
    });
    await page.annotations.create({
      subtype: 'text',
      rect: iconRect(300, 300),
      contents: 'reply',
      reply: { to: answered.ref },
    });
    await page.annotations.create({
      subtype: 'text',
      rect: iconRect(100, 300),
      contents: 'other',
    });
    original = await doc.download();
    await doc.close();
  });

  afterAll(async () => {
    await engine.destroy();
  });

  test('a snapshot applied to the file as it was opened gives the same annotations', async () => {
    const a = await open(original);
    const page = a.page(pageRef);
    const fromFile = (await page.annotations.list()).annotations;
    const answered = withContents(fromFile, 'answered');
    const other = withContents(fromFile, 'other');

    // Edits, before any sync call.
    const { annotation: stamp } = await page.annotations.create(
      { subtype: 'stamp', rect: { x: 100, y: 500, width: 160, height: 80 }, name: 'Approved' },
      { resources: { appearance: makePng(8, 4, [255, 0, 0, 255]) } },
    );
    const { annotation: unnamed } = await page.annotations.create({
      subtype: 'square',
      rect: { x: 60, y: 60, width: 80, height: 40 },
      nm: null,
    });
    expect(unnamed.nm).toBeNull();
    await page.annotations.update(answered.ref, { nm: 'renamed-comment' });
    await page.annotations.delete(other.ref);

    const saved = await a.sync.snapshot();
    expect(saved.base).toEqual(await a.version());
    // One row per key the session changed: the stamp, the square, the renamed comment, the delete.
    expect(saved.records.map((record) => encodeSyncKey(record.key)).sort()).toEqual(
      [stamp.ref, unnamed.ref, answered.ref, other.ref]
        .map((ref) => encodeSyncKey(a.sync.keyOf(ref)!))
        .sort(),
    );
    const removed = saved.records.find(
      (record) => encodeSyncKey(record.key) === encodeSyncKey(a.sync.keyOf(other.ref)!),
    );
    expect(removed?.data).toBeNull();
    // The stamp's drawing travels beside the rows, once.
    const stampRecord = saved.records.find((record) => record.data?.subtype === 'stamp');
    expect(stampRecord?.resources.appearance).toBeDefined();
    expect(Object.keys(saved.resources)).toEqual([stampRecord!.resources.appearance]);

    // Stored as rows, and loaded on the file as it was opened.
    const stored = rowsOf(saved);
    const b = await open(original);
    const result = await b.sync.apply(stored);
    expect(result.dropped).toEqual([]);
    expect(result.waiting).toEqual([]);
    expect(result.applied).toHaveLength(4);

    expect(await annotationsByKey(b, pageRef)).toEqual(await annotationsByKey(a, pageRef));
    // The stamp's drawing included.
    expect(await stampDrawings(b)).toEqual(await stampDrawings(a));
    // And everything that differs from the file is the same rows again.
    expect(sorted(await b.sync.snapshot())).toEqual(sorted(saved));

    await a.close();
    await b.close();
  });

  test('the same rows applied to another file are refused, and nothing is applied', async () => {
    const a = await open(original);
    const page = a.page(pageRef);
    await page.annotations.create({
      subtype: 'square',
      rect: { x: 60, y: 60, width: 80, height: 40 },
    });
    const saved = await a.sync.snapshot();
    await a.close();

    const other = await open(new Uint8Array(await readFile(helloWorld)));
    const before = (await other.page(pageRef).annotations.list()).annotations;
    await expect(other.sync.apply(rowsOf(saved))).rejects.toMatchObject({
      code: EngineErrorCode.Conflict,
      details: { reason: 'other-version' },
    });
    expect((await other.page(pageRef).annotations.list()).annotations).toEqual(before);
    await other.close();
  });
});

function withContents(annotations: readonly Annotation[], contents: string): Annotation {
  const found = annotations.find(
    (annotation) => 'contents' in annotation && annotation.contents === contents,
  );
  if (!found) throw new Error(`no annotation says "${contents}"`);
  return found;
}

/** A snapshot as an app stores it and reads it back: JSON rows, the bytes kept apart. */
function rowsOf(snapshot: SyncSnapshot): SyncSnapshot {
  return {
    base: snapshot.base,
    records: JSON.parse(JSON.stringify(snapshot.records)),
    resources: Object.fromEntries(
      Object.entries(snapshot.resources).map(([id, bytes]) => [id, new Uint8Array(bytes)]),
    ),
  };
}

function sorted(snapshot: SyncSnapshot) {
  return {
    base: snapshot.base,
    records: [...snapshot.records].sort((x, y) =>
      encodeSyncKey(x.key).localeCompare(encodeSyncKey(y.key)),
    ),
    resources: Object.fromEntries(
      Object.entries(snapshot.resources)
        .sort(([x], [y]) => x.localeCompare(y))
        .map(([id, bytes]) => [id, Array.from(bytes)]),
    ),
  };
}

/** A page's annotations by key, each ref (its own, its links) named by its key. */
async function annotationsByKey(
  doc: LocalDocumentHandle,
  page: PageRef,
): Promise<Record<string, unknown>> {
  const { annotations } = await doc.page(page).annotations.list();
  const byKey: Record<string, unknown> = {};
  for (const annotation of annotations) {
    const key = doc.sync.keyOf(annotation.ref);
    if (!key) throw new Error('an annotation without a key');
    byKey[encodeSyncKey(key)] = keyedRefs(doc, annotation);
  }
  return byKey;
}

function keyedRefs(doc: LocalDocumentHandle, value: unknown): unknown {
  if (Array.isArray(value)) return value.map((item) => keyedRefs(doc, item));
  if (!value || typeof value !== 'object') return value;
  if (isAnnotationRef(value)) {
    const key = doc.sync.keyOf(value);
    return key ? { key: encodeSyncKey(key) } : { ref: 'without a key' };
  }
  return Object.fromEntries(
    Object.entries(value).map(([name, item]) => [name, keyedRefs(doc, item)]),
  );
}

function isAnnotationRef(value: object): value is AnnotationRef {
  const ref = value as { kind?: unknown; page?: unknown };
  return (ref.kind === 'objectNumber' || ref.kind === 'baseIndex') && !!ref.page;
}

/** The drawing of each stamp, as an export carries it. */
async function stampDrawings(doc: LocalDocumentHandle): Promise<number[][]> {
  const bundle = await doc.annotations.export();
  return Object.values(bundle.resources)
    .map((bytes) => Array.from(bytes))
    .sort((x, y) => x.length - y.length);
}

/** A minimal valid PNG. */
function makePng(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Uint8Array {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const byte of bytes) c = crcTable[(c ^ byte) & 0xff]! ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(new TextEncoder().encode(type), 4);
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const header = new DataView(ihdr.buffer);
  header.setUint32(0, width);
  header.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8);
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    for (let x = 0; x < width; x++) raw.set(rgba, row + 1 + x * 4);
  }
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const parts = [
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', new Uint8Array(deflateSync(raw))),
    chunk('IEND', new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((n, part) => n + part.length, 0));
  let offset = 0;
  for (const part of parts) {
    png.set(part, offset);
    offset += part.length;
  }
  return png;
}
