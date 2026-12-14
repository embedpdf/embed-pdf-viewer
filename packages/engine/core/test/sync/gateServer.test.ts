/**
 * The sync gate with a server: the server sets each row's `n`, answers
 * every change with its rows for that change's keys, refusing some, and
 * forwards what it stores. Answers and forwarded records arrive in any
 * order, some records twice, and every device ends as the server's rows
 * are.
 *
 * A failing random run names its seed: `SYNC_GATE_SEED=<seed>` runs that
 * one again, `SYNC_GATE_RUNS=<count>` runs a batch of new ones.
 */
import { describe, expect, it } from 'vitest';

import { encodeSyncKey } from '../../src/sync/key';
import { Random, randomRun, SyncNetwork, withSeed } from '../helpers/syncDevices';

const FIXED_SEEDS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 42, 99, 1234, 4321, 65535,
  20261206, 31337, 271828, 314159, 8675309, 989769984,
];

function seedsToRun(): number[] {
  const one = process.env.SYNC_GATE_SEED;
  if (one) return [Number(one)];
  const runs = Number(process.env.SYNC_GATE_RUNS ?? 0);
  const batch = Array.from({ length: runs }, () => Math.floor(Math.random() * 2 ** 31));
  return [...FIXED_SEEDS, ...batch];
}

const NOTE = 'named:3:file-note';
const REPLY = 'named:3:file-reply';

