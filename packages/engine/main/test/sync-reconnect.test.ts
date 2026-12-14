import { mkdtemp, readFile, rm } from 'node:fs/promises';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  parseSyncAnswer,
  parseSyncChange,
  permissionFlagsOf,
  stringifySyncAnswer,
  stringifySyncChange,
  type PageRef,
  type SyncSnapshot,
  type SyncSubmission,
} from '@embedpdf/engine-core/runtime';
import { reconcileSyncChange } from '@embedpdf/engine-core/validation';
import { expect, test } from 'vitest';

import { createLocalEngine } from '../src/index';
import { fileSyncStorage } from './helpers/fileSyncStorage';
import { serverSync } from './helpers/syncHandles';
import { annotationsByKey, sortedSnapshot } from './helpers/syncNetwork';

const bytes = new Uint8Array(
  await readFile(new URL('./fixtures/hello_world.pdf', import.meta.url)),
);

/** A room with one annotation. Each accepted change replaces its only confirmed row. */
function room(page: PageRef, initial: SyncSnapshot) {
  let current = initial;
  const answers = new Map<string, { writer: string; body: string; response: string }>();
  return {
    snapshot: () => current,
    async submit(writer: string, { submissionId, change }: SyncSubmission, allowed = true) {
      const body = stringifySyncChange(change);
      const previous = answers.get(submissionId);
      if (previous) {
        expect(writer).toBe(previous.writer);
        expect(body).toBe(previous.body);
        return parseSyncAnswer(previous.response);
      }
      const { answer, stored } = await reconcileSyncChange({
        pages: [page],
        originals: [],
        permissionFlags: permissionFlagsOf(-1),
        protection: null,
        author: { identity: { userId: writer }, scope: allowed ? ['*'] : [] },
        current,
        submission: { submissionId, change: await parseSyncChange(body) },
      });
      if (stored.records.length) current = stored;
      const response = stringifySyncAnswer(answer);
      answers.set(submissionId, { writer, body, response });
      return parseSyncAnswer(response);
    },
  };
}

async function devices() {
  const directory = await mkdtemp(join(tmpdir(), 'embedpdf-reconnect-'));
  const engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  const open = (userId = 'ann') =>
    engine.open(
      { kind: 'bytes', id: userId, bytes: bytes.slice() },
      {
        sync: 'server',
        scope: ['*'],
        identity: { userId },
        syncStorage: fileSyncStorage(directory),
      },
    );
  return {
    open,
    async close() {
      await engine.destroy();
      await rm(directory, { force: true, recursive: true });
    },
  };
}

test('replay of a lost acceptance after two restarts preserves a newer broadcast', async () => {
  const { open, close } = await devices();
  try {
    const ann = await open();
    const page = (await ann.pages.list()).pages[0]!.ref;
    const server = room(page, await ann.sync.snapshot());
    await ann.page(page).annotations.create({
      subtype: 'square',
      rect: { x: 20, y: 30, width: 60, height: 40 },
      contents: 'first',
    });
    const [first] = await serverSync(ann).pending();
    const lost = await server.submit('ann', first!);
    await ann.close();

    const bob = await open('bob');
    await bob.sync.apply(server.snapshot());
    const notes = bob.page(page).annotations;
    const [note] = (await notes.list()).annotations;
    await notes.update(note!.ref, { contents: 'second' });
    const [edit] = await serverSync(bob).pending();
    const accepted = await server.submit('bob', edit!);
    expect(await serverSync(bob).answer(accepted)).toBe('settled');
    expect(server.snapshot().records[0]!.rev.n).toBe(2);

    const offline = await open();
    const visible = async () => (await offline.page(page).annotations.list()).annotations;
    expect(await visible()).toMatchObject([{ contents: 'first' }]);
    await offline.sync.apply(server.snapshot());
    expect(await visible()).toMatchObject([{ contents: 'first' }]);
    await offline.close();

    const online = await open();
    const sync = serverSync(online);
    const [retry] = await sync.pending();
    expect(retry!.submissionId).toBe(first!.submissionId);
    const repeated = await server.submit('ann', retry!);
    expect(repeated).toEqual(lost);
    expect(await sync.answer(repeated)).toBe('settled');
    expect(await sync.answer(lost)).toBe('ignored');
    await online.close();

    const again = await open();
    expect(await serverSync(again).pending()).toEqual([]);
    expect(sortedSnapshot(await again.sync.snapshot())).toEqual(sortedSnapshot(server.snapshot()));
    expect(await annotationsByKey(again, page)).toEqual(await annotationsByKey(bob, page));
    expect((await again.page(page).annotations.list()).annotations).toMatchObject([
      { contents: 'second' },
    ]);
  } finally {
    await close();
  }
});

test('a lost refusal stays refused after access returns and the original attachment survives offline', async () => {
  const { open, close } = await devices();
  try {
    const ann = await open();
    const page = (await ann.pages.list()).pages[0]!.ref;
    const server = room(page, await ann.sync.snapshot());
    const notes = ann.page(page).annotations;
    const { annotation } = await notes.create(
      { subtype: 'file-attachment', rect: iconRect(150, 150), file: { name: 'one.bin' } },
      { resources: { file: new Uint8Array([5, 4, 3]) } },
    );
    const sync = serverSync(ann);
    const [create] = await sync.pending();
    await sync.answer(await server.submit('ann', create!));
    await notes.update(
      annotation.ref,
      { file: { name: 'two.bin' } },
      { resources: { file: new Uint8Array([1, 2, 3]) } },
    );
    const [replacement] = await sync.pending();
    const lost = await server.submit('ann', replacement!, false);
    expect(lost.resources).toEqual(create!.change.resources);
    await ann.close();

    const online = await open();
    const sender = serverSync(online);
    const [retry] = await sender.pending();
    expect(retry!.submissionId).toBe(replacement!.submissionId);
    const response = await server.submit('ann', retry!);
    expect(response).toEqual(lost);
    expect(await sender.answer(response)).toBe('settled');
    await online.close();

    const offline = await open();
    expect(await serverSync(offline).pending()).toEqual([]);
    expect(sortedSnapshot(await offline.sync.snapshot())).toEqual(
      sortedSnapshot(server.snapshot()),
    );
    expect((await offline.page(page).annotations.list()).annotations).toMatchObject([
      { file: { name: 'one.bin' } },
    ]);
  } finally {
    await close();
  }
});
