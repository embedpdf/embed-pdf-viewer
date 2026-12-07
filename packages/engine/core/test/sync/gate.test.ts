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
import { EngineErrorCode } from '../../src/errors/EngineErrorCode';
import { annotationKey } from '../../src/identity/annotationKey';
import { encodeSyncKey } from '../../src/sync/key';
import type { SyncAuthorContext } from '../../src/sync/rights';
import type { SyncRecord } from '../../src/sync/types';
import {
  differences,
  disagreements,
  fileAnnotations,
  randomName,
  PAGE_A,
  PAGE_B,
  Random,
  randomRun,
  SyncNetwork,
  withSeed,
  SimDevice,
  type SimAnnotation,
  type SimChange,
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
const SQUARE = 'base:3:obj:12';

/** Messages from device `from` first, then the rest oldest first. */
const firstFrom =
  (from: number) =>
  <M extends { kind: string }>(messages: M[]): M =>
    messages.find(
      (message) => message.kind === 'records' && (message as { from?: number }).from === from,
    ) ?? messages[0]!;

describe('the sync gate with no server', () => {
  it('ends every device the same after random edits delivered in any order, some twice', () => {
    let keysOnly = 0;
    for (const seed of seedsToRun()) {
      withSeed(seed, (random) => {
        const network = new SyncNetwork({ devices: 2 + random.int(3) });
        randomRun(network, random, { edits: 40 + random.int(60), repeat: 0.25 });
        network.expectConverged();
        for (const device of network.devices) keysOnly += device.keysOnlyChanges;
      });
    }
    // Each device checked every change that needed no record against its records.
    expect(keysOnly).toBeGreaterThan(0);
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

        network.edit(0, (device) => device.undo());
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
    network.edit(0, (device) => device.undo());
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

  it("an undo of a popup's delete comes back with its link to the note, or not at all: left alone when the note changed since", () => {
    const since: [string, (device: SimDevice) => SimChange | null][] = [
      ['changed', (device) => device.update(NOTE, { contents: 'changed' })],
      ['another popup', (device) => device.create({ popupOf: NOTE })],
    ];
    // On another device: a change on the device that undoes is its last
    // step, which its undo takes back first.
    for (const [what, write] of since) {
      const network = new SyncNetwork({ devices: 2 });
      network.edit(0, (device) => device.delete(NOTE_POPUP));
      network.deliverAll(new Random(1));
      network.edit(1, write);
      network.deliverAll(new Random(2));
      expect(
        network.edit(0, (device) => device.undo()),
        what,
      ).toBeNull();
      network.deliverAll(new Random(3));
      network.expectConverged();
      for (const device of network.devices) {
        expect(device.annotationAt(NOTE_POPUP), what).toBeNull();
        expect(device.annotationAt(NOTE)!.popup === null, what).toBe(what === 'changed');
      }
    }
    // The note as the delete left it: the popup comes back linked, on every device.
    const network = new SyncNetwork({ devices: 2 });
    network.edit(0, (device) => device.delete(NOTE_POPUP));
    network.deliverAll(new Random(1));
    expect(network.edit(0, (device) => device.undo())).not.toBeNull();
    network.deliverAll(new Random(2));
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(NOTE)!.popup).toEqual(device.annotationAt(NOTE_POPUP)!.ref);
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

  it('a new name is a change under the same key: the annotation keeps its popup and its reply on every device', () => {
    const network = new SyncNetwork({ devices: 2 });
    const renamed = network.edit(0, (device) => device.rename(NOTE, 'new-name'))!;
    expect(renamed.records.map((record) => encodeSyncKey(record.key))).toEqual([NOTE]);
    network.deliverAll(new Random(6));
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(NOTE)!.nm).toBe('new-name');
      expect(device.annotationAt(NOTE_POPUP)!.parent).toEqual(device.annotationAt(NOTE)!.ref);
      expect(device.annotationAt(REPLY)!.reply!.to).toEqual(device.annotationAt(NOTE)!.ref);
    }
  });

  it('a name changed while a reply to the annotation is made elsewhere: the reply shows on every device, in either order', () => {
    for (const first of [0, 1]) {
      const network = new SyncNetwork({ devices: 3 });
      network.edit(0, (device) => device.rename(NOTE, 'new-name'));
      const reply = network.edit(1, (device) => device.create({ replyTo: NOTE }))!;
      const replyKey = encodeSyncKey(reply.records[0]!.key);
      network.deliverTo(2, firstFrom(first));
      network.deliverAll(new Random(20 + first));
      network.expectConverged();
      for (const device of network.devices) {
        const note = device.annotationAt(NOTE)!;
        expect(note.nm).toBe('new-name');
        expect(device.annotationAt(replyKey)!.reply!.to).toEqual(note.ref);
      }
    }
  });

  it('two devices that give two annotations one name by a new name: both keep it, each under its own key', () => {
    const network = new SyncNetwork({ devices: 3 });
    network.edit(0, (device) => device.rename(NOTE, 'one-name'));
    network.edit(1, (device) => device.rename(SQUARE, 'one-name'));
    network.deliverAll(new Random(22));
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(NOTE)!.nm).toBe('one-name');
      expect(device.annotationAt(SQUARE)!.nm).toBe('one-name');
    }
    // A local write still refuses a name another annotation on the page has.
    expect(network.devices[2]!.rename(REPLY, 'one-name')).toBeNull();
    expect(network.devices[2]!.create({ subtype: 'square', nm: 'one-name' })).toBeNull();
  });

  it('two devices that give two annotations one name by a create: both keep it, each under a key the engine minted', () => {
    const network = new SyncNetwork({ devices: 3 });
    const square = network.edit(0, (device) => device.create({ subtype: 'square', nm: 'same' }))!;
    const circle = network.edit(1, (device) => device.create({ subtype: 'circle', nm: 'same' }))!;
    const keys = [square, circle].map((made) => encodeSyncKey(made.records[0]!.key));
    expect(keys).toEqual(['named:3:s0-1', 'named:3:s1-1']);
    network.deliverAll(new Random(26));
    network.expectConverged();
    for (const device of network.devices) {
      expect(keys.map((key) => device.annotationAt(key)!.nm)).toEqual(['same', 'same']);
    }
    expect(network.devices[2]!.create({ subtype: 'square', nm: 'same' })).toBeNull();
  });

  it("a note and a square made with one name at the same moment: both are kept, and the note's popup ends the same on every device", () => {
    const network = new SyncNetwork({ devices: 2 });
    const note = network.edit(0, (device) => device.create({ subtype: 'text', nm: 'same' }))!;
    const noteKey = encodeSyncKey(note.records[0]!.key);
    network.edit(0, (device) => device.setOpen(noteKey, true));
    network.edit(0, (device) => device.create({ popupOf: noteKey, named: false }));
    const square = network.edit(1, (device) => device.create({ subtype: 'square', nm: 'same' }))!;
    network.deliverAll(new Random(27));
    network.expectConverged();
    for (const device of network.devices) {
      const shown = device.annotationAt(noteKey)!;
      expect(shown.subtype).toBe('text');
      expect(device.annotations.get(annotationKey(shown.popup!))!.open).toBe(true);
      expect(device.annotationAt(encodeSyncKey(square.records[0]!.key))!.nm).toBe('same');
    }
  });

  it('a create with a name the app picked gets a key the engine minted, and one with a name the engine minted is keyed by it', () => {
    const network = new SyncNetwork({ devices: 2 });
    const picked = network.edit(0, (device) => device.create({ subtype: 'square', nm: 'picked' }))!;
    expect(picked.records[0]!.key).toEqual({ kind: 'named', page: PAGE_A, name: 's0-1' });
    expect(picked.records[0]!.data!.nm).toBe('picked');
    const minted = network.edit(0, (device) => device.create({ subtype: 'square' }))!;
    expect(minted.records[0]!.key).toEqual({ kind: 'named', page: PAGE_A, name: 's0-2' });
    expect(minted.records[0]!.data!.nm).toBe('s0-2');
    network.deliverAll(new Random(28));
    network.expectConverged();
    expect(network.devices[1]!.annotationAt('named:3:s0-1')!.nm).toBe('picked');
  });

  it('a create with the name of a deleted key gets a key of its own, and the deleted key stays deleted', () => {
    const network = new SyncNetwork({ devices: 2 });
    network.edit(0, (device) => device.delete(REPLY));
    network.deliverAll(new Random(23));
    const made = network.edit(1, (device) =>
      device.create({ subtype: 'square', nm: 'file-reply' }),
    )!;
    const key = encodeSyncKey(made.records[0]!.key);
    expect(key).not.toBe(REPLY);
    expect(made.records[0]!.data!.nm).toBe('file-reply');
    network.deliverAll(new Random(23));
    network.expectConverged();
    for (const device of network.devices) {
      expect(device.annotationAt(REPLY)).toBeNull();
      expect(device.snapshot().deleted).toHaveProperty([REPLY]);
      expect(device.annotationAt(key)!.nm).toBe('file-reply');
    }
  });

  it('an undo of a new name is a change back under the same key, and keeps what was linked to it since', () => {
    const network = new SyncNetwork({ devices: 3 });
    network.edit(0, (device) => device.rename(NOTE, 'new-name'));
    network.deliverAll(new Random(24));
    const reply = network.edit(1, (device) => device.create({ replyTo: NOTE }))!;
    const replyKey = encodeSyncKey(reply.records[0]!.key);
    // The engine's undo of an update is an update back: the old name, under the same key.
    const undone = network.edit(0, (device) => device.rename(NOTE, 'file-note'))!;
    expect(undone.records.map((record) => encodeSyncKey(record.key))).toEqual([NOTE]);
    network.deliverAll(new Random(25));
    network.expectConverged();
    for (const device of network.devices) {
      const note = device.annotationAt(NOTE)!;
      expect(note.nm).toBe('file-note');
      expect(device.annotationAt(replyKey)!.reply!.to).toEqual(note.ref);
    }
  });
});

