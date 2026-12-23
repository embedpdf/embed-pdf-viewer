import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  encodeSyncKey,
  type DocumentEvent,
  type OpenOptions,
  type SyncAuthor,
  type SyncChange,
  type SyncRecord,
} from '@embedpdf/engine-core/runtime';
import { afterAll, afterEach, beforeAll, expect, test } from 'vitest';

import { clientSync } from './helpers/syncHandles';
import {
  Random,
  annotationsByKey,
  shownAt,
  sortedSnapshot,
  syncFile,
  tinyPng,
} from './helpers/syncNetwork';
import { createLocalEngine, type LocalDocumentHandle, type LocalEngine } from '../src/index';

let engine: LocalEngine;
let file: Awaited<ReturnType<typeof syncFile>>;
const copies: LocalDocumentHandle[] = [];

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  file = await syncFile(engine, 90);
});
afterEach(async () => {
  for (const doc of copies.splice(0)) await doc.close();
});
afterAll(async () => {
  await engine.destroy();
});

async function open(options: OpenOptions = {}) {
  const doc = await engine.open(
    { kind: 'bytes', bytes: file.bytes.slice() },
    { sync: 'client' as const, scope: ['*'], ...options },
  );
  copies.push(doc);
  return doc;
}

const reviewer = (userId: string): SyncAuthor => ({
  identity: { userId, displayName: userId.toUpperCase() },
  scope: ['annotations:create:self', 'annotations:update:self', 'annotations:delete:self'],
  namePrefix: userId + ':',
});
const receiveScope = [
  'doc.open',
  'doc.annotate.read',
  'doc.annotate.modify',
  'doc.annotate.import',
] as const;
const alice = reviewer('alice');
const bob = reviewer('bob');
const admin: SyncAuthor = { ...reviewer('admin'), scope: ['*'] };
const note = { subtype: 'text' as const, rect: iconRect(100, 100), contents: 'original' };

/** A real annotation record, submitted with someone else's attribution. */
async function submission() {
  const source = await open({ identity: { userId: 'impostor', displayName: 'Forged' } });
  await source.page(file.page).annotations.create(note);
  const snapshot = await source.sync.snapshot();
  const record: SyncRecord = {
    ...snapshot.records[0]!,
    key: { kind: 'named', page: file.page, name: 'alice:note' },
  };
  return { ...snapshot, records: [record] as const };
}

function edit(record: SyncRecord, n: number, contents: string | null): SyncRecord {
  return {
    ...record,
    rev: { n, session: 'remote' },
    data: contents === null ? null : { ...record.data!, contents },
  };
}

test.each(['trusted', 'checked'] as const)(
  '%s apply refuses an unknown change version and still accepts a snapshot',
  async (mode) => {
    const doc = await open();
    const snapshot = await submission();
    const options = mode === 'checked' ? { author: alice } : {};
    const future = { ...snapshot, format: 'embedpdf/sync', version: 2, opId: 'future' };
    const sync = clientSync(doc);
    await expect(sync.apply(future, options)).rejects.toMatchObject({
      code: 'InvalidArg',
      details: { reason: 'unsupported-version', expected: 1, received: 2 },
    });
    expect((await sync.snapshot()).records).toHaveLength(0);
    expect(await sync.refOf(snapshot.records[0].key)).toBeNull();
    expect((await sync.apply(snapshot, options)).applied).toEqual(snapshot.records);
  },
);

test('the checked identity reaches the PDF, remote event and snapshot, leaving the input unchanged', async () => {
  const doc = await open();
  const change = await submission();
  const events: DocumentEvent[] = [];
  doc.events.subscribe((event) => events.push(event));
  const result = await clientSync(doc).apply(change, {
    author: alice,
    origin: { sessionId: 'relay' },
  });
  expect(result.applied).toEqual(change.records);
  expect(change.records[0].data?.userId).toBe('impostor');
  const owner = { author: 'ALICE', userId: 'alice', createdBy: 'alice', modifiedBy: 'alice' };
  expect(await shownAt(doc, file.page, encodeSyncKey(change.records[0].key))).toMatchObject(owner);
  expect((await doc.sync.snapshot()).records[0]?.data).toMatchObject(owner);
  expect(events.find((e) => e.type === 'annotations.created')).toMatchObject({
    origin: { kind: 'remote', sessionId: 'relay' },
    annotation: owner,
  });
});

