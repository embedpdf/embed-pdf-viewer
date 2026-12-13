import { iconRect } from '@embedpdf/engine-core/conformance';
import { encodeSyncKey } from '@embedpdf/engine-core/runtime';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, test } from 'vitest';

import { SyncNetwork, shownAt, syncFile, type SyncFile } from './helpers/syncNetwork';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';

let engine: LocalEngine;
let file: SyncFile;
let net: SyncNetwork;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  file = await syncFile(engine, 90);
});
afterAll(async () => {
  await engine.destroy();
});

const alice = 0;
const bob = 1;
const square = {
  subtype: 'square' as const,
  rect: { x: 50, y: 50, width: 80, height: 40 },
  contents: 'Before',
};
const move = { rect: { ...square.rect, x: 200 } };

/** Deliver one edit in order. A checked receiver verifies the sender, including on undo. */
async function send<T>(
  index: number,
  write: (doc: LocalDocumentHandle, page: ReturnType<LocalDocumentHandle['page']>) => Promise<T>,
) {
  const { result, changes } = await net.edit(index, write);
  expect(changes).toHaveLength(1);
  expect(net.pending).toHaveLength(1);
  const applied = await net.deliver(net.pending[0]!);
  expect(applied.applied).toEqual(changes[0]!.records);
  expect(net.pending).toEqual([]);
  return result;
}

const undo = (index: number, undoOf: string) => send(index, (doc) => doc.apply({ undoOf }));

async function expectSkipped(undoOf: string) {
  const { result, changes } = await net.edit(alice, (doc) => doc.apply({ undoOf }));
  expect(result.items[0]?.type).toBe('skipped');
  expect(changes).toEqual([]);
}

async function createSquare() {
  const created = await send(alice, (_, page) => page.annotations.create(square));
  const ref = created.annotation.ref;
  const key = (await net.devices[alice]!.sync.keyOf(ref))!;
  const peer = (await net.devices[bob]!.sync.refOf(key))!;
  const shown = () =>
    Promise.all(net.devices.map((doc) => shownAt(doc, file.page, encodeSyncKey(key))));
  return { created, ref, peer, key, shown };
}

describe.each(['checked', 'trusted'] as const)('undo with %s delivery', (mode) => {
  beforeEach(async () => {
    net = await SyncNetwork.open(engine, file.bytes, file.page, 2, mode);
  });
  afterEach(async () => {
    await net.close();
  });

  test('undoing a move leaves the creator free to undo the creation', async () => {
    const { created, peer, shown } = await createSquare();
    const moved = await send(bob, (_, page) => page.annotations.update(peer, move));
    await undo(bob, moved.meta.opId);

    // Bob restores the exact original. Only a checked receiver credits Bob for the undo.
    const [received, local] = await shown();
    expect(local).toMatchObject({
      modifiedBy: 'user-0',
      modifiedAt: created.annotation.modifiedAt,
    });
    expect(received).toMatchObject({
      modifiedBy: mode === 'checked' ? 'user-1' : 'user-0',
      modifiedAt: created.annotation.modifiedAt,
    });

    const removed = await undo(alice, created.meta.opId);
    expect(removed.items[0]?.type).toBe('annotations.delete');
    expect(await shown()).toEqual([null, null]);
  });

  test.each([move, { contents: 'Keep' }])('undo of create keeps a peer edit %j', async (patch) => {
    const { created, peer, shown } = await createSquare();
    await send(bob, (_, page) => page.annotations.update(peer, patch));
    await expectSkipped(created.meta.opId);
    for (const row of await shown()) expect(row).toMatchObject(patch);
  });

  test('a change to the modification date alone still prevents removal', async () => {
    const { created, shown } = await createSquare();
    const snapshot = await net.devices[bob]!.sync.snapshot();
    const [record] = snapshot.records;
    const modifiedAt = '2018-01-01T10:00:00Z';
    const dated = {
      ...record!,
      rev: { n: record!.rev.n + 1, session: 'remote' },
      data: { ...record!.data!, modifiedAt },
    };
    const received = await net.devices[alice]!.sync.apply(
      { ...snapshot, records: [dated] },
      mode === 'checked' ? { author: { identity: { userId: 'user-0' }, scope: ['*'] } } : {},
    );
    expect(received.applied).toEqual([dated]);
    await expectSkipped(created.meta.opId);
    expect((await shown())[0]).toMatchObject({ modifiedAt });
  });

  test('undo of create keeps a reply even after its author undoes a move', async () => {
    const { created, peer, shown } = await createSquare();
    await send(bob, (_, page) =>
      page.annotations.create({
        subtype: 'text',
        rect: iconRect(100, 100),
        contents: 'Reply',
        reply: { to: peer },
      }),
    );
    const moved = await send(bob, (_, page) => page.annotations.update(peer, move));
    await undo(bob, moved.meta.opId);
    await expectSkipped(created.meta.opId);
    for (const row of await shown()) expect(row).toMatchObject({ contents: square.contents });
    for (const doc of net.devices) {
      const { annotations } = await doc.page(file.page).annotations.list();
      expect(annotations).toContainEqual(expect.objectContaining({ contents: 'Reply' }));
    }
  });

  test('a restored annotation can be deleted again after a peer undoes a move', async () => {
    const { ref, key, shown } = await createSquare();
    const deleted = await send(alice, (_, page) => page.annotations.delete(ref));
    const restored = await undo(alice, deleted.meta.opId);
    const peer = (await net.devices[bob]!.sync.refOf(key))!;
    const moved = await send(bob, (_, page) => page.annotations.update(peer, move));
    await undo(bob, moved.meta.opId);
    const redone = await undo(alice, restored.meta.opId);
    expect(redone.items[0]?.type).toBe('annotations.delete');
    expect(await shown()).toEqual([null, null]);
  });

  test('an earlier update undoes from the saved appearance after a peer undoes a move', async () => {
    const { ref, peer, shown } = await createSquare();
    const edited = await send(alice, (_, page) =>
      page.annotations.update(ref, { contents: 'After' }),
    );
    const moved = await send(bob, (_, page) => page.annotations.update(peer, move));
    await undo(bob, moved.meta.opId);
    const reverted = await undo(alice, edited.meta.opId);
    expect(reverted.items[0]).toMatchObject({
      type: 'annotations.update',
      appearance: { action: 'restored' },
    });
    for (const row of await shown()) expect(row).toMatchObject({ contents: 'Before' });
  });

  test('the creator can undo their own move and creation in succession', async () => {
    const { created, ref, shown } = await createSquare();
    const moved = await send(alice, (_, page) => page.annotations.update(ref, move));
    await undo(alice, moved.meta.opId);
    await undo(alice, created.meta.opId);
    expect(await shown()).toEqual([null, null]);
  });
});
