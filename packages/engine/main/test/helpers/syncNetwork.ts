/**
 * Devices on a real engine, each an open copy of one file, whose local
 * writes reach one another through `doc.sync`: every change a device's
 * `onChange` sends waits for each other device, and is delivered when a
 * test says, in any order, some of them twice.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';

import { creatables, iconRect } from '@embedpdf/engine-core/conformance';
import {
  EngineError,
  EngineErrorCode,
  annotationKey,
  encodeSyncKey,
  syncAnnotationOf,
  semanticEqual,
  toPageRef,
  type Annotation,
  type AnnotationRef,
  type PageRef,
  type PdfRotation,
  type SyncApplyResult,
  type SyncChange,
  type SyncSnapshot,
  type SyncKey,
} from '@embedpdf/engine-core/runtime';
import { expect } from 'vitest';

import { pdf } from './miniPdf';
import { clientSync } from './syncHandles';
import type { LocalDocumentHandle, LocalEngine } from '../../src/index';

const helloWorld = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '..',
  'fixtures',
  'hello_world.pdf',
);

/** One change on its way from one device to another. */
export interface SyncMessage {
  readonly from: number;
  readonly to: number;
  readonly change: SyncChange;
}

/** A small seeded generator (mulberry32): a failing run names its seed. */
export class Random {
  private state: number;
  constructor(readonly seed: number) {
    this.state = seed >>> 0;
  }
  next(): number {
    let t = (this.state += 0x6d2b79f5);
    t = Math.imul(t ^ (t >>> 15), t | 1);
    t ^= t + Math.imul(t ^ (t >>> 7), t | 61);
    return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
  }
  int(below: number): number {
    return Math.floor(this.next() * below);
  }
  chance(p: number): boolean {
    return this.next() < p;
  }
  pick<T>(items: readonly T[]): T {
    return items[this.int(items.length)]!;
  }
}

let opened = 0;
const identityOf = (index: number) => ({ userId: `user-${index}`, displayName: `User ${index}` });

export class SyncNetwork {
  /** Changes not yet delivered, oldest first. */
  readonly pending: SyncMessage[] = [];
  /** Each device's `onChange` output, in order. */
  readonly sent: SyncChange[][];

  private constructor(
    readonly devices: LocalDocumentHandle[],
    readonly page: PageRef,
    private readonly mode: 'trusted' | 'checked',
  ) {
    this.sent = devices.map(() => []);
    devices.forEach((device, from) => {
      clientSync(device).onChange((change) => {
        this.sent[from]!.push(change);
        devices.forEach((_, to) => {
          if (to !== from) this.pending.push({ from, to, change });
        });
      });
    });
  }

  /** `count` devices, each with the file as `bytes` holds it, each its own user. */
  static async open(
    engine: LocalEngine,
    bytes: Uint8Array,
    page: PageRef,
    count: number,
    mode: 'trusted' | 'checked' = 'trusted',
  ): Promise<SyncNetwork> {
    const devices: LocalDocumentHandle[] = [];
    for (let index = 0; index < count; index++) {
      devices.push(
        await engine.open(
          { kind: 'bytes', id: `sync-device-${++opened}`, bytes: bytes.slice() },
          {
            sync: 'client' as const,
            scope: ['*'],
            identity: identityOf(index),
          },
        ),
      );
    }
    return new SyncNetwork(devices, page, mode);
  }

  /**
   * A local write on device `index`: what it returns, and the changes its
   * `onChange` sent for it.
   */
  async edit<T>(
    index: number,
    write: (doc: LocalDocumentHandle, page: ReturnType<LocalDocumentHandle['page']>) => Promise<T>,
  ): Promise<{ result: T; changes: SyncChange[] }> {
    const before = this.sent[index]!.length;
    const device = this.devices[index]!;
    const result = await write(device, device.page(this.page));
    await settled();
    await expectVisibleRecords(device, this.page);
    return { result, changes: this.sent[index]!.slice(before) };
  }

  /** Deliver one waiting change, and leave it waiting again when `again`. */
  async deliver(message: SyncMessage, again = false): Promise<SyncApplyResult> {
    const at = this.pending.indexOf(message);
    if (at >= 0 && !again) this.pending.splice(at, 1);
    const device = this.devices[message.to]!;
    const result = await clientSync(device).apply(
      message.change,
      this.mode === 'checked'
        ? { author: { identity: identityOf(message.from), scope: ['*'] } }
        : {},
    );
    await expectVisibleRecords(device, this.page);
    await settled();
    return result;
  }

  /** Deliver every change, in an order `random` picks, some twice when `repeat` says. */
  async deliverAll(random: Random, options: { repeat?: number } = {}): Promise<void> {
    while (this.pending.length > 0) {
      const message = this.pending[random.int(this.pending.length)]!;
      await this.deliver(message, random.chance(options.repeat ?? 0));
    }
  }

