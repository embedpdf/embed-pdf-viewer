/**
 * Randomized interleavings of this session's changes with a mirror's reads:
 * what the user sees after every step.
 *
 * A fake engine holds records on two pages. Each step does one thing: the
 * user makes a change (an update, a delete, or an undo that brings a record
 * back), the engine answers the oldest change it hasn't answered (its event
 * first, as both engines publish it), a read is made, a read's answer lands
 * or a page read fails. In one kind of run the stream also loses events and
 * the app refreshes, which read everything; in the other, another session
 * updates and deletes records meanwhile, now and then at the very moment the
 * mirror tells of a change, so its event arrives inside the one being told.
 *
 * An update's and a delete's event carries the record. An undo's names only
 * the page, so the mirror reads the page again and draws the undo until that
 * read lands. The engine makes a read at some point after it was asked for:
 * before or after a later change.
 *
 * Every run is made with a mirror that predicts op by op, and with one that
 * predicts the whole list at once.
 *
 * Every change of this session is predicted exactly, so after every step the
 * view is what the engine holds with the changes it hasn't answered applied
 * in order, whichever reads have landed: what was confirmed later shows over
 * what was confirmed before, whoever made it. And a change whose event
 * carries the record is in the confirmed value the moment the engine answers
 * it, unless a full load runs.
 */
import {
  toPageRef,
  type Change,
  type ChangeOp,
  type ChangeResult,
  type DocumentEvent,
  type PageRef,
} from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { reload, type Mirror, type MirrorReload, type PredictedOp } from '../src/index';
import { createTestContext } from '../src/testing';

interface Entry {
  readonly page: number;
  readonly title: string;
}
type Records = Readonly<Record<number, Entry>>;

const PAGES = [1, 2];
const NUMBERS = [11, 12, 13, 14];
const pageOf = (objectNumber: number) => PAGES[NUMBERS.indexOf(objectNumber) % PAGES.length]!;
const refOf = (objectNumber: number) => ({
  kind: 'objectNumber' as const,
  page: toPageRef(pageOf(objectNumber)),
  objectNumber,
});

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

const update = (objectNumber: number, title: string): ChangeOp => ({
  type: 'annotations.update',
  ref: refOf(objectNumber),
  patch: { contents: title },
});
const remove = (objectNumber: number): ChangeOp =>
  ({ type: 'annotations.delete', ref: refOf(objectNumber) }) as ChangeOp;
/** What an undo of a delete shows: the record back, with the text it had. */
const bringBack = (objectNumber: number, title: string): ChangeOp =>
  ({
    type: 'annotations.create',
    page: toPageRef(pageOf(objectNumber)),
    objectNumber,
    data: { subtype: 'text', contents: title },
  }) as ChangeOp;

/** What an op does to the records: the engine's rule, and the mirror's prediction. */
function applyOp(records: Records, op: PredictedOp): Records {
  switch (op.type) {
    case 'annotations.update': {
      if (op.ref.kind !== 'objectNumber') return records;
      const objectNumber = op.ref.objectNumber;
      const title = (op.patch as { contents: string }).contents;
      return { ...records, [objectNumber]: { page: pageOf(objectNumber), title } };
    }
    case 'annotations.delete': {
      if (op.ref.kind !== 'objectNumber' || !(op.ref.objectNumber in records)) return records;
      const { [op.ref.objectNumber]: _gone, ...rest } = records;
      return rest;
    }
    case 'annotations.create': {
      if (op.objectNumber === undefined) return records;
      const title = (op.data as { contents: string }).contents;
      return { ...records, [op.objectNumber]: { page: pageOf(op.objectNumber), title } };
    }
    default:
      return records;
  }
}