test('a reviewer cannot edit, delete or resurrect another author’s annotation', async () => {
  const doc = await open();
  const change = await submission();
  const [record] = change.records;
  await clientSync(doc).apply(change, { author: alice });
  const apply = (author: SyncAuthor, ...records: SyncRecord[]) =>
    clientSync(doc).apply({ ...change, records }, { author });
  const denied = await apply(bob, edit(record, 2, 'forged'), edit(record, 3, null));
  expect(denied.dropped.map((item) => item.reason)).toEqual([
    'permission-denied',
    'permission-denied',
  ]);
  expect((await doc.sync.snapshot()).records[0]?.data?.contents).toBe('original');
  const deleted = {
    ...edit(record, 2, null),
    owner: { userId: 'bob', author: null, createdBy: 'bob', groupId: null },
  };
  expect((await apply(admin, deleted)).applied).toEqual([deleted]);
  expect((await doc.sync.snapshot()).records[0]?.owner?.userId).toBe('alice');
  expect((await apply(bob, edit(record, 3, 'mine'))).dropped[0]?.reason).toBe('permission-denied');
  expect(await doc.sync.refOf(record.key)).toBeNull();
  await apply(admin, edit(record, 3, 'restored'));
  expect(await shownAt(doc, file.page, encodeSyncKey(record.key))).toMatchObject({
    contents: 'restored',
    userId: 'alice',
    modifiedBy: 'admin',
  });
});

test('only generated names get the prefix and every new sync key keeps it through a rename', async () => {
  const options = { annotationNamePrefix: 'alice:' };
  const opening = open(options);
  options.annotationNamePrefix = 'changed:';
  const doc = await opening;
  const page = doc.page(file.page);
  for (const nm of [undefined, 'picked', null]) {
    const { annotation } = await page.annotations.create({
      ...note,
      ...(nm === undefined ? {} : { nm }),
    });
    const key = await doc.sync.keyOf(annotation.ref);
    expect(key).toMatchObject({ kind: 'named', name: expect.stringMatching(/^alice:.+/) });
    if (nm === undefined) expect(key).toMatchObject({ name: annotation.nm });
    else expect(annotation.nm).toBe(nm);
    await page.annotations.update(annotation.ref, { nm: 'renamed-' + String(nm) });
    expect(await doc.sync.keyOf(annotation.ref)).toEqual(key);
  }
  const peer = await open();
  expect(
    (await clientSync(peer).apply(await doc.sync.snapshot(), { author: alice })).applied,
  ).toHaveLength(3);
});

test('creating a popup needs update rights on the note only when its open flag changes', async () => {
  const doc = await open({
    identity: bob.identity,
    scope: [...receiveScope, 'doc.download', ...bob.scope],
  });
  const change = await submission();
  await clientSync(doc).apply(change, { author: alice });
  const parent = (await doc.sync.refOf(change.records[0].key))!;
  const annotations = doc.page(file.page).annotations;
  const popup = {
    subtype: 'popup' as const,
    rect: { x: 200, y: 200, width: 120, height: 60 },
    parent,
  };
  const before = await doc.sync.snapshot();
  await expect(annotations.create({ ...popup, open: true })).rejects.toMatchObject({
    code: 'Forbidden',
  });
  expect(await doc.sync.snapshot()).toEqual(before);
  const { annotation } = await annotations.create({ ...popup, open: false });
  expect(annotation).toMatchObject({ parent, open: false });
  expect((await doc.sync.snapshot()).records).toContainEqual(before.records[0]);
});

