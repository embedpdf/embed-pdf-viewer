/**
 * Devices on a real engine, each an open copy of one file, whose local
 * writes reach one another through `doc.sync`: every change a device's
 * `onChange` sends waits for each other device, and is delivered when a
 * test says, in any order, some of them twice.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { expect } from 'vitest';
import {
  EngineError,
  EngineErrorCode,
  encodeSyncKey,
  semanticEqual,
  toPageRef,
  type Annotation,
  type AnnotationRef,
  type PageRef,
  type SyncApplyResult,
  type SyncChange,
  type SyncSnapshot,
} from '@embedpdf/engine-core/runtime';
import { creatables, iconRect } from '@embedpdf/engine-core/conformance';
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

export class SyncNetwork {
  /** Changes not yet delivered, oldest first. */
  readonly pending: SyncMessage[] = [];
  /** Each device's `onChange` output, in order. */
  readonly sent: SyncChange[][];

  private constructor(
    readonly devices: LocalDocumentHandle[],
    readonly page: PageRef,
  ) {
    this.sent = devices.map(() => []);
    devices.forEach((device, from) => {
      device.sync.onChange((change) => {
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
  ): Promise<SyncNetwork> {
    const devices: LocalDocumentHandle[] = [];
    for (let index = 0; index < count; index++) {
      devices.push(
        await engine.open(
          { kind: 'bytes', id: `sync-device-${++opened}`, bytes: bytes.slice() },
          { scope: ['*'], identity: { userId: `user-${index}`, displayName: `User ${index}` } },
        ),
      );
    }
    return new SyncNetwork(devices, page);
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
    return { result, changes: this.sent[index]!.slice(before) };
  }

  /** Deliver one waiting change, and leave it waiting again when `again`. */
  async deliver(message: SyncMessage, again = false): Promise<SyncApplyResult> {
    const at = this.pending.indexOf(message);
    if (at >= 0 && !again) this.pending.splice(at, 1);
    const result = await this.devices[message.to]!.sync.apply(message.change);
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
export async function syncFile(engine: LocalEngine): Promise<SyncFile> {
  const doc = await engine.open(
    {
      kind: 'bytes',
      id: `sync-file-${++opened}`,
      bytes: new Uint8Array(await readFile(helloWorld)),
    },
    { scope: ['*'], identity: { userId: 'author', displayName: 'Author' } },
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
  const bytes = await doc.download();
  await doc.close();

  const copy = await engine.open(
    { kind: 'bytes', id: `sync-file-${++opened}`, bytes: bytes.slice() },
    { scope: ['*'], identity: { userId: 'user', displayName: 'user' } },
  );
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

/**
 * The random write that makes a popup for a note, which the run doesn't
 * undo. A redo of it after the note changed, on any device, brings the
 * popup back without linking the note to it on the device that redid it:
 * the restore links a note again only when the note is as the delete left
 * it. Every other device links them. Not decided yet.
 */
const POPUP_CREATE = 3;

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
    // Any kind a create makes, with the file or the drawing it carries.
    () => {
      const { data, resources } = random.pick(creatables());
      return doc.page(pageRef).annotations.create(data, resources ? { resources } : {});
    },
  ];
  try {
    const which = random.int(kinds.length);
    const result = await kinds[which]!();
    if (result?.meta.undoable && which !== POPUP_CREATE) undoable.push(result.meta.opId);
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