  /**
   * Every device shows the same annotations, and has the same records: equal
   * as the engine judges a write that changes nothing (`semanticEqual`).
   * Numbers a device works out itself, such as the rect around a drawn
   * line's vertices, can differ past the fifth decimal by the path that
   * wrote them.
   */
  async expectConverged(context = ''): Promise<void> {
    for (const device of this.devices) await expectVisibleRecords(device, this.page);
    const [first, ...rest] = this.devices;
    const shown = await annotationsByKey(first!, this.page);
    const records = sortedSnapshot(await first!.sync.snapshot());
    for (const [index, device] of rest.entries()) {
      const theirShown = await annotationsByKey(device, this.page);
      const theirRecords = sortedSnapshot(await device.sync.snapshot());
      const label = `${context} device ${index + 1}`;
      // The deep compare names what differs.
      if (!semanticEqual(theirShown, shown)) expect(theirShown, label).toEqual(shown);
      if (!semanticEqual(theirRecords, records)) expect(theirRecords, label).toEqual(records);
    }
  }

  async close(): Promise<void> {
    for (const device of this.devices) await device.close();
  }
}

/** After a write: what was queued to run once its events were published has run. */
async function settled(): Promise<void> {
  await new Promise((done) => setTimeout(done, 0));
}

/**
 * Devices that exchange the same stale row could still agree. Compare the
 * visible records with an independent read of the PDF on each device.
 */
export async function expectVisibleRecords(doc: LocalDocumentHandle, page: PageRef) {
  const values = new Map<string, Annotation>();
  const keys = new Map<string, SyncKey>();
  const visible = new Map<string, Annotation>();
  for (const annotation of await listed(doc, page)) {
    const key = await doc.sync.keyOf(annotation.ref);
    if (!key) throw new Error('a visible annotation has no sync key');
    const ref = annotationKey(annotation.ref);
    values.set(ref, annotation);
    keys.set(ref, key);
    const text = encodeSyncKey(key);
    if (visible.has(text)) throw new Error('two annotations share ' + text);
    visible.set(text, annotation);
  }
  for (const record of (await doc.sync.snapshot()).records) {
    const key = encodeSyncKey(record.key);
    const annotation = visible.get(key);
    if (!annotation) continue;
    const projected = syncAnnotationOf(
      annotation,
      (ref) => keys.get(annotationKey(ref)) ?? null,
      (ref) => values.get(annotationKey(ref)) ?? null,
    );
    if (!semanticEqual(projected, record.data)) expect(record.data, key).toEqual(projected);
  }
}

/** A page's annotations by key, each ref (its own, its links) named by its key. */
export async function annotationsByKey(
  doc: LocalDocumentHandle,
  page: PageRef,
): Promise<Record<string, Record<string, unknown>>> {
  const { annotations } = await doc.page(page).annotations.list();
  const byKey: Record<string, Record<string, unknown>> = {};
  for (const annotation of annotations) {
    const key = await doc.sync.keyOf(annotation.ref);
    if (!key) throw new Error(`an annotation without a key: ${JSON.stringify(annotation.ref)}`);
    const text = encodeSyncKey(key);
    if (text in byKey) throw new Error(`two annotations under ${text}`);
    byKey[text] = (await keyedRefs(doc, annotation)) as Record<string, unknown>;
  }
  return byKey;
}

/** The key the document shows `annotation` under. */
export async function keyText(doc: LocalDocumentHandle, ref: AnnotationRef): Promise<string> {
  const key = await doc.sync.keyOf(ref);
  if (!key) throw new Error(`no key for ${JSON.stringify(ref)}`);
  return encodeSyncKey(key);
}

/** What device `doc` shows under `key`, by its key; `null` for nothing. */
export async function shownAt(
  doc: LocalDocumentHandle,
  page: PageRef,
  key: string,
): Promise<Record<string, unknown> | null> {
  return (await annotationsByKey(doc, page))[key] ?? null;
}

