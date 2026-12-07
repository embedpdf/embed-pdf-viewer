/**
 * Devices on a real engine, each an open copy of one file, whose local
 * writes reach one another through `doc.sync`: every change a device's
 * `onChange` sends waits for each other device, and is delivered when a
 * test says, in any order, some of them twice.
 */
import { expect } from 'vitest';
import {
  encodeSyncKey,
  semanticEqual,
  type Annotation,
  type AnnotationRef,
  type PageRef,
  type SyncApplyResult,
  type SyncChange,
  type SyncSnapshot,
} from '@embedpdf/engine-core/runtime';
import type { LocalDocumentHandle, LocalEngine } from '../../src/index';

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
    const key = doc.sync.keyOf(annotation.ref);
    if (!key) throw new Error(`an annotation without a key: ${JSON.stringify(annotation.ref)}`);
    const text = encodeSyncKey(key);
    if (text in byKey) throw new Error(`two annotations under ${text}`);
    byKey[text] = keyedRefs(doc, annotation) as Record<string, unknown>;
  }
  return byKey;
}

/** The key the document shows `annotation` under. */
export function keyText(doc: LocalDocumentHandle, ref: AnnotationRef): string {
  const key = doc.sync.keyOf(ref);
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

/** The annotations a device shows on `page`, as its list gives them. */
export async function listed(doc: LocalDocumentHandle, page: PageRef): Promise<Annotation[]> {
  return (await doc.page(page).annotations.list()).annotations;
}