describe('the sync gate with authors', () => {
  const flags = permissionFlagsOf(null);
  const contextOf = (
    identity: Identity,
    scope: string[],
    namePrefix?: string,
  ): SyncAuthorContext => ({
    author: { identity, scope, ...(namePrefix !== undefined ? { namePrefix } : {}) },
    permissionFlags: flags,
    protection: null,
  });
  const selfOnly = ['doc.annotate.modify', 'annotations:update:self', 'annotations:delete:self'];
  const ben = contextOf({ userId: 'ben', displayName: 'Ben' }, selfOnly, 'ben-');
  const mallory = contextOf({ userId: 'mallory', displayName: 'Mallory' }, selfOnly, 'mal-');
  const admin = contextOf({ userId: 'admin', displayName: 'Admin' }, ['*'], 'adm-');
  const rita = contextOf({ userId: 'rita', displayName: 'Rita' }, selfOnly, 'rita-');
  const ron = contextOf({ userId: 'ron', displayName: 'Ron' }, selfOnly, 'ron-');
  const kiosk: SyncAuthorContext = {
    author: { identity: { displayName: 'Kiosk' }, scope: ['*'], namePrefix: 'kiosk-' },
    permissionFlags: flags,
    protection: null,
  };
  const BENS_OWNER = { author: 'Ben', userId: 'ben', createdBy: 'ben', groupId: null };

  /**
   * Ben, Mallory, an admin, and two readers. Mallory's device mints Ben's
   * names, as an attacker's would.
   */
  function network(): SyncNetwork {
    return new SyncNetwork({
      devices: 5,
      authors: [ben, mallory, admin, rita, ron],
      prefixes: ['ben-', 'ben-', 'adm-', 'rita-', 'ron-'],
    });
  }
  const BEN_KEY = `named:${PAGE_A.objectNumber}:ben-1`;
  const honest = (net: SyncNetwork) => [0, 2, 3, 4].map((index) => net.devices[index]!);
  const expectHonestAgree = (net: SyncNetwork) => expect(disagreements(honest(net))).toEqual([]);
  const droppedOn = (device: SimDevice) =>
    device.plans.flatMap((plan) => plan.result.dropped.map((drop) => drop.reason));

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
    expectHonestAgree(net);
  });

  it("a create with a name the app picked gets a key under the author's prefix, and is applied as theirs at once", () => {
    const net = network();
    const made = net.edit(0, (device) => device.create({ subtype: 'square', nm: 'picked' }))!;
    expect(encodeSyncKey(made.records[0]!.key)).toBe(BEN_KEY);
    for (const index of [2, 3, 4]) net.deliverTo(index);
    for (const device of honest(net)) {
      const annotation = device.annotationAt(BEN_KEY)!;
      expect(annotation.nm).toBe('picked');
      expect(annotation.userId).toBe('ben');
      expect(device.state.unconfirmed.size).toBe(0);
    }
    expectHonestAgree(net);
  });

  it("a record under another author's name that arrives after the original is dropped", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverAll(new Random(8));
    net.edit(1, (device) => device.update(BEN_KEY, { contents: 'mallory was here' }));
    net.edit(1, (device) => device.delete(BEN_KEY));
    for (const index of [0, 2, 3, 4]) net.deliverTo(index);
    for (const device of honest(net)) {
      expect(device.annotationAt(BEN_KEY)!.contents).toBe('s0 made it');
      expect(droppedOn(device)).toEqual(['permission-denied', 'permission-denied']);
    }
  });

  it("an admin's change that arrives before the annotation it changes waits for it, then is applied as the admin's", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverTo(2);
    net.edit(2, (device) => device.update(BEN_KEY, { contents: 'moderated' }));
    net.deliverTo(3, firstFrom(2));
    net.deliverAll(new Random(9));
    for (const device of honest(net)) {
      const annotation = device.annotationAt(BEN_KEY)!;
      expect(annotation.contents).toBe('moderated');
      expect(annotation.userId).toBe('ben');
      expect(annotation.modifiedBy).toBe('admin');
    }
    expectHonestAgree(net);
  });

  it("an admin's change later than the author's delete brings the annotation back on every device, in either order", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverAll(new Random(10));
    const deleted = net.edit(0, (device) => device.delete(BEN_KEY))!;
    expect(deleted.records[0]!.owner).toEqual(BENS_OWNER);
    net.edit(2, (device) => device.update(BEN_KEY, { contents: 'moderated' }));
    // Rita has the delete first, Ron the admin's change.
    net.deliverTo(3, firstFrom(0));
    net.deliverTo(4, firstFrom(2));
    net.deliverAll(new Random(10));
    for (const device of honest(net)) {
      const annotation = device.annotationAt(BEN_KEY)!;
      expect(annotation.contents).toBe('moderated');
      expect([annotation.userId, annotation.author, annotation.modifiedBy]).toEqual([
        'ben',
        'Ben',
        'admin',
      ]);
    }
    expectHonestAgree(net);
  });

  it("a reviewer's record later than the author's delete is dropped on every device, in either order", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverAll(new Random(11));
    net.edit(0, (device) => device.delete(BEN_KEY));
    net.edit(1, (device) => device.update(BEN_KEY, { contents: 'mallory was here' }));
    net.deliverTo(3, firstFrom(0));
    net.deliverTo(4, firstFrom(1));
    net.deliverAll(new Random(11));
    for (const device of honest(net)) {
      expect(device.annotationAt(BEN_KEY)).toBeNull();
      expect(device.state.unconfirmed.size).toBe(0);
      expect(device.snapshot().deleted[BEN_KEY]).toEqual(BENS_OWNER);
      expect(droppedOn(device)).toContain('permission-denied');
    }
    expectHonestAgree(net);
  });

  it('checks a record held for a key again once the key has a delete with an owner', () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverTo(2);
    net.edit(0, (device) => device.delete(BEN_KEY));
    net.edit(2, (device) => device.update(BEN_KEY, { contents: 'moderated' }));
    // Rita gets the admin's change first: a key she has never seen, under
    // Ben's name, so it is held. Ben's delete then gives the key its owner.
    net.deliverTo(3, firstFrom(2));
    const rita = net.devices[3]!;
    expect(rita.annotationAt(BEN_KEY)!.contents).toBe('moderated');
    expect(rita.state.unconfirmed.size).toBe(0);
    net.deliverAll(new Random(12));
    for (const device of honest(net)) {
      expect(device.annotationAt(BEN_KEY)!.contents).toBe('moderated');
    }
    expectHonestAgree(net);
  });

  it('keeps the owner of a delete loaded from rows', () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    const row = net.edit(0, (device) => device.delete(BEN_KEY))!.records[0]!;
    const later = (session: string, contents: string): SyncRecord => ({
      type: 'annotation',
      key: row.key,
      rev: { n: row.rev.n + 1, session },
      data: { ...net.sent[0]!.data!, contents },
      resources: {},
    });

    const loaded = new SimDevice('loader', net.file, false);
    loaded.receive([row]);
    expect(loaded.snapshot().deleted[BEN_KEY]).toEqual(BENS_OWNER);
    expect(loaded.receive([later('s1', 'mallory was here')], mallory).dropped).toHaveLength(1);
    expect(loaded.annotationAt(BEN_KEY)).toBeNull();
    loaded.receive([later('s2', 'moderated')], admin);
    const back = loaded.annotationAt(BEN_KEY)!;
    expect([back.contents, back.userId, back.modifiedBy]).toEqual(['moderated', 'ben', 'admin']);
  });

  /**
   * A random edit within what `context` allows: an admin changes anything,
   * anyone else only their own annotations, a new name, an undo and a redo
   * included.
   */
  function editWithin(
    device: SimDevice,
    context: SyncAuthorContext,
    random: Random,
  ): SimChange | null {
    const { identity, scope } = context.author;
    const shown = device.shownKeys();
    const choice = random.int(100);
    if (choice < 20) {
      return device.create({
        subtype: random.pick(['square', 'text']),
        page: random.pick([PAGE_A, PAGE_B]),
      });
    }
    if (choice < 32) {
      const parents = shown.filter((key) => device.annotationAt(key)!.subtype !== 'popup');
      return parents.length > 0 ? device.create({ replyTo: random.pick(parents) }) : null;
    }
    if (choice < 38) return device.undo();
    if (choice < 42) return device.redo();
    const theirs = scope.includes('*')
      ? shown
      : shown.filter((key) => device.annotationAt(key)!.userId === identity.userId);
    if (theirs.length === 0) return null;
    const key = random.pick(theirs);
    if (choice < 62) {
      return device.update(key, { contents: `${device.session} wrote ${random.int(1000)}` });
    }
    if (choice < 77) {
      if (random.chance(0.2)) return device.removeName(key);
      return random.chance(0.4)
        ? device.rename(key, randomName(device, random))
        : device.rename(key);
    }
    return device.delete(key);
  }

  it("ends every device the same after random edits, each within its author's rights, delivered in any order", () => {
    const people = [ben, admin, rita, ron];
    for (const seed of seedsToRun()) {
      withSeed(seed, (random) => {
        const net = new SyncNetwork({
          devices: people.length,
          authors: people,
          prefixes: ['ben-', 'adm-', 'rita-', 'ron-'],
        });
        for (let step = 30 + random.int(40); step > 0; step -= 1) {
          const index = random.int(people.length);
          net.edit(index, (device) => editWithin(device, people[index]!, random));
          for (let count = random.int(4); count > 0 && net.pending.length > 0; count -= 1) {
            net.deliverOne(random, { repeat: 0.25 });
          }
        }
        net.deliverAll(random, { repeat: 0.25 });
        expect(disagreements(net.devices)).toEqual([]);
      });
    }
  });

  it('a change checked as an author with no user id is refused, and nothing changes', () => {
    const net = new SyncNetwork({
      devices: 2,
      authors: [kiosk, rita],
      prefixes: ['kiosk-', 'rita-'],
    });
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    const before = net.devices[1]!.snapshot();
    expect(() => net.deliverTo(1)).toThrow(
      expect.objectContaining({ code: EngineErrorCode.InvalidArg }),
    );
    expect(net.devices[1]!.snapshot()).toEqual(before);
  });

  it("an admin's new name for Ben's annotation keeps it Ben's on every device, changed by the admin", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverAll(new Random(14));
    const renamed = net.edit(2, (device) => device.rename(BEN_KEY))!;
    expect(renamed.records.map((record) => encodeSyncKey(record.key))).toEqual([BEN_KEY]);
    net.deliverAll(new Random(14));
    for (const device of honest(net)) {
      const annotation = device.annotationAt(BEN_KEY)!;
      expect([annotation.nm, annotation.author, annotation.userId, annotation.modifiedBy]).toEqual([
        'adm-1',
        'Ben',
        'ben',
        'admin',
      ]);
    }
    expectHonestAgree(net);
  });

  it("a new name for Ben's comment keeps Rita's reply with it on every device", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'text' }));
    net.deliverAll(new Random(15));
    net.edit(3, (device) => device.create({ replyTo: BEN_KEY }));
    net.deliverAll(new Random(15));
    net.edit(0, (device) => device.rename(BEN_KEY));
    net.deliverAll(new Random(15));
    const reply = `named:${PAGE_A.objectNumber}:rita-1`;
    for (const device of honest(net)) {
      const comment = device.annotationAt(BEN_KEY)!;
      expect(comment.nm).toBe('ben-2');
      expect(device.annotationAt(reply)!.reply!.to).toEqual(comment.ref);
    }
    expectHonestAgree(net);
  });

  /** The keys the latest plan on `device` writes, a remove included. */
  const writtenBy = (device: SimDevice) =>
    device.plans
      .at(-1)!
      .writes.map((write) => encodeSyncKey(write.type === 'remove' ? write.key : write.record.key));

  /** Ben's comment with Rita's reply, on every device. */
  function thread(net: SyncNetwork, seed: number): string {
    const comment = net.edit(0, (device) => device.create({ subtype: 'text' }))!;
    net.deliverAll(new Random(seed));
    const reply = net.edit(3, (device) =>
      device.create({ replyTo: encodeSyncKey(comment.records[0]!.key) }),
    )!;
    net.deliverAll(new Random(seed));
    return encodeSyncKey(reply.records[0]!.key);
  }

  it("on the device that undid, sync has nothing to write for Rita's reply when what came back is what stands for it", () => {
    const net = network();
    const replyKey = thread(net, 23);
    net.edit(2, (device) => device.delete(BEN_KEY));
    net.deliverAll(new Random(23));
    net.edit(2, (device) => device.undo());
    expect(writtenBy(net.devices[2]!)).not.toContain(replyKey);
    net.deliverAll(new Random(23));
    expectHonestAgree(net);
  });

  it("Rita's change to her reply while Ben's comment is deleted stands after the admin's undo, on every device, in either order", () => {
    for (const undoFirst of [true, false]) {
      const net = network();
      const replyKey = thread(net, 22);
      net.edit(2, (device) => device.delete(BEN_KEY));
      // Rita hasn't heard of the delete when she changes her reply.
      const changed = net.edit(3, (device) => device.update(replyKey, { contents: 'later' }))!;
      if (undoFirst) {
        net.edit(2, (device) => device.undo());
      } else {
        net.deliverTo(2);
        net.edit(2, (device) => device.undo());
        // What came back is older than what stands for the reply: sync writes that.
        expect(writtenBy(net.devices[2]!)).toContain(replyKey);
      }
      net.deliverAll(new Random(22));
      expectHonestAgree(net);
      // Ben's, the admin's, Rita's and Ron's: the admin's undo put back who had changed it.
      expect(honest(net).map((device) => device.annotationAt(BEN_KEY)!.modifiedBy)).toEqual([
        'admin',
        'ben',
        'admin',
        'admin',
      ]);
      for (const device of honest(net)) {
        const reply = device.annotationAt(replyKey)!;
        expect([reply.contents, reply.modifiedBy, reply.modifiedAt]).toEqual([
          'later',
          'rita',
          changed.records[0]!.data!.modifiedAt,
        ]);
      }
    }
  });

  // Known to end differently: opening a popup names the popup, and writes
  // its note's open flag, which travels in the note's record. The device
  // that opened keeps who last changed the note; every other device checks
  // the note's record as the opener's write and says the opener changed it.
  it.fails(
    "an admin who opens the popup of Ben's note: the note ends the same on every device, the admin's own included",
    () => {
      const net = network();
      net.edit(0, (device) => device.create({ subtype: 'text' }));
      const popup = net.edit(0, (device) => device.create({ popupOf: BEN_KEY }))!;
      const popupKey = encodeSyncKey(popup.records[0]!.key);
      net.deliverAll(new Random(24));
      const opened = net.edit(2, (device) => device.setOpen(popupKey, true))!;
      expect(opened.records.map((record) => encodeSyncKey(record.key)).sort()).toEqual(
        [BEN_KEY, popupKey].sort(),
      );
      net.deliverAll(new Random(24));
      // Ben's, Rita's and Ron's devices say the admin; the admin's says Ben.
      expect(honest(net).map((device) => device.annotationAt(BEN_KEY)!.modifiedBy)).toEqual([
        'admin',
        'admin',
        'admin',
        'admin',
      ]);
      expectHonestAgree(net);
    },
  );

  it("a redo after an admin's undo of an update to Ben's annotation ends the same on every device", () => {
    const net = network();
    net.edit(0, (device) => device.create({ subtype: 'square' }));
    net.deliverAll(new Random(20));
    const moderated = net.edit(2, (device) => device.update(BEN_KEY, { contents: 'moderated' }))!;
    net.edit(2, (device) => device.undo());
    // Ben changes it between the undo and the redo; Rita has the redo first.
    net.deliverTo(0);
    net.edit(0, (device) => device.update(BEN_KEY, { rect: { x: 1, y: 1, width: 5, height: 5 } }));
    const redone = net.edit(2, (device) => device.redo())!;
    expect(redone.records.map((record) => encodeSyncKey(record.key))).toEqual([BEN_KEY]);
    net.deliverTo(3, firstFrom(2));
    net.deliverAll(new Random(20));
    for (const device of honest(net)) {
      const annotation = device.annotationAt(BEN_KEY)!;
      expect([annotation.contents, annotation.userId, annotation.modifiedBy]).toEqual([
        'moderated',
        'ben',
        'admin',
      ]);
      expect(annotation.modifiedAt).toBe(moderated.records[0]!.data!.modifiedAt);
    }
    expectHonestAgree(net);
  });

  describe('an undo puts back exactly what was there, as the engine does', () => {
    const moderator = ['doc.annotate.modify', 'annotations:update:all', 'annotations:delete:all'];
    const alice = contextOf({ userId: 'alice', displayName: 'Alice' }, selfOnly, 'alice-');
    const benModerates = contextOf({ userId: 'ben', displayName: 'Ben' }, moderator, 'ben-');
    const ritaModerates = contextOf({ userId: 'rita', displayName: 'Rita' }, moderator, 'rita-');
    const NOTE_KEY = `named:${PAGE_A.objectNumber}:alice-1`;

    /** Alice, and Ben and Rita, who may change anyone's annotations, with Alice's note on every device. */
    function withAlicesNote(seed: number): SyncNetwork {
      const net = new SyncNetwork({
        devices: 3,
        authors: [alice, benModerates, ritaModerates],
        prefixes: ['alice-', 'ben-', 'rita-'],
      });
      net.edit(0, (device) => device.create({ subtype: 'text' }));
      net.deliverAll(new Random(seed));
      return net;
    }
    /** Who last changed `key` on Alice's, Ben's and Rita's devices. */
    const modifiedByOn = (net: SyncNetwork, key: string) =>
      net.devices.map((device) => device.annotationAt(key)!.modifiedBy);
    /** Every device holds exactly the same, `modifiedBy` included. */
    const expectIdentical = (net: SyncNetwork) => {
      const [first, ...others] = net.devices.map((device) => device.snapshot());
      for (const other of others) expect(differences(first!, other)).toEqual([]);
    };

    it("Ben's undo of his update to Alice's note: Ben's device says Alice, Alice's and Rita's say Ben, until Rita changes it", () => {
      const net = withAlicesNote(30);
      const made = net.devices[0]!.annotationAt(NOTE_KEY)!;
      net.edit(1, (device) => device.update(NOTE_KEY, { contents: 'moderated' }));
      net.deliverAll(new Random(30));
      expect(modifiedByOn(net, NOTE_KEY)).toEqual(['ben', 'ben', 'ben']);

      const undone = net.edit(1, (device) => device.undo())!;
      // The undo sends what it put back: Alice's text, date and label.
      expect(undone.records[0]!.data).toMatchObject({
        contents: 's0 made it',
        modifiedBy: 'alice',
        modifiedAt: made.modifiedAt,
      });
      net.deliverAll(new Random(30));
      // Alice's and Rita's devices check the record as Ben's write.
      expect(modifiedByOn(net, NOTE_KEY)).toEqual(['ben', 'alice', 'ben']);
      for (const device of net.devices) {
        expect(device.annotationAt(NOTE_KEY)).toMatchObject({
          contents: 's0 made it',
          modifiedAt: made.modifiedAt,
        });
      }
      expect([...net.devices[1]!.ownUndoKeys()]).toEqual([NOTE_KEY]);
      expect(disagreements(net.devices)).toEqual([]);

      net.edit(2, (device) => device.update(NOTE_KEY, { contents: 'reviewed' }));
      net.deliverAll(new Random(30));
      expect(modifiedByOn(net, NOTE_KEY)).toEqual(['rita', 'rita', 'rita']);
      expect(net.devices[1]!.ownUndoKeys().size).toBe(0);
      expectIdentical(net);
    });

    it("Ben's undo of his delete of Alice's note with Rita's reply: the reply is as it was everywhere, the note differs on Ben's device in modifiedBy only", () => {
      const net = withAlicesNote(31);
      const reply = net.edit(2, (device) => device.create({ replyTo: NOTE_KEY }))!;
      const replyKey = encodeSyncKey(reply.records[0]!.key);
      net.deliverAll(new Random(31));
      const before = net.devices[2]!.view.shownOf(replyKey)!.data;

      net.edit(1, (device) => device.delete(NOTE_KEY));
      net.deliverAll(new Random(31));
      const undone = net.edit(1, (device) => device.undo())!;
      expect(undone.records.map((record) => encodeSyncKey(record.key))).toEqual([NOTE_KEY]);
      net.deliverAll(new Random(31));

      expect(modifiedByOn(net, NOTE_KEY)).toEqual(['ben', 'alice', 'ben']);
      for (const device of net.devices) expect(device.view.shownOf(replyKey)!.data).toEqual(before);
      const [alices, bens, ritas] = net.devices.map((device) => device.snapshot());
      expect(differences(alices!, ritas!)).toEqual([]);
      const onBens = differences(bens!, ritas!);
      expect(onBens).toHaveLength(1);
      expect(onBens[0]).toMatch(new RegExp(`^shown ${NOTE_KEY}: `));
      expect(disagreements(net.devices)).toEqual([]);
    });

    it("a redo after Ben's undo writes his change again, and every device says Ben", () => {
      const net = withAlicesNote(32);
      const moderated = net.edit(1, (device) =>
        device.update(NOTE_KEY, { contents: 'moderated' }),
      )!;
      net.deliverAll(new Random(32));
      net.edit(1, (device) => device.undo());
      net.deliverAll(new Random(32));
      const redone = net.edit(1, (device) => device.redo())!;
      expect(redone.records[0]!.data).toMatchObject({
        contents: 'moderated',
        modifiedBy: 'ben',
        modifiedAt: moderated.records[0]!.data!.modifiedAt,
      });
      net.deliverAll(new Random(32));
      expect(modifiedByOn(net, NOTE_KEY)).toEqual(['ben', 'ben', 'ben']);
      expectIdentical(net);

      // A delete, undone and done again, is gone on every device, as Alice's.
      net.edit(1, (device) => device.delete(NOTE_KEY));
      net.edit(1, (device) => device.undo());
      net.edit(1, (device) => device.redo());
      net.deliverAll(new Random(32));
      for (const device of net.devices) {
        expect(device.annotationAt(NOTE_KEY)).toBeNull();
        expect(device.snapshot().deleted[NOTE_KEY]).toMatchObject({ userId: 'alice' });
      }
      expectIdentical(net);
    });
  });

  it("without a name prefix, a reviewer's record later than the author's delete is dropped on every device, in either order", () => {
    const net = new SyncNetwork({
      devices: 4,
      authors: [ben, mallory, rita, ron].map((context) => ({
        ...context,
        author: { identity: context.author.identity, scope: context.author.scope },
      })),
    });
    const made = net.edit(0, (device) => device.create({ subtype: 'square' }))!;
    const key = encodeSyncKey(made.records[0]!.key);
    net.deliverAll(new Random(13));
    net.edit(0, (device) => device.delete(key));
    net.edit(1, (device) => device.update(key, { contents: 'mallory was here' }));
    net.deliverTo(2, firstFrom(0));
    net.deliverTo(3, firstFrom(1));
    net.deliverAll(new Random(13));
    for (const device of [net.devices[0]!, net.devices[2]!, net.devices[3]!]) {
      expect(device.annotationAt(key)).toBeNull();
      expect(droppedOn(device)).toContain('permission-denied');
    }
    expect(net.devices[2]!.snapshot()).toEqual(net.devices[3]!.snapshot());
  });
});