export function sortedSnapshot(snapshot: SyncSnapshot) {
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

async function keyedRefs(doc: LocalDocumentHandle, value: unknown): Promise<unknown> {
  if (Array.isArray(value)) return Promise.all(value.map((item) => keyedRefs(doc, item)));
  if (!value || typeof value !== 'object') return value;
  if (isAnnotationRef(value)) {
    const key = await doc.sync.keyOf(value);
    return key ? { key: encodeSyncKey(key) } : { ref: 'without a key' };
  }
  return Object.fromEntries(
    await Promise.all(
      Object.entries(value).map(async ([name, item]) => [name, await keyedRefs(doc, item)]),
    ),
  );
}

function isAnnotationRef(value: object): value is AnnotationRef {
  const ref = value as { kind?: unknown; page?: unknown };
  return (ref.kind === 'objectNumber' || ref.kind === 'baseIndex') && !!ref.page;
}

/** The annotations a device shows on `page`, as its list gives them. */
export async function listed(doc: LocalDocumentHandle, page: PageRef): Promise<Annotation[]> {
  return (await doc.page(page).annotations.list()).annotations;
}

/** The file the sync tests open, and the key of each annotation it holds. */
export interface SyncFile {
  readonly bytes: Uint8Array;
  readonly page: PageRef;
  /** A note named `file-note`. */
  readonly NOTE: string;
  /** The note's popup, with no name. */
  readonly NOTE_POPUP: string;
  /** A reply to the note, named `file-reply`. */
  readonly REPLY: string;
  /** A square with no name. */
  readonly SQUARE: string;
}

/** Make the file the sync tests open: a note with a popup and a reply, and a square, on its first page. */
export async function syncFile(engine: LocalEngine, rotation: PdfRotation = 0): Promise<SyncFile> {
  const doc = await engine.open(
    {
      kind: 'bytes',
      id: `sync-file-${++opened}`,
      // A nonzero crop origin exposes page/file space errors even after rotation.
      bytes: rotation
        ? pdf({
            1: '<< /Type /Catalog /Pages 2 0 R >>',
            2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
            3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 720 920] /CropBox [30 45 650 850] /Resources << >> >>',
          })
        : new Uint8Array(await readFile(helloWorld)),
    },
    {
      sync: 'client' as const,
      scope: ['*'],
      identity: { userId: 'author', displayName: 'Author' },
    },
  );
  const { pages } = await doc.pages.list();
  const pageRef = toPageRef(pages[0]!.ref.objectNumber);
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
  // The devices must start from the rotated PDF. Rotating a live copy pauses exchange.
  if (rotation) await doc.pages.rotate([pageRef], rotation);
  const bytes = await doc.download();
  await doc.close();

  const copy = await engine.open(
    { kind: 'bytes', id: `sync-file-${++opened}`, bytes: bytes.slice() },
    { sync: 'client' as const, scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
  );
  const layout = (await copy.pages.list()).pages[0]!;
  expect(layout.rotation).toBe(rotation);
  if (rotation) expect(layout.pdfCropBox).toEqual({ left: 30, bottom: 45, right: 650, top: 850 });
  const annotations = await listed(copy, pageRef);
  const of = (find: (annotation: Annotation) => boolean) =>
    keyText(copy, annotations.find(find)!.ref);
  const file: SyncFile = {
    bytes,
    page: pageRef,
    NOTE: await of((a) => a.subtype === 'text' && a.nm === 'file-note'),
    NOTE_POPUP: await of((a) => a.subtype === 'popup'),
    REPLY: await of((a) => a.subtype === 'text' && a.nm === 'file-reply'),
    SQUARE: await of((a) => a.subtype === 'square'),
  };
  await copy.close();
  return file;
}

// A mixed batch writes the same annotation twice, creates a new one and
// removes another. Only the final value of each key belongs in its change.
export function mixedBatch(
  doc: LocalDocumentHandle,
  page: PageRef,
  target: AnnotationRef,
  removed: AnnotationRef,
  contents: string,
) {
  return doc.apply({
    ops: [
      { type: 'annotations.update', ref: target, patch: { contents: 'intermediate' } },
      {
        type: 'annotations.create',
        page,
        data: {
          subtype: 'circle',
          rect: { x: 100, y: 120, width: 40, height: 30 },
          contents: 'created in batch',
        },
      },
      { type: 'annotations.update', ref: target, patch: { contents } },
      { type: 'annotations.delete', ref: removed },
    ],
  });
}

/**
 * One random local write on `doc`, on `page`; a write the engine refuses as
 * the document stands is left out. `undoable` is the ids of its writes an
 * undo may take back, last first.
 */
export async function randomEdit(
  doc: LocalDocumentHandle,
  page: PageRef,
  random: Random,
  undoable: string[],
): Promise<void> {
  const pageRef = page;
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
    async () => {
      const replies = markup.filter((a) => a.reply);
      if (!replies.length) return null;
      const child = random.pick(replies);
      return doc.apply({
        ops: [
          { type: 'annotations.update', ref: child.ref, patch: { contents: 'edited reply' } },
          { type: 'annotations.delete', ref: child.reply!.to },
        ],
      });
    },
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
      const last = undoable.pop();
      if (!last) return null;
      return doc.apply({ undoOf: last });
    },
    async () => {
      const roots = markup.filter((annotation) => !annotation.reply);
      if (roots.length < 2) return null;
      const target = random.pick(roots);
      const removed = random.pick(roots.filter((annotation) => annotation !== target));
      return mixedBatch(doc, pageRef, target.ref, removed.ref, 'batch-' + random.int(1000));
    },
    // Any kind a create makes, with the file or the drawing it carries.
    () => {
      const { data, resources } = random.pick(creatables());
      return doc.page(pageRef).annotations.create(data, resources ? { resources } : {});
    },
  ];
  try {
    const result = await kinds[random.int(kinds.length)]!();
    if (result?.meta.undoable) undoable.push(result.meta.opId);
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
}

function same(x: AnnotationRef | null | undefined, y: AnnotationRef): boolean {
  return !!x && JSON.stringify(x) === JSON.stringify(y);
}

/** A 1×1 red PNG. */
export function tinyPng(): Uint8Array {
  return new Uint8Array(
    Buffer.from(
      'iVBORw0KGgoAAAANSUhEUgAAAAEAAAABCAYAAAAfFcSJAAAADUlEQVR42mP8z8DwHwAFBQIAX8jx0gAAAABJRU5ErkJggg==',
      'base64',
    ),
  );
}

/** A minimal valid PNG. */
export function makePng(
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
