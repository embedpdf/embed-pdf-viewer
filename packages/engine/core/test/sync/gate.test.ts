/**
 * The sync gate with no server: devices that each set their own `n` and
 * receive one another's records in any order, some of them twice, end with
 * the same annotations and the same waiting records, and with what the
 * records alone say they should.
 *
 * A failing random run names its seed: `SYNC_GATE_SEED=<seed>` runs that
 * one again, `SYNC_GATE_RUNS=<count>` runs a batch of new ones.
 */
import { describe, expect, it } from 'vitest';

import { permissionFlagsOf, type Identity } from '../../src/auth/scope';
import { encodeSyncKey } from '../../src/sync/key';
import type { SyncAuthorContext } from '../../src/sync/rights';
import {
  fileAnnotations,
  PAGE_A,
  Random,
  randomRun,
  SyncNetwork,
  withSeed,
  type SimAnnotation,
} from '../helpers/syncDevices';

const FIXED_SEEDS = [
  1, 2, 3, 4, 5, 6, 7, 8, 9, 10, 11, 12, 13, 14, 15, 16, 17, 18, 19, 20, 42, 99, 1234, 4321, 65535,
  20261206, 31337, 271828, 314159, 8675309,
];

function seedsToRun(): number[] {
  const one = process.env.SYNC_GATE_SEED;
  if (one) return [Number(one)];
  const runs = Number(process.env.SYNC_GATE_RUNS ?? 0);
  const batch = Array.from({ length: runs }, () => Math.floor(Math.random() * 2 ** 31));
  return [...FIXED_SEEDS, ...batch];
}

const NOTE = 'named:3:file-note';
const NOTE_POPUP = 'base:3:obj:11';
const REPLY = 'named:3:file-reply';