test('a reviewer receives another user’s note and can reply and edit only their own work', async () => {
  const writer = await open({ identity: alice.identity, annotationNamePrefix: alice.namePrefix });
  const reader = await open({
    identity: bob.identity,
    annotationNamePrefix: bob.namePrefix,
    scope: [...receiveScope, 'doc.download', ...bob.scope],
  });
  await writer.page(file.page).annotations.create(note);
  const change = await writer.sync.snapshot();
  expect((await clientSync(reader).apply(change, { author: alice })).applied).toEqual(
    change.records,
  );
  const parent = await reader.sync.refOf(change.records[0]!.key);
  expect(parent).not.toBeNull();
  const annotations = reader.page(file.page).annotations;
  await expect(annotations.update(parent!, { contents: 'overwrite' })).rejects.toMatchObject({
    code: 'Forbidden',
  });
  await expect(annotations.delete(parent!)).rejects.toMatchObject({ code: 'Forbidden' });

  const replies: SyncChange[] = [];
  clientSync(reader).onChange((reply) => {
    replies.push(reply);
  });
  const { annotation } = await annotations.create({
    ...note,
    contents: 'reply',
    reply: { to: parent! },
  });
  await annotations.update(annotation.ref, { contents: 'edited' });
  await Promise.resolve();
  expect(replies).toHaveLength(2);
  for (const reply of replies) {
    expect((await clientSync(writer).apply(reply, { author: bob })).applied).toEqual(reply.records);
  }
  expect(await annotationsByKey(reader, file.page)).toEqual(
    await annotationsByKey(writer, file.page),
  );
  expect(sortedSnapshot(await reader.sync.snapshot())).toEqual(
    sortedSnapshot(await writer.sync.snapshot()),
  );
  await annotations.delete(annotation.ref);
  await Promise.resolve();
  expect(replies).toHaveLength(3);
  const deletion = replies[2]!;
  expect((await clientSync(writer).apply(deletion, { author: bob })).applied).toEqual(
    deletion.records,
  );
  expect(await reader.sync.refOf(change.records[0]!.key)).toEqual(parent);
  expect(await annotationsByKey(reader, file.page)).toEqual(
    await annotationsByKey(writer, file.page),
  );
});

test('a watch-only handle can receive changes with all three local actions restricted', async () => {
  const doc = await open({
    identity: bob.identity,
    scope: [
      ...receiveScope,
      'annotations:create:group=unused',
      'annotations:update:group=unused',
      'annotations:delete:group=unused',
    ],
  });
  const change = await submission();
  expect((await clientSync(doc).apply(change, { author: alice })).applied).toEqual(change.records);
  const ref = await doc.sync.refOf(change.records[0].key);
  expect(ref).not.toBeNull();
  const annotations = doc.page(file.page).annotations;
  await expect(annotations.create(note)).rejects.toMatchObject({ code: 'Forbidden' });
  await expect(annotations.create({ ...note, groupId: 'unused' })).rejects.toMatchObject({
    code: 'Forbidden',
  });
  await expect(annotations.update(ref!, { contents: 'overwrite' })).rejects.toMatchObject({
    code: 'Forbidden',
  });
  await expect(annotations.delete(ref!)).rejects.toMatchObject({ code: 'Forbidden' });
});

test.each(['restore', 'stamp'] as const)(
  'peers agree on the owner of a %s import',
  async (attribution) => {
    const source = await open({ identity: alice.identity });
    const { annotation } = await source.page(file.page).annotations.create(note);
    const bundle = await source.annotations.export({ refs: [annotation.ref] });
    const importer = await open({ identity: bob.identity, annotationNamePrefix: bob.namePrefix });
    const peer = await open();
    await importer.annotations.import(bundle, { attribution });
    const snapshot = await importer.sync.snapshot();
    expect(snapshot.records).toHaveLength(1);
    const result = await clientSync(peer).apply(
      snapshot,
      attribution === 'stamp' ? { author: bob } : {},
    );
    expect(result.applied).toEqual(snapshot.records);
    const owner = attribution === 'restore' ? 'alice' : 'bob';
    for (const doc of [importer, peer]) {
      expect(await shownAt(doc, file.page, encodeSyncKey(snapshot.records[0]!.key))).toMatchObject({
        userId: owner,
        createdBy: owner,
        modifiedBy: owner,
        importedBy: attribution === 'restore' ? 'bob' : null,
      });
    }
    expect(await peer.sync.snapshot()).toEqual(snapshot);
  },
);