function fold(records: Records, raw: DocumentEvent): Records | MirrorReload {
  const each = raw as unknown as {
    type: string;
    objectNumber?: number;
    entry?: Entry;
    page?: PageRef;
  };
  switch (each.type) {
    case 'annotations.updated':
      return { ...records, [each.objectNumber!]: each.entry! };
    case 'annotations.deleted': {
      if (!(each.objectNumber! in records)) return records;
      const { [each.objectNumber!]: _gone, ...rest } = records;
      return rest;
    }
    case 'annotations.restored':
      return reload({ pages: [each.page!] });
    default:
      return records;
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

interface Call {
  readonly op: ChangeOp;
  readonly opId: string;
  answer(result: ChangeResult): void;
}

/** `others`: another session changes records too, and nothing reads everything after the first load. */
async function play(seed: number, steps: number, options: { others: boolean; whole: boolean }) {
  const rng = random(seed);
  const START: Records = {
    11: { page: pageOf(11), title: 'a0' },
    12: { page: pageOf(12), title: 'b0' },
  };
  /** What the engine holds: every change it has answered, and the other session's. */
  let truth = START;
  /** The ops of this session the engine hasn't answered, in the order they were made. */
  const unanswered: ChangeOp[] = [];
  /** What the user must see: what the engine holds, with those applied in order. */
  const shown = (): Records => unanswered.reduce(applyOp, truth);
  /** The text each deleted record had, for the undo that brings it back. */
  const deleted = new Map<number, string>();
  const calls: Call[] = [];
  let answered = 0;
  const reads: Read[] = [];
  let version = 0;
  let react = (): void => {};
  /** Set once the steps are over: only answers and reads are left. */
  let quiet = false;

  const ctx = createTestContext({
    doc: {
      apply: (change: Change, options?: { opId?: string }) => {
        let answer!: (result: ChangeResult) => void;
        const promise = new Promise<ChangeResult>((resolve) => (answer = resolve));
        const op = (change as { ops: readonly ChangeOp[] }).ops[0]!;
        calls.push({ op, opId: options!.opId!, answer });
        return Object.assign(promise, { abort: () => {} });
      },
      objectNumbers: {
        take: () => null,
        held: 0,
        reserve: () => {},
        onLost: () => () => {},
      },
    } as never,
  });
  const ask = (pages: readonly number[] | null) =>
    new Promise<Records>((land, fail) => reads.push({ pages, made: null, land, fail }));
  const mirror: Mirror<Records> = ctx.mirror<Records>({
    name: 'records',
    initial: () => ({}),
    load: async () => ({ value: await ask(null) }),
    fold,
    ...(options.whole
      ? { predictAll: (value, ops) => ops.reduce(applyOp, value) }
      : { predict: applyOp }),
    onChanged: () => react(),
    loadPages: async (_doc, pages) => {
      const numbers = pages.map((page) => page.objectNumber);
      const read = await ask(numbers);
      return (value) => {
        const others = Object.entries(value).filter(([, entry]) => !numbers.includes(entry.page));
        const fresh = Object.entries(read).filter(([, entry]) => numbers.includes(entry.page));
        return Object.fromEntries([...others, ...fresh]);
      };
    },
  });
  const tick = () => new Promise<void>((resolve) => setImmediate(resolve));
  ctx.connect({ api: {} });
  await tick();
  reads.shift()!.land(START);
  await tick();

  const make = (read: Read) => {
    read.made ??= truth;
  };
  const land = (read: Read, fails: boolean) => {
    make(read);
    reads.splice(reads.indexOf(read), 1);
    if (fails) read.fail(new Error('offline'));
    else read.land(read.made!);
  };

  /** The other session writes at once when the mirror tells of a change. */
  let reacting = false;
  react = () => {
    if (!options.others || reacting || quiet || !rng.chance(0.15)) return;
    reacting = true;
    otherSession();
    reacting = false;
  };

  /** The user makes a change: it shows at once. */
  const change = () => {
    version += 1;
    const kind = rng.below(10);
    const seen = shown();
    const present = NUMBERS.filter((each) => each in seen);
    const gone = NUMBERS.filter((each) => !(each in seen) && deleted.has(each));
    let op: ChangeOp;
    if (kind < 3 && gone.length) {
      const objectNumber = rng.pick(gone);
      op = bringBack(objectNumber, deleted.get(objectNumber)!);
    } else if (kind < 6 && present.length) {
      const objectNumber = rng.pick(present);
      deleted.set(objectNumber, seen[objectNumber]!.title);
      op = remove(objectNumber);
    } else {
      const objectNumber = rng.pick(NUMBERS);
      op = update(objectNumber, `t${version}`);
    }
    unanswered.push(op);
    ctx.changes.stage({ label: { key: 'test.change' }, ops: [op] });
  };

  /** Another session updates or deletes a record: the engine holds it, and its event arrives. */
  const otherSession = () => {
    version += 1;
    const objectNumber = rng.pick(NUMBERS);
    const origin = {
      kind: 'remote',
      sessionId: 'them',
      subject: null,
      at: new Date(0).toISOString(),
      serverSequence: null,
    };
    if (rng.chance(0.3) && objectNumber in truth) {
      truth = applyOp(truth, remove(objectNumber));
      ctx.emitDocumentEvent({
        type: 'annotations.deleted',
        objectNumber,
        origin,
      } as unknown as DocumentEvent);
      return;
    }
    truth = applyOp(truth, update(objectNumber, `theirs${version}`));
    ctx.emitDocumentEvent({
      type: 'annotations.updated',
      objectNumber,
      entry: truth[objectNumber],
      origin,
    } as unknown as DocumentEvent);
  };

  /** The engine answers the oldest change: its event first, then the answer. */
  const answer = (): string | null => {
    const call = calls[answered];
    if (!call) return null;
    answered += 1;
    unanswered.shift();
    truth = applyOp(truth, call.op);
    const origin = {
      kind: 'local',
      sessionId: 'me',
      subject: null,
      at: new Date(0).toISOString(),
      serverSequence: null,
      transaction: { id: call.opId, index: 0, count: 1 },
    };
    const objectNumber =
      call.op.type === 'annotations.create'
        ? call.op.objectNumber!
        : (call.op as { ref: { objectNumber: number } }).ref.objectNumber;
    const page = toPageRef(pageOf(objectNumber));
    const event =
      call.op.type === 'annotations.update'
        ? { type: 'annotations.updated', objectNumber, entry: truth[objectNumber], origin }
        : call.op.type === 'annotations.delete'
          ? { type: 'annotations.deleted', objectNumber, origin }
          : { type: 'annotations.restored', page, origin };
    const loading = reads.some((read) => read.pages === null);
    ctx.emitDocumentEvent(event as unknown as DocumentEvent);
    call.answer({
      items: [],
      meta: { affectedPages: [page], cacheDelta: null, opId: call.opId, undoable: true },
    });
    // The engine's record is in the confirmed value before the answer, unless a full load runs.
    if (loading || call.op.type === 'annotations.create') return null;
    const held = mirror.get()[objectNumber];
    return JSON.stringify(held) === JSON.stringify(truth[objectNumber])
      ? null
      : `confirmed ${objectNumber}: ${JSON.stringify(held)} is not ${JSON.stringify(truth[objectNumber])}`;
  };

  const wrong: string[] = [];
  /** The records are keyed by number, so two equal sets print the same. */
  const check = (label: string) => {
    const view = JSON.stringify(mirror.view());
    if (view !== JSON.stringify(shown()) && wrong.length < 3) {
      wrong.push(`${label}: shows ${view}, expected ${JSON.stringify(shown())}`);
    }
  };

  for (let step = 0; step < steps; step += 1) {
    const move = rng.below(20);
    if (move < 6) change();
    else if (move < 11) {
      const late = answer();
      if (late && wrong.length < 3) wrong.push(`step ${step}: ${late}`);
    } else if (move < 14) {
      const waiting = reads.filter((read) => read.made === null);
      if (waiting.length) make(rng.pick(waiting));
    } else if (move < 18) {
      if (reads.length) {
        const read = rng.pick(reads);
        land(read, !options.others && read.pages !== null && rng.chance(0.2));
      }
    } else if (options.others) {
      otherSession();
    } else if (move < 19) {
      ctx.emitDocumentEvent({
        type: 'stream.desynced',
        reason: 'backlog-overflow',
        at: new Date(0).toISOString(),
      } as DocumentEvent);
    } else {
      void mirror.refresh().catch(() => {});
    }
    await tick();
    check(`step ${step}`);
  }

  // The engine answers everything, and every read lands.
  quiet = true;
  for (let rounds = 0; rounds < 200; rounds += 1) {
    while (answered < calls.length) {
      answer();
      await tick();
      check('answering');
    }
    while (reads.length) {
      land(rng.pick(reads), false);
      await tick();
      check('landing');
    }
    await mirror.settled();
    await tick();
    if (!reads.length && answered === calls.length) break;
  }
  return { mirror, truth, wrong, pending: ctx.changes.listPending().length };
}

describe('the changes of this session, interleaved with the reads of a mirror', () => {
  const kinds = [false, true].flatMap((others) =>
    [false, true].map((whole) => ({ others, whole })),
  );
  for (const { others, whole } of kinds) {
    for (const seed of Array.from({ length: 300 }, (_, index) => index + 1)) {
      const kind = `${others ? 'another session writes too' : 'full loads and failed reads'}, predicted ${whole ? 'at once' : 'op by op'}`;
      it(`shows what was confirmed and made, in order, after every step (seed ${seed}, ${kind})`, async () => {
        const errors = vi.spyOn(console, 'error').mockImplementation(() => {});
        const { mirror, truth, wrong, pending } = await play(seed, 120, { others, whole });
        errors.mockRestore();
        expect(wrong).toEqual([]);
        expect(pending).toBe(0);
        expect(mirror.getStatus()).toBe('ready');
        expect(mirror.get()).toEqual(truth);
        expect(mirror.view()).toEqual(truth);
      });
    }
  }
});