describe('the sync gate with no server', () => {
  it('ends every device the same after random edits delivered in any order, some twice', () => {
    for (const seed of seedsToRun()) {
      withSeed(seed, (random) => {
        const network = new SyncNetwork({ devices: 2 + random.int(3) });
        randomRun(network, random, { edits: 40 + random.int(60), repeat: 0.25 });
        network.expectConverged();
      });
    }
  });

  it('two devices change one annotation: the later revision stands on both', () => {
    const network = new SyncNetwork({ devices: 2 });
    const [a, b] = network.devices;
    network.edit(0, (device) => device.update(NOTE, { contents: 'from a' }));
    network.edit(1, (device) => device.update(NOTE, { contents: 'from b' }));
    network.deliverAll(new Random(1));
    network.expectConverged();
    // Both wrote n = 1; the greater session stands.
    expect(a!.annotationAt(NOTE)!.contents).toBe('from b');
    expect(b!.annotationAt(NOTE)!.contents).toBe('from b');
  });

  it('an edit against a delete: whichever is later stands, on every device, in either order', () => {
    for (const [editor, deleter] of [
      [0, 1],
      [1, 0],
    ] as const) {
      for (const seed of [1, 2, 3, 4]) {
        withSeed(seed, (random) => {
          const network = new SyncNetwork({ devices: 3 });
          network.edit(editor, (device) => device.update(NOTE, { contents: 'edited' }));
          network.edit(deleter, (device) => device.delete(NOTE));
          network.deliverAll(random, { repeat: 0.3 });
          network.expectConverged();
          const shown = network.devices.map(
            (device) => device.annotationAt(NOTE)?.contents ?? null,
          );
          // Both are n = 1; session s1 is later than s0.
          expect(shown).toEqual(Array(3).fill(editor === 1 ? 'edited' : null));
        });
      }
    }
  });

  it('a reply that arrives before its comment waits for it, then shows', () => {
    const network = new SyncNetwork({ devices: 2 });
    const comment = network.edit(0, (device) => device.create({ subtype: 'text', named: true }))!;
    const commentKey = encodeSyncKey(comment.records[0]!.key);
    const reply = network.edit(0, (device) => device.create({ replyTo: commentKey }))!;
    const replyKey = encodeSyncKey(reply.records[0]!.key);

    const [first, second] = network.pending;
    const early = network.deliver(second!)!;
    expect(early.waiting.map((record) => encodeSyncKey(record.key))).toEqual([replyKey]);
    expect(network.devices[1]!.annotationAt(replyKey)).toBeNull();
    const late = network.deliver(first!)!;
    expect(late.applied.map((record) => encodeSyncKey(record.key))).toEqual([commentKey]);
    expect(network.devices[1]!.annotationAt(replyKey)).not.toBeNull();
    network.expectConverged();
  });

  it('a reply against a delete of its comment waits on every device, and an undo of the delete brings both back', () => {
    for (const seed of [1, 2, 3, 4, 5]) {
      withSeed(seed, (random) => {
        const network = new SyncNetwork({ devices: 3 });
        const comment = network.edit(0, (device) => device.create({ subtype: 'text' }))!;
        const commentKey = encodeSyncKey(comment.records[0]!.key);
        network.deliverAll(random);
        network.edit(0, (device) => device.delete(commentKey));
        const reply = network.edit(1, (device) => device.create({ replyTo: commentKey }))!;
        const replyKey = encodeSyncKey(reply.records[0]!.key);
        network.deliverAll(random, { repeat: 0.3 });
        network.expectConverged();
        for (const device of network.devices) {
          expect(device.annotationAt(commentKey)).toBeNull();
          expect([...device.state.waiting.keys()]).toContain(replyKey);
        }

        network.edit(0, (device) => device.undoDelete());
        network.deliverAll(random, { repeat: 0.3 });
        network.expectConverged();
        for (const device of network.devices) {
          expect(device.annotationAt(commentKey)).not.toBeNull();
          expect(device.annotationAt(replyKey)).not.toBeNull();
        }
      });
    }
  });

  it('an undo of a delete brings back what went with it, as it stands now', () => {
    const network = new SyncNetwork({ devices: 2 });
    network.edit(0, (device) => device.delete(NOTE));
    network.deliverAll(new Random(1));
    // The reply and the popup wait for the note; one is changed while it waits.
    network.edit(1, (device) => device.create({ popupOf: 'named:3:file-square' }));
    network.deliverAll(new Random(1));
    network.edit(0, (device) => device.undoDelete());
    network.deliverAll(new Random(2));
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(NOTE)).not.toBeNull();
      expect(device.annotationAt(REPLY)).not.toBeNull();
      expect(device.annotationAt(NOTE_POPUP)).not.toBeNull();
    }
  });

  it('two popups for one annotation: the one whose key sorts first shows, the other waits', () => {
    for (const seed of [1, 2, 3]) {
      withSeed(seed, (random) => {
        const network = new SyncNetwork({ devices: 3 });
        const square = network.edit(0, (device) => device.create({ subtype: 'square' }))!;
        const squareKey = encodeSyncKey(square.records[0]!.key);
        network.deliverAll(random);
        const popups = [0, 1].map((index) =>
          encodeSyncKey(
            network.edit(index, (device) => device.create({ popupOf: squareKey, named: true }))!
              .records[0]!.key,
          ),
        );
        network.deliverAll(random, { repeat: 0.3 });
        network.expectConverged();
        const [winner, loser] = [...popups].sort();
        for (const device of network.devices) {
          expect(device.annotationAt(winner!)).not.toBeNull();
          expect(device.annotationAt(loser!)).toBeNull();
          expect([...device.state.waiting.keys()]).toContain(loser);
        }

        // Once the shown one is deleted, the other takes its place.
        network.edit(2, (device) => device.delete(winner!));
        network.deliverAll(random, { repeat: 0.3 });
        network.expectConverged();
        for (const device of network.devices) expect(device.annotationAt(loser!)).not.toBeNull();
      });
    }
  });

  it('a popup that came with the file stands before one made since, whatever their keys', () => {
    const file: SimAnnotation[] = fileAnnotations().map((annotation) =>
      annotation.subtype === 'popup' ? { ...annotation, nm: 'zzz-file-popup' } : annotation,
    );
    const filePopup = 'named:3:zzz-file-popup';
    const network = new SyncNetwork({ devices: 3, file });
    // s0 deletes the file's popup and makes another; s2, which hasn't seen
    // the delete, changes the file's popup later.
    network.edit(0, (device) => device.delete(filePopup));
    const made = network.edit(0, (device) => device.create({ popupOf: NOTE }))!;
    const madeKey = encodeSyncKey(made.records[0]!.key);
    expect(madeKey < filePopup).toBe(true);
    network.edit(2, (device) => device.update(filePopup, { contents: 'kept' }));
    network.deliverAll(new Random(3), { repeat: 0.3 });
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(filePopup)?.contents).toBe('kept');
      expect(device.annotationAt(madeKey)).toBeNull();
    }
  });

  it("a note opened while its popup is moved keeps both: the flag is in the note's record only", () => {
    for (const seed of [1, 2, 3]) {
      withSeed(seed, (random) => {
        const network = new SyncNetwork({ devices: 3 });
        const opened = network.edit(0, (device) => device.setOpen(NOTE, true))!;
        expect(opened.records.map((record) => encodeSyncKey(record.key))).toEqual([NOTE]);
        const moved = network.edit(1, (device) =>
          device.update(NOTE_POPUP, { rect: { x: 300, y: 300, width: 20, height: 10 } }),
        )!;
        expect(moved.records[0]!.data).not.toHaveProperty('open');
        network.deliverAll(random, { repeat: 0.3 });
        network.expectConverged();
        for (const device of network.devices) {
          expect(device.annotationAt(NOTE)!.open).toBe(true);
          expect(device.annotationAt(NOTE_POPUP)!.open).toBe(true);
          expect(device.annotationAt(NOTE_POPUP)!.rect).toEqual({
            x: 300,
            y: 300,
            width: 20,
            height: 10,
          });
        }
      });
    }
  });

  it('a removed name keeps its key: the record has no name, and every device finds the annotation by its key', () => {
    const network = new SyncNetwork({ devices: 3 });
    const made = network.edit(0, (device) => device.create({ subtype: 'square', named: true }))!;
    const key = encodeSyncKey(made.records[0]!.key);
    // s2 hears of it only once its name is gone.
    network.deliverTo(1);
    network.pending = network.pending.filter(
      (message) => message.kind !== 'records' || message.to !== 2,
    );
    const removed = network.edit(0, (device) => device.removeName(key))!;
    expect(encodeSyncKey(removed.records[0]!.key)).toBe(key);
    expect(removed.records[0]!.data!.nm).toBeNull();
    network.deliverAll(new Random(4));
    network.edit(2, (device) => device.update(key, { contents: 'still found' }));
    network.deliverAll(new Random(5));
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(key)!.nm).toBeNull();
      expect(device.annotationAt(key)!.contents).toBe('still found');
    }
  });

  it('a rename is a delete of the old key and the annotation under the new one, its replies with it', () => {
    const network = new SyncNetwork({ devices: 2 });
    const renamed = network.edit(0, (device) => device.rename(NOTE))!;
    const keys = renamed.records.map((record) => [encodeSyncKey(record.key), record.data === null]);
    expect(keys[0]).toEqual([NOTE, true]);
    expect(keys.map(([key]) => key)).toEqual(expect.arrayContaining([REPLY, NOTE_POPUP]));
    network.deliverAll(new Random(6));
    network.expectConverged();
    const newKey = keys[1]![0] as string;
    expect(network.devices[1]!.annotationAt(newKey)).not.toBeNull();
    expect(network.devices[1]!.annotationAt(REPLY)).not.toBeNull();
  });
});