test('a create without the writer’s agreed prefix waits for an owner', async () => {
  const writer = await open({ identity: alice.identity });
  await writer.page(file.page).annotations.create(note);
  const change = await writer.sync.snapshot();
  const peer = await open();
  const result = await clientSync(peer).apply(change, { author: alice });
  expect(result.waiting).toEqual(change.records);
  expect(await peer.sync.refOf(change.records[0]!.key)).toBeNull();
});

test('only an app-authorized receiver can import, even with a privileged author', async () => {
  const change = await submission();
  for (const grant of ['doc.annotate.modify', 'doc.annotate.import']) {
    const doc = await open({ scope: ['doc.open', 'doc.annotate.read', grant] });
    for (const options of [{}, { author: admin }]) {
      await expect(clientSync(doc).apply(change, options)).rejects.toMatchObject({
        code: 'Forbidden',
      });
    }
    expect(await doc.sync.refOf(change.records[0].key)).toBeNull();
  }
});

test('bad author options fail the call without falling back to a trusted restore', async () => {
  const doc = await open();
  const change = await submission();
  for (const author of [
    { ...alice, identity: {} },
    { ...alice, scope: ['doc.invalid'] },
    { ...alice, namePrefix: '' },
    { ...alice, scope: undefined },
    null,
    undefined,
  ]) {
    await expect(
      clientSync(doc).apply(change, { author: author as SyncAuthor }),
    ).rejects.toMatchObject({
      code: 'InvalidArg',
    });
  }
  expect((await doc.sync.snapshot()).records).toEqual([]);
  await clientSync(doc).apply(change);
  expect((await doc.sync.snapshot()).records[0]?.data?.userId).toBe('impostor');
});

test('a later edit arriving before the create uses the captured identity and scope when released', async () => {
  const change = await submission();
  const [record] = change.records;
  const doc = await open();
  const edited = edit(record, 2, 'moderated');
  const forged = edit(record, 3, 'forged');
  const authority = {
    ...admin,
    identity: { userId: 'moderator' },
    scope: ['annotations:update:all'],
  };
  const pending = clientSync(doc).apply({ ...change, records: [edited] }, { author: authority });
  authority.identity.userId = 'changed';
  authority.scope.length = 0;
  expect((await pending).waiting).toEqual([edited]);
  expect(
    (await clientSync(doc).apply({ ...change, records: [forged] }, { author: bob })).waiting,
  ).toEqual([forged]);
  expect((await doc.sync.snapshot()).records).toEqual([]);
  const result = await clientSync(doc).apply(change, { author: alice });
  expect(result.applied).toEqual([edited]);
  expect(result.dropped).toEqual([
    { record: forged, reason: 'permission-denied', authorId: 'bob' },
  ]);
  expect(await shownAt(doc, file.page, encodeSyncKey(record.key))).toMatchObject({
    contents: 'moderated',
    userId: 'alice',
    modifiedBy: 'moderator',
  });
});

test("a moderator's delete waits beside someone else's change with the same revision", async () => {
  const change = await submission();
  const [record] = change.records;
  const doc = await open();
  const send = (author: SyncAuthor, row: SyncRecord) =>
    clientSync(doc).apply({ ...change, records: [row] }, { author });
  const copied = edit(record, 2, 'forged');
  const removal = edit(record, 2, null);
  expect((await send(bob, copied)).waiting).toEqual([copied]);
  expect((await send(admin, removal)).waiting).toEqual([removal]);
  // Sent again while it waits, it is still one change.
  expect((await send(admin, structuredClone(removal))).superseded).toEqual([removal]);
  const result = await clientSync(doc).apply(change, { author: alice });
  expect(result.dropped.map((drop) => drop.record)).toEqual([copied]);
  expect(await doc.sync.refOf(record.key)).toBeNull();
  expect((await doc.sync.snapshot()).records).toMatchObject([{ key: record.key, data: null }]);
});