describe('the sync gate with a server', () => {
  it("ends every device as the server's rows are, after random edits, refusals, and answers in any order", () => {
    for (const seed of seedsToRun()) {
      withSeed(seed, (random) => {
        const network = new SyncNetwork({ devices: 2 + random.int(3), server: true });
        randomRun(network, random, { edits: 40 + random.int(60), repeat: 0.25, refuse: 0.15 });
        network.expectConverged();
      });
    }
  });

  it('two devices change one annotation: every device ends on the last one stored', () => {
    for (const seed of [1, 2, 3, 4, 5, 6]) {
      withSeed(seed, (random) => {
        const network = new SyncNetwork({ devices: 3, server: true });
        network.edit(0, (device) => device.update(NOTE, { contents: 'from s0' }));
        network.edit(1, (device) => device.update(NOTE, { contents: 'from s1' }));
        network.deliverAll(random, { repeat: 0.3 });
        network.expectConverged();
        const last = network.server!.rows.get(NOTE)!;
        expect(last.rev.n).toBe(2);
        for (const device of network.devices) {
          expect(device.annotationAt(NOTE)!.contents).toBe(last.data!.contents);
        }
      });
    }
  });

  it('an edit that is refused and then changed again ends on the change, whichever answer comes first', () => {
    for (const answerOrder of ['in order', 'reversed'] as const) {
      const network = new SyncNetwork({ devices: 2, server: true });
      const refused = network.edit(0, (device) => device.update(NOTE, { contents: 'refused' }))!;
      network.edit(0, (device) => device.update(NOTE, { contents: 'changed again' }));
      network.deliverToServer((opId) => opId === refused.opId);
      const answers = network.pending.filter((message) => message.kind === 'answer');
      const ordered = answerOrder === 'in order' ? answers : [...answers].reverse();
      const first = network.deliver(ordered[0]!)!;
      // Only a stored row is held aside. A refusal with no row leaves the
      // original in the document's capture until the last answer.
      expect(first.keptAside).toHaveLength(0);
      expect(network.devices[0]!.annotationAt(NOTE)!.contents).toBe('changed again');
      expect(network.devices[0]!.state.server!.keptAside.get(NOTE)?.data?.contents).toBe(
        answerOrder === 'reversed' ? 'changed again' : undefined,
      );
      network.deliver(ordered[1]!);
      network.deliverAll(new Random(1));
      network.expectConverged();
      for (const device of network.devices) {
        expect(device.annotationAt(NOTE)!.contents).toBe('changed again');
      }
    }
  });

  it('a refusal that arrives after a newer record shows the newer record', () => {
    const network = new SyncNetwork({ devices: 2, server: true });
    const refused = network.edit(0, (device) => device.update(NOTE, { contents: 'refused' }))!;
    network.edit(1, (device) => device.update(NOTE, { contents: 'newer' }));
    network.deliverToServer((opId) => opId === refused.opId);

    // s1's stored row reaches s0 before s0's answer: kept aside, s0's own write still shown.
    const forward = network.pending.find(
      (message) => message.kind === 'records' && message.to === 0,
    )!;
    const kept = network.deliver(forward)!;
    expect(kept.keptAside.map((record) => record.data!.contents)).toEqual(['newer']);
    expect(network.devices[0]!.annotationAt(NOTE)!.contents).toBe('refused');

    network.deliverAll(new Random(2));
    network.expectConverged();
    for (const device of network.devices) expect(device.annotationAt(NOTE)!.contents).toBe('newer');
  });

  it('a refused create is removed from the device that made it', () => {
    const network = new SyncNetwork({ devices: 2, server: true });
    const made = network.edit(0, (device) => device.create({ subtype: 'square' }))!;
    const key = encodeSyncKey(made.records[0]!.key);
    expect(network.devices[0]!.annotationAt(key)).not.toBeNull();
    network.deliverToServer(() => true);
    network.deliverAll(new Random(3));
    network.expectConverged();
    for (const device of network.devices) expect(device.annotationAt(key)).toBeNull();
    expect(network.server!.rows.has(key)).toBe(false);
  });

  it('a reply the server refused stays gone when an undo brings back its comment, whose own parent is deleted elsewhere since', () => {
    const network = new SyncNetwork({ devices: 2, server: true });
    const device = network.devices[0]!;
    const reply = network.edit(0, (on) => on.create({ replyTo: REPLY }))!;
    const replyKey = encodeSyncKey(reply.records[0]!.key);
    // The delete takes the reply with it, and it waits; then the server refuses the reply.
    network.edit(0, (on) => on.delete(REPLY));
    expect(device.state.waiting.has(replyKey)).toBe(true);
    network.deliverToServer((opId) => opId === reply.opId);
    network.deliverAll(new Random(7));
    expect(device.state.waiting.has(replyKey)).toBe(false);
    // The comment's own parent is deleted elsewhere, and then the delete is undone: the
    // comment waits for its parent, and the reply goes, as nothing stands for it.
    network.edit(1, (on) => on.delete(NOTE));
    network.deliverAll(new Random(8));
    network.edit(0, (on) => on.undo());
    expect(device.state.waiting.has(REPLY)).toBe(true);
    network.deliverAll(new Random(9));
    network.expectConverged();
    for (const each of network.devices) {
      expect(each.annotationAt(replyKey)).toBeNull();
      expect(each.state.records.has(replyKey)).toBe(false);
      expect(each.state.waiting.has(replyKey)).toBe(false);
      expect(each.state.server!.keptAside.has(replyKey)).toBe(false);
    }
  });

  it('a refused delete of a comment with replies brings the comment and its replies back', () => {
    const network = new SyncNetwork({ devices: 2, server: true });
    const comment = network.edit(0, (device) => device.create({ subtype: 'text' }))!;
    const commentKey = encodeSyncKey(comment.records[0]!.key);
    const reply = network.edit(1, (device) => device.create({ replyTo: NOTE }))!;
    network.deliverAll(new Random(4));
    const replyToComment = network.edit(1, (device) => device.create({ replyTo: commentKey }))!;
    network.deliverAll(new Random(5));

    const deleted = network.edit(0, (device) => device.delete(commentKey))!;
    expect(network.devices[0]!.annotationAt(commentKey)).toBeNull();
    network.edit(0, (device) => device.delete(NOTE));
    network.deliverToServer(() => true);
    network.deliverAll(new Random(6));
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(commentKey)).not.toBeNull();
      expect(device.annotationAt(encodeSyncKey(replyToComment.records[0]!.key))).not.toBeNull();
      expect(device.annotationAt(NOTE)).not.toBeNull();
      expect(device.annotationAt(encodeSyncKey(reply.records[0]!.key))).not.toBeNull();
      expect(device.state.waiting.size).toBe(0);
    }
    expect(deleted.records.map((record) => record.data)).toEqual([null]);
  });
});