describe('the sync gate with name prefixes', () => {
  const flags = permissionFlagsOf(null);
  const contextOf = (
    identity: Identity,
    scope: string[],
    namePrefix: string,
  ): SyncAuthorContext => ({
    author: { identity, scope, namePrefix },
    permissionFlags: flags,
    protection: null,
  });
  const selfOnly = ['doc.annotate.modify', 'annotations:update:self', 'annotations:delete:self'];
  const ben = contextOf({ userId: 'ben', displayName: 'Ben' }, selfOnly, 'ben-');
  const mallory = contextOf({ userId: 'mallory', displayName: 'Mallory' }, selfOnly, 'mal-');
  const admin = contextOf({ userId: 'admin', displayName: 'Admin' }, ['*'], 'adm-');
  const reader = contextOf({ userId: 'rita', displayName: 'Rita' }, selfOnly, 'rita-');

  /** Ben, Mallory, an admin and a reader. Mallory's device mints Ben's names, as an attacker's would. */
  function network(): SyncNetwork {
    return new SyncNetwork({
      devices: 4,
      authors: [ben, mallory, admin, reader],
      prefixes: ['ben-', 'ben-', 'adm-', 'rita-'],
    });
  }
  const BEN_KEY = `named:${PAGE_A.objectNumber}:ben-1`;
  const honest = (net: SyncNetwork) => [net.devices[0]!, net.devices[2]!, net.devices[3]!];

  it("a record under another author's name that arrives before the original waits, then is dropped", () => {
    const net = network();
    const forged = net.edit(1, (device) => device.create({ subtype: 'square' }))!;
    expect(encodeSyncKey(forged.records[0]!.key)).toBe(BEN_KEY);
    net.deliverTo(3);
    expect(net.devices[3]!.annotationAt(BEN_KEY)).toBeNull();
    expect(net.devices[3]!.state.unconfirmed.get(BEN_KEY)).toHaveLength(1);

    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverAll(new Random(7));
    for (const device of honest(net)) {
      expect(device.annotationAt(BEN_KEY)!.userId).toBe('ben');
      expect(device.state.unconfirmed.size).toBe(0);
    }
    const [first, ...others] = honest(net).map((device) => device.snapshot());
    for (const other of others) expect(other).toEqual(first);
  });

  it("a record under another author's name that arrives after the original is dropped", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverAll(new Random(8));
    net.edit(1, (device) => device.update(BEN_KEY, { contents: 'mallory was here' }));
    net.edit(1, (device) => device.delete(BEN_KEY));
    for (const index of [0, 2, 3]) net.deliverTo(index);
    for (const device of honest(net)) {
      expect(device.annotationAt(BEN_KEY)!.contents).toBe('s0 made it');
      const dropped = device.plans.flatMap((plan) =>
        plan.result.dropped.map((drop) => drop.reason),
      );
      expect(dropped).toEqual(['permission-denied', 'permission-denied']);
    }
  });

  it("an admin's change that arrives before the annotation it changes waits for it, then is applied as the admin's", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverTo(2);
    net.edit(2, (device) => device.update(BEN_KEY, { contents: 'moderated' }));
    // The reader gets the admin's change first.
    net.deliverTo(
      3,
      (messages) =>
        messages.find((message) => message.kind === 'records' && message.from === 2) ??
        messages[0]!,
    );
    net.deliverAll(new Random(9));
    for (const device of honest(net)) {
      const annotation = device.annotationAt(BEN_KEY)!;
      expect(annotation.contents).toBe('moderated');
      expect(annotation.userId).toBe('ben');
      expect(annotation.modifiedBy).toBe('admin');
    }
    const [first, ...others] = honest(net).map((device) => device.snapshot());
    for (const other of others) expect(other).toEqual(first);
  });

  it.fails(
    "every device ends the same when an admin's later change meets the author's delete",
    () => {
      // The admin's change (2, s2) is later than Ben's delete (2, s0). A device
      // that has the delete first can't let the admin's record make Ben's
      // annotation again, so it holds it; one that has the change first
      // applies it, and the delete is then earlier.
      const net = network();
      net.edit(0, (device) => device.create({ subtype: 'square' }));
      net.deliverAll(new Random(10));
      net.edit(0, (device) => device.delete(BEN_KEY));
      net.edit(2, (device) => device.update(BEN_KEY, { contents: 'moderated' }));
      net.deliverTo(
        3,
        (messages) =>
          messages.find((message) => message.kind === 'records' && message.from === 0) ??
          messages[0]!,
      );
      net.deliverAll(new Random(10));
      expect(net.devices[3]!.snapshot()).toEqual(net.devices[2]!.snapshot());
    },
  );

  it.fails(
    "every device holds the same records when another author's later record meets a delete",
    () => {
      // Mallory's change (2, s1) is later than Ben's delete (2, s0): a device
      // that has the delete first holds it unconfirmed for good; one that has
      // it first drops it.
      const net = network();
      net.edit(0, (device) => device.create({ subtype: 'square' }));
      net.deliverAll(new Random(11));
      net.edit(0, (device) => device.delete(BEN_KEY));
      net.edit(1, (device) => device.update(BEN_KEY, { contents: 'mallory was here' }));
      net.deliverTo(
        3,
        (messages) =>
          messages.find((message) => message.kind === 'records' && message.from === 0) ??
          messages[0]!,
      );
      net.deliverTo(
        2,
        (messages) =>
          messages.find((message) => message.kind === 'records' && message.from === 1) ??
          messages[0]!,
      );
      expect(net.devices[3]!.state.unconfirmed.size).toBe(net.devices[2]!.state.unconfirmed.size);
    },
  );
});