test('reviewers cannot claim a different group or delete an unseen key without delete rights', async () => {
  const doc = await open();
  const change = await submission();
  const [record] = change.records;
  const otherGroup = { ...record, data: { ...record.data!, groupId: 'legal' } };
  const result = await clientSync(doc).apply(
    { ...change, records: [otherGroup, edit(record, 2, null)] },
    { author: { ...alice, scope: ['annotations:create:self'] } },
  );
  expect(result.dropped.map((item) => item.reason)).toEqual([
    'permission-denied',
    'permission-denied',
  ]);
  expect((await doc.sync.snapshot()).records).toEqual([]);
  expect((await clientSync(doc).apply(change, { author: alice })).applied).toHaveLength(1);
});

test('a key prefix does not enable tracking or rename an annotation from the original file', async () => {
  const doc = await open({ sync: undefined, annotationNamePrefix: 'reviewer:' });
  const page = doc.page(file.page);
  expect((await page.annotations.list()).annotations.some((a) => a.nm === 'file-note')).toBe(true);
  expect((await page.annotations.create(note)).annotation.nm).toMatch(/^reviewer:.+/);
  await expect(doc.sync.snapshot()).rejects.toMatchObject({ details: { reason: 'sync-disabled' } });
  await expect(open({ annotationNamePrefix: '' })).rejects.toMatchObject({ code: 'InvalidArg' });
});

test('a checked stamp can wait for its parent with the accepted identity and bytes intact', async () => {
  const source = await open({ annotationNamePrefix: 'alice:' });
  const page = source.page(file.page);
  const { annotation: parent } = await page.annotations.create(note);
  await page.annotations.create(
    {
      subtype: 'stamp',
      name: 'Approved',
      rect: { x: 120, y: 200, width: 140, height: 80 },
      reply: { to: parent.ref },
    },
    { resources: { appearance: tinyPng() } },
  );
  const { base, records, resources } = await source.sync.snapshot();
  const stamp = records.find((r) => r.data?.subtype === 'stamp')!;
  const doc = await open();
  const held = await clientSync(doc).apply(
    { base, records: [stamp], resources },
    { author: alice },
  );
  expect(held.waiting).toEqual([stamp]);
  const waiting = await doc.sync.snapshot();
  expect(waiting.resources).toEqual(resources);
  expect(waiting.records[0]?.data?.userId).toBe('alice');
  await clientSync(doc).apply(
    { base, records: records.filter((r) => r !== stamp), resources: {} },
    { author: alice },
  );
  expect(await shownAt(doc, file.page, encodeSyncKey(stamp.key))).toMatchObject({
    userId: 'alice',
  });
  expect((await doc.sync.snapshot()).resources).toEqual(resources);
});

