/**
 * Randomized interleavings of a mirror's reads with the events around them.
 *
 * A fake engine holds records on two pages. Each step does one thing: the
 * engine writes (an update or a delete, whose event carries the record; an
 * undo, whose event names only the page, so the mirror reads it again; new
 * bytes, or a stream that lost events, which read everything again), an
 * event arrives, a read is made, or a read's answer lands or fails. Now and
 * then whoever is told that the mirror changed makes the engine write at
 * once, so that write's event arrives inside the one being told.
 *
 * The engine keeps the promises both real engines keep: events arrive in the
 * order of the writes, each after its write; a read is made at some point
 * after it was asked for, so it holds every write whose event arrived before
 * the mirror asked. Nothing else is promised: a read may be made before or
 * after a later write, and answers land in any order.
 *
 * Once the engine is quiet and every read has landed, the mirror holds the
 * engine's records.
 */
import type { DocumentEvent, PageRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { reload, type Mirror, type MirrorReload } from '../src/index';
import { createTestContext } from '../src/testing';

interface Record_ {
  readonly page: number;
  readonly title: string;
}
type Records = Readonly<Record<string, Record_>>;

const pageRef = (objectNumber: number): PageRef => ({ kind: 'objectNumber', objectNumber });
const PAGES = [1, 2];
const IDS = ['a', 'b', 'c', 'd'];
const pageOf = (id: string) => PAGES[IDS.indexOf(id) % PAGES.length]!;

/** A small seeded generator (mulberry32), so a failure replays exactly. */
function random(seed: number) {
  let state = seed >>> 0;
  const next = () => {
    state = (state + 0x6d2b79f5) >>> 0;
    let mixed = state;
    mixed = Math.imul(mixed ^ (mixed >>> 15), mixed | 1);
    mixed ^= mixed + Math.imul(mixed ^ (mixed >>> 7), mixed | 61);
    return ((mixed ^ (mixed >>> 14)) >>> 0) / 4294967296;
  };
  return {
    below: (count: number) => Math.floor(next() * count),
    chance: (odds: number) => next() < odds,
    pick: <T>(items: readonly T[]): T => items[Math.floor(next() * items.length)]!,
  };
}

const origin = {
  kind: 'remote',
  sessionId: 'them',
  subject: null,
  at: new Date(0).toISOString(),
  serverSequence: null,
};
const event = (type: string, fields: object = {}) =>
  ({ type, ...fields, origin }) as unknown as DocumentEvent;

function fold(value: Records, raw: DocumentEvent): Records | MirrorReload {
  const each = raw as unknown as {
    type: string;
    id?: string;
    record?: Record_;
    page?: PageRef;
  };
  switch (each.type) {
    case 'annotations.updated':
      return { ...value, [each.id!]: each.record! };
    case 'annotations.deleted': {
      if (!(each.id! in value)) return value;
      const { [each.id!]: _gone, ...rest } = value;
      return rest;
    }
    case 'annotations.restored':
      return reload({ pages: [each.page!] });
    default:
      return value;
  }
}

interface Read {
  /** Null: everything. */
  readonly pages: readonly number[] | null;
  /** What the engine held when it made the read; null until it does. */
  made: Records | null;
  land(records: Records): void;
  fail(error: Error): void;
}

async function play(seed: number, steps: number, options: { failures: boolean }) {
  const rng = random(seed);
  let truth: Records = {
    a: { page: pageOf('a'), title: 'a0' },
    b: { page: pageOf('b'), title: 'b0' },
  };
  const deletedOnce: Record_[] = [];
  const outbox: DocumentEvent[] = [];
  const reads: Read[] = [];
  let version = 0;
  let react = (): void => {};
  /** Set once the engine goes quiet: nothing writes any more. */
  let quiet = false;

  const ctx = createTestContext({ id: 'probe' });
  const ask = (pages: readonly number[] | null) =>
    new Promise<Records>((land, fail) => reads.push({ pages, made: null, land, fail }));
  const mirror: Mirror<Records> = ctx.mirror<Records>({
    name: 'records',
    initial: () => ({}),
    load: async () => ({ value: await ask(null) }),
    fold,
    onChanged: () => react(),
    loadPages: async (_doc, pages) => {
      const numbers = pages.map((page) => page.objectNumber);
      const read = await ask(numbers);
      return (value) => {
        const kept = Object.entries(value).filter(([, record]) => !numbers.includes(record.page));
        const fresh = Object.entries(read).filter(([, record]) => numbers.includes(record.page));
        return Object.fromEntries([...kept, ...fresh]);
      };
    },
  });
  ctx.connect({ api: null });

  const write = () => {
    version += 1;
    const id = rng.pick(IDS);
    const kind = rng.below(10);
    if (kind < 4) {
      const record = { page: pageOf(id), title: `${id}${version}` };
      truth = { ...truth, [id]: record };
      outbox.push(event('annotations.updated', { id, record }));
    } else if (kind < 7) {
      if (!(id in truth)) return;
      const { [id]: gone, ...rest } = truth;
      deletedOnce.push(gone!);
      truth = rest;
      outbox.push(event('annotations.deleted', { id }));
    } else if (kind < 9) {
      // An undo of a delete: the record is back, and the event names only its page.
      const back = deletedOnce.pop();
      if (!back) return;
      const id2 = IDS.find((each) => pageOf(each) === back.page && !(each in truth));
      if (!id2) return;
      truth = { ...truth, [id2]: { page: back.page, title: `${id2}${version}` } };
      outbox.push(event('annotations.restored', { page: pageRef(back.page) }));
    } else {
      // New bytes, or events the stream lost: records change with no event of their own.
      const record = { page: pageOf(id), title: `${id}${version}` };
      truth = { ...truth, [id]: record };
      outbox.push(
        rng.chance(0.5)
          ? event('document.versioned', { version: {} })
          : ({
              type: 'stream.desynced',
              reason: 'backlog-overflow',
              at: origin.at,
            } as DocumentEvent),
      );
    }
  };
  const arrive = () => {
    const next = outbox.shift();
    if (next) ctx.emitDocumentEvent(next);
  };
  const make = (read: Read) => {
    read.made ??= truth;
  };
  const land = (read: Read, fails: boolean) => {
    make(read);
    reads.splice(reads.indexOf(read), 1);
    if (fails) read.fail(new Error('offline'));
    else read.land(read.made!);
  };
  /** Every promise that can go on, goes on: the mirror waits on nothing else. */
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  /** A write made at once by whoever is told of a change, when no earlier event is on its way. */
  let reacting = false;
  react = () => {
    if (reacting || quiet || outbox.length > 0 || !rng.chance(0.15)) return;
    reacting = true;
    write();
    arrive();
    reacting = false;
  };

  for (let step = 0; step < steps; step += 1) {
    const move = rng.below(10);
    if (move < 3) write();
    else if (move < 6) arrive();
    else if (move < 8) {
      const waiting = reads.filter((read) => read.made === null);
      if (waiting.length) make(rng.pick(waiting));
    } else if (reads.length) {
      land(rng.pick(reads), options.failures && rng.chance(0.25));
    }
    await tick();
  }

  // The engine goes quiet: every event arrives, every read lands, in any order.
  quiet = true;
  while (outbox.length) {
    arrive();
    await tick();
  }
  for (let rounds = 0; rounds < 50; rounds += 1) {
    while (reads.length) {
      land(rng.pick(reads), false);
      await tick();
    }
    await mirror.settled();
    await tick();
    if (reads.length) continue;
    if (mirror.getStatus() === 'ready') break;
    // A read of everything failed: the app asks again, as it does today.
    void mirror.refresh().catch(() => {});
    await tick();
  }
  return { mirror, truth, reads };
}

describe('the reads of a mirror, interleaved with events', () => {
  for (const failures of [false, true]) {
    for (const seed of Array.from({ length: 250 }, (_, index) => index + 1)) {
      it(`holds the engine's records once it is quiet (seed ${seed}${failures ? ', reads fail' : ''})`, async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { mirror, truth, reads } = await play(seed, 80, { failures });
        errors.mockRestore();
        expect(reads).toEqual([]);
        expect(mirror.getStatus()).toBe('ready');
        expect(mirror.get()).toEqual(truth);
      });
    }
  }
});