test('reordered and repeated edits from owners, reviewers and moderators converge on a rotated page', async () => {
  const {
    base,
    records: [original],
  } = await submission();
  const ordered = await open();
  const messages: { author: SyncAuthor; record: SyncRecord }[] = [];
  for (const [index, owner] of [alice, bob].entries()) {
    const record = {
      ...original,
      key: {
        ...original.key,
        kind: 'named' as const,
        page: file.page,
        name: owner.namePrefix + 'key',
      },
      data: { ...original.data!, nm: 'name-' + index },
    };
    const other = index ? alice : bob;
    messages.push(
      { author: owner, record },
      { author: owner, record: edit(record, 2, 'second') },
      { author: admin, record: edit(record, 3, null) },
      { author: admin, record: edit(record, 4, 'restored') },
      { author: other, record: edit(record, 5, 'forged') },
      { author: other, record: edit(record, 6, null) },
    );
  }
  const receive = (doc: LocalDocumentHandle, { author, record }: (typeof messages)[number]) =>
    clientSync(doc).apply({ base, records: [record], resources: {} }, { author });
  for (const message of messages) await receive(ordered, message);
  const expected = sortedSnapshot(await ordered.sync.snapshot());
  expect(
    expected.records.map((r) => [r.data?.userId, r.data?.modifiedBy, r.data?.contents]),
  ).toEqual([
    ['alice', 'admin', 'restored'],
    ['bob', 'admin', 'restored'],
  ]);
  const visible = await annotationsByKey(ordered, file.page);
  const one = process.env.SYNC_REAL_SEED;
  const seeds = one
    ? [Number(one)]
    : [
        1,
        2,
        3,
        4,
        5,
        6,
        7,
        8,
        ...Array.from({ length: Number(process.env.SYNC_REAL_RUNS ?? 0) }, () =>
          Math.floor(Math.random() * 2 ** 31),
        ),
      ];
  for (const seed of seeds) {
    const random = new Random(seed);
    const doc = await open();
    const pending = [...messages, random.pick(messages), random.pick(messages)];
    while (pending.length) await receive(doc, pending.splice(random.int(pending.length), 1)[0]!);
    expect(sortedSnapshot(await doc.sync.snapshot()), 'seed ' + seed).toEqual(expected);
    expect(await annotationsByKey(doc, file.page), 'seed ' + seed).toEqual(visible);
    await doc.close();
    copies.pop();
  }
});

test.each(['client', 'server'] as const)(
  'a certified document blocks %s imports even for an administrator',
  async (sync) => {
    const doc = await open({ sync });
    await doc.forms.create({
      kind: 'signature',
      name: 'approval',
      widgets: [{ page: file.page, rect: { x: 50, y: 500, width: 200, height: 70 } }],
    });
    const prepared = await doc.signatures.prepare({
      field: { kind: 'fqn', name: 'approval' },
      certify: { permission: 2 },
    });
    await doc.signatures.complete({
      signingId: prepared.signingId,
      expectedVersion: prepared.expectedVersion,
      cms: new Uint8Array([0x30, 3, 2, 1, 1]),
    });
    const change = await submission();
    const before = await doc.sync.snapshot();
    const input = { ...change, base: before.base };
    const applying =
      doc.sync.order === 'server'
        ? doc.sync.apply(input)
        : clientSync(doc).apply(input, { author: admin });
    await expect(applying).rejects.toMatchObject({ code: 'ProtectedDocument' });
    if (doc.sync.order === 'server') {
      await expect(
        doc.sync.answer({
          format: 'embedpdf/sync-answer',
          version: 1,
          submissionId: 'late',
          base: before.base,
          records: [],
          none: [],
          resources: {},
        }),
      ).rejects.toMatchObject({ code: 'ProtectedDocument' });
      expect(await doc.sync.pending()).toEqual([]);
    }
    expect(await doc.sync.snapshot()).toEqual(before);
  },
);

test('a checked import verifies resource ids before a stamp can enter the document', async () => {
  const doc = await open();
  const source = await open({ annotationNamePrefix: 'alice:' });
  await source
    .page(file.page)
    .annotations.create(
      { subtype: 'stamp', name: 'Approved', rect: { x: 120, y: 200, width: 140, height: 80 } },
      { resources: { appearance: tinyPng() } },
    );
  const input = await source.sync.snapshot();
  const id = input.records[0]!.resources.appearance!;
  const wrong = { ...input, resources: { [id]: new Uint8Array([1, 2, 3]) } };
  await expect(clientSync(doc).apply(wrong, { author: alice })).rejects.toMatchObject({
    code: 'InvalidArg',
    details: { id },
  });
  expect((await doc.sync.snapshot()).records).toEqual([]);
  expect((await clientSync(doc).apply(input, { author: alice })).applied).toHaveLength(1);
});

test('a live change keeps the writer’s prefixed key and cannot be changed while queued', async () => {
  const source = await open({ identity: alice.identity, annotationNamePrefix: alice.namePrefix });
  const doc = await open();
  const outgoing: SyncChange[] = [];
  clientSync(source).onChange((change) => {
    outgoing.push(change);
  });
  await source.page(file.page).annotations.create(note);
  await Promise.resolve();
  const change = outgoing[0]!;
  const record = change.records[0]!;
  const first = clientSync(doc).apply(change, { author: alice });
  Object.assign(record.data!, { contents: 'changed by caller' });
  expect((await first).applied[0]?.data?.contents).toBe('original');
  const snapshot = await doc.sync.snapshot();
  expect(snapshot.records[0]?.data).toMatchObject({ contents: 'original', userId: 'alice' });
  expect(snapshot.records[0]?.key).toEqual(record.key);
  await expect(
    clientSync(doc).apply({ ...change, opId: '' }, { author: alice }),
  ).rejects.toMatchObject({
    code: 'InvalidArg',
  });
  expect(await doc.sync.snapshot()).toEqual(snapshot);
});

test('one batch can reject a forged edit and commit an authorized create', async () => {
  const change = await submission();
  const doc = await open();
  await clientSync(doc).apply(change, { author: alice });
  const denied = edit(change.records[0], 2, 'forged');
  const allowed: SyncRecord = {
    ...change.records[0],
    key: { kind: 'named', page: file.page, name: 'bob:note' },
    data: { ...change.records[0].data!, nm: 'bob:note', contents: 'mine' },
  };
  const result = await clientSync(doc).apply(
    { ...change, records: [denied, allowed] },
    { author: bob },
  );
  expect(result.applied).toEqual([allowed]);
  expect(result.dropped).toEqual([
    { record: denied, reason: 'permission-denied', authorId: 'bob' },
  ]);
  expect(
    sortedSnapshot(await doc.sync.snapshot()).records.map((r) => [
      r.data?.contents,
      r.data?.userId,
    ]),
  ).toEqual([
    ['original', 'alice'],
    ['mine', 'bob'],
  ]);
});

test.each(['trusted', 'checked'])(
  'a malformed reply cannot block its parent on %s apply',
  async (mode) => {
    const change = await submission();
    const [parent] = change.records;
    const reply: SyncRecord = {
      ...parent,
      key: { kind: 'named', page: file.page, name: 'bob:reply' },
      data: {
        ...parent.data!,
        nm: 'bob:reply',
        reply: { type: 'reply', to: parent.key },
        rect: { x: 10, y: 10, width: -5, height: 20 },
      },
    };
    const doc = await open();
    await expect(
      clientSync(doc).apply(
        { ...change, records: [reply] },
        mode === 'checked' ? { author: bob } : {},
      ),
    ).rejects.toMatchObject({ code: 'InvalidArg' });
    expect((await doc.sync.snapshot()).records).toHaveLength(0);
    const result = await clientSync(doc).apply(change, mode === 'checked' ? { author: alice } : {});
    expect(result.applied).toEqual([parent]);
  },
);

test('a waiting popup links to the real parent when it arrives', async () => {
  const source = await open({ annotationNamePrefix: 'alice:' });
  const page = source.page(file.page);
  const { annotation: parent } = await page.annotations.create(note);
  await page.annotations.create({
    subtype: 'popup',
    rect: { x: 120, y: 200, width: 140, height: 80 },
    parent: parent.ref,
  });
  const { base, records, resources } = await source.sync.snapshot();
  const popup = records.find((r) => r.data?.subtype === 'popup')!;
  const main = records.find((r) => r.data?.subtype === 'text')!;
  const doc = await open();
  const apply = (record: SyncRecord) =>
    clientSync(doc).apply({ base, records: [record], resources }, { author: alice });
  expect((await apply(popup)).waiting).toEqual([popup]);
  expect(await doc.sync.refOf(popup.key)).toBeNull();
  await apply(main);
  const ref = await doc.sync.refOf(popup.key);
  const list = await doc.page(file.page).annotations.list();
  expect(list.annotations.find((a) => a.subtype === 'popup' && a.userId === 'alice')).toMatchObject(
    {
      ref,
      parent: await doc.sync.refOf(main.key),
    },
  );
});
