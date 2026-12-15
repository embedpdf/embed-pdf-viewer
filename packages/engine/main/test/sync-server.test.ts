import { createHash } from 'node:crypto';

import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  decodeSyncKey,
  encodeSyncKey,
  parseSyncAnswer,
  parseSyncChange,
  permissionFlagsOf,
  stringifySyncAnswer,
  stringifySyncChange,
  type OpenOptions,
  type SyncAnswer,
  type SyncRecord,
  type SyncSubmission,
} from '@embedpdf/engine-core/runtime';
import { reconcileSyncChange } from '@embedpdf/engine-core/validation';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import {
  LocalEngine,
  parseSyncSnapshot,
  stringifySyncSnapshot,
  type LocalDocumentHandle,
} from '../src/index';
import { refuse, serverSync } from './helpers/syncHandles';
import {
  annotationsByKey,
  listed,
  sortedSnapshot,
  syncFile,
  type SyncFile,
} from './helpers/syncNetwork';
import { syncWorkerTransport } from './helpers/syncWorkerTransport';
import { InlineTransport } from '../src/transport/InlineTransport';

const rect = { x: 20, y: 30, width: 60, height: 40 };
const circle = { subtype: 'circle' as const, rect, contents: 'early' };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));

async function device(transport: 'inline' | 'worker', onCommit?: () => void) {
  const runtime = await createPdfRuntime({ prefer: 'wasm' });
  if (transport === 'inline')
    return LocalEngine.fromTransport({ transport: new InlineTransport(runtime) });
  return LocalEngine.fromTransport({ transport: await syncWorkerTransport(runtime, onCommit) });
}

/** Broadcasts contain only confirmed rows and the bytes needed by another device. */
function rowsOf({ base, records }: SyncAnswer, resources: SyncAnswer['resources'] = {}) {
  return { base, records, resources };
}

/** One room. The first request for an id decides the rows and all retries repeat that decision. */
class Room {
  private readonly rows = new Map<string, SyncRecord>();
  private readonly answers = new Map<string, SyncAnswer>();
  submit(submission: SyncSubmission, accept = true): SyncAnswer {
    const { submissionId, change } = submission;
    const saved = this.answers.get(submissionId);
    if (saved) return structuredClone(saved);
    const records: SyncRecord[] = [];
    const none = [];
    for (const row of change.records) {
      const key = encodeSyncKey(row.key);
      const previous = this.rows.get(key);
      if (accept) {
        const confirmed = { ...row, rev: { ...row.rev, n: (previous?.rev.n ?? 0) + 1 } };
        this.rows.set(key, confirmed);
        records.push(confirmed);
      } else if (previous) records.push(previous);
      else none.push(row.key);
    }
    const answer = { ...refuse(submission), records, none };
    this.answers.set(submissionId, structuredClone(answer));
    return answer;
  }
}

describe.each(['inline', 'worker'] as const)('server ordering through %s', (transport) => {
  let onCommit: (() => void) | undefined;
  let ann: LocalEngine;
  let bob: LocalEngine;
  let file: SyncFile;
  const opened = new Set<LocalDocumentHandle>();
  beforeAll(async () => {
    ann = await device(transport, () => onCommit?.());
    bob = await device(transport);
    file = await syncFile(ann, 90);
  });
  afterEach(async () => {
    onCommit = undefined;
    for (const doc of opened) await doc.close();
    opened.clear();
  });
  afterAll(async () => {
    await ann.destroy();
    await bob.destroy();
  });

  async function open(on = ann, options: OpenOptions = {}, bytes = file.bytes) {
    const doc = await on.open(
      { kind: 'bytes', bytes: bytes.slice() },
      {
        sync: 'server',
        scope: ['*'],
        identity: { userId: on === ann ? 'ann' : 'bob' },
        ...options,
      },
    );
    opened.add(doc);
    return doc;
  }
  async function pixels(doc: LocalDocumentHandle) {
    const page = (await doc.pages.list()).pages[0]!.ref;
    const raw = await doc.page(page).render.raw({ viewport: { kind: 'scale', scale: 0.5 } });
    return createHash('sha256').update(new Uint8Array(raw.data)).digest('hex');
  }
  async function agree(a: LocalDocumentHandle, b: LocalDocumentHandle) {
    for (const doc of [a, b]) expect(await serverSync(doc).pending()).toEqual([]);
    expect(sortedSnapshot(await a.sync.snapshot())).toEqual(
      sortedSnapshot(await b.sync.snapshot()),
    );
    expect(await annotationsByKey(a, file.page)).toEqual(await annotationsByKey(b, file.page));
    expect(await pixels(a)).toBe(await pixels(b));
    const copy = await open(ann, {}, await a.download());
    expect(await pixels(copy)).toBe(await pixels(a));
  }

  test('a reactive draft, answer and broadcast keep the submitted records', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const draft = new Proxy({ ...circle }, {});
    const creating = a.page(file.page).annotations.create(draft);
    draft.contents = '';
    await creating;
    const [submission] = await sync.pending();
    const answer = new Room().submit(submission!);
    expect(answer.records[0]?.data?.contents).toBe('early');

    const records = new Proxy([...answer.records], {});
    const settling = sync.answer({ ...answer, records, none: new Proxy([], {}) });
    const applying = b.sync.apply({ ...rowsOf(answer), records });
    records.length = 0;
    expect(await settling).toBe('settled');
    expect((await applying).applied).toEqual(answer.records);
    await agree(a, b);
  });

  test('the reference backend restores confirmed attachment bytes and dates on a refused replacement', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const page = a.page(file.page).annotations;
    const context = {
      pages: [file.page],
      originals: [],
      permissionFlags: permissionFlagsOf(-1),
      protection: null,
      author: { identity: { userId: 'ann' }, scope: ['*'] },
    };
    const current = await b.sync.snapshot();
    const { annotation } = await page.create(
      { subtype: 'file-attachment', rect: iconRect(150, 150), file: { name: 'one.bin' } },
      { resources: { file: new Uint8Array([5, 4, 3]) } },
    );
    const [submission] = await sync.pending();
    const initial = await reconcileSyncChange({ ...context, current, submission: submission! });
    expect(initial.answer.resources).toEqual({});
    expect(initial.stored.resources).toEqual(submission!.change.resources);
    const broadcast = stringifySyncSnapshot(initial.stored);
    await b.sync.apply(await parseSyncSnapshot(broadcast));
    expect(await sync.answer(await parseSyncAnswer(stringifySyncAnswer(initial.answer)))).toBe(
      'settled',
    );
    await agree(a, b);

    // A confirmed file can predate the current session. Its dates include their own offsets.
    const [row] = initial.stored.records;
    if (row?.data?.subtype !== 'file-attachment' || !row.data.file)
      throw new Error('expected file');
    const dates = {
      createdAt: '2020-05-04T03:02:01-07:00',
      modifiedAt: '2021-06-05T04:03:02+01:00',
    };
    const confirmed = {
      ...initial.stored,
      records: [
        {
          ...row,
          rev: { n: row.rev.n + 1, session: 'remote' },
          data: { ...row.data, file: { ...row.data.file, ...dates } },
        },
      ],
    };
    await a.sync.apply(confirmed);
    await b.sync.apply(confirmed);

    await page.update(
      annotation.ref,
      { file: { name: 'two.bin' } },
      { resources: { file: new Uint8Array([1, 2, 3]) } },
    );
    const [replacement] = await sync.pending();
    const refused = await reconcileSyncChange({
      ...context,
      author: { ...context.author, scope: [] },
      current: confirmed,
      submission: replacement!,
    });
    expect(refused.stored.records).toEqual([]);
    expect(refused.answer.resources).toEqual(submission!.change.resources);
    expect(await sync.answer(await parseSyncAnswer(stringifySyncAnswer(refused.answer)))).toBe(
      'settled',
    );
    const attachment = async (doc: LocalDocumentHandle) =>
      (await listed(doc, file.page)).find((item) => item.subtype === 'file-attachment');
    expect(await attachment(a)).toMatchObject({ file: dates });
    await agree(a, b);
    expect(await attachment(await open(ann, {}, await a.download()))).toMatchObject({
      file: dates,
    });
  });

  test('a server refusal of a note edit also rolls back its new popup', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const page = a.page(file.page).annotations;
    const noteKey = decodeSyncKey(file.NOTE)!;
    const popupKey = decodeSyncKey(file.NOTE_POPUP)!;
    const note = (await sync.refOf(noteKey))!;
    const owner = { author: 'Author', userId: 'author', createdBy: 'author', groupId: null };
    const context = {
      pages: [file.page],
      permissionFlags: permissionFlagsOf(-1),
      protection: null,
      originals: [
        { key: noteKey, owner },
        { key: popupKey, owner, links: [noteKey] },
      ],
      author: { identity: { userId: 'ann' }, scope: ['*'] },
    };
    await page.delete((await sync.refOf(popupKey))!);
    const [deletion] = await sync.pending();
    const first = await reconcileSyncChange({
      ...context,
      submission: deletion!,
      current: await b.sync.snapshot(),
    });
    await b.sync.apply(first.stored);
    await sync.answer(first.answer);

    await page.create({ subtype: 'popup', rect, open: true, parent: note });
    const [creation] = await sync.pending();
    const result = await reconcileSyncChange({
      ...context,
      author: { ...context.author, scope: ['doc.annotate.modify', 'annotations:update:self'] },
      current: first.stored,
      submission: creation!,
    });
    expect(result.stored.records).toEqual([]);
    expect(result.refused.map(({ reason }) => reason).sort()).toEqual([
      'linked-refusal',
      'permission-denied',
    ]);
    expect(await sync.answer(result.answer)).toBe('settled');
    await agree(a, b);
  });

  test.skipIf(transport !== 'worker')(
    'an abort after worker commit still wakes the sender',
    async () => {
      const doc = await open();
      const sync = serverSync(doc);
      const notified = vi.fn();
      sync.onPending(notified);
      const call = doc.page(file.page).annotations.create(circle);
      onCommit = () => call.abort();
      await expect(call).rejects.toThrow();
      const pending = await sync.pending();
      expect(pending).toHaveLength(1);
      expect(notified).toHaveBeenCalledTimes(1);
      await sync.answer(refuse(pending[0]!));
    },
  );

  test('one throwing sender cannot consume an edit or silence another subscriber', async () => {
    const doc = await open();
    const sync = serverSync(doc);
    const errors: Error[] = [];
    const report = (error: Error) => {
      errors.push(error);
    };
    process.on('uncaughtException', report);
    try {
      sync.onPending(() => {
        throw new Error('one');
      });
      sync.onPending(async () => {
        throw new Error('two');
      });
      const notified = vi.fn();
      sync.onPending(notified);
      await doc.page(file.page).annotations.create(circle);
      await turn();
      expect(notified).toHaveBeenCalledTimes(1);
      expect(errors.map((e) => e.message).sort()).toEqual(['one', 'two']);
      await sync.answer(refuse((await sync.pending())[0]!));
    } finally {
      process.off('uncaughtException', report);
    }
  });

  test('subscription catches an in-flight write after events and a later subscriber sees older work once', async () => {
    const doc = await open();
    const sync = serverSync(doc.with({ view: 'other' }));
    const sequence: string[] = [];
    doc.events.subscribe((e) => {
      if (e.type === 'annotations.created') sequence.push('event');
    });
    const write = doc.page(file.page).annotations.create(circle);
    const stop = sync.onPending(() => {
      sequence.push('pending');
    });
    await write;
    await turn();
    expect(sequence).toEqual(['event', 'pending']);
    stop();
    const first = (await sync.pending())[0]!;
    const handler = vi.fn();
    sync.onPending(handler)();
    await turn();
    expect(handler).not.toHaveBeenCalled();
    const stopSecond = sync.onPending(handler);
    await turn();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await sync.answer(refuse(first))).toBe('settled');
    expect(await sync.answer(refuse(first))).toBe('ignored');
    await turn();
    expect(handler).toHaveBeenCalledTimes(1);
    stopSecond();
    sync.onPending(handler);
    await turn();
    expect(handler).toHaveBeenCalledTimes(1);
    expect(await sync.pending()).toEqual([]);
  });

  test('the latest confirmed edit wins over reordered answers, retries and a lost response', async () => {
    const a = await open();
    const b = await open(bob);
    const room = new Room();
    const sync = serverSync(a);
    const remote = serverSync(b);
    const key = decodeSyncKey(file.NOTE)!;
    const ref = (await sync.refOf(key))!;
    const other = (await remote.refOf(key))!;
    const page = a.page(file.page).annotations;
    await page.update(ref, { contents: 'A' });
    await page.update(ref, { contents: 'B' });
    const [first, second] = await sync.pending();
    const original = room.submit(first!);
    const next = room.submit(second!);
    expect((await sync.snapshot()).records).toEqual([]);
    await remote.apply(rowsOf(next));
    await b.page(file.page).annotations.update(other, { contents: 'C' });
    const [third] = await remote.pending();
    const broadcast = room.submit(third!);
    await sync.apply(rowsOf(broadcast));
    expect((await sync.snapshot()).records[0]?.data?.contents).toBe('C');
    expect((await listed(a, file.page)).find((row) => row.nm === 'file-note')!.contents).toBe('B');
    await remote.answer(broadcast);
    await sync.answer(next);
    expect(await sync.pending()).toEqual([first]);
    const retry = room.submit(first!, false);
    expect(retry).toEqual(original);
    const events: string[] = [];
    a.events.subscribe((event) => {
      if ('origin' in event) events.push(event.origin.kind);
    });
    expect(await sync.answer(await parseSyncAnswer(stringifySyncAnswer(retry)))).toBe('settled');
    expect(await sync.answer(original)).toBe('ignored');
    expect(events).toEqual(['remote']);
    await agree(a, b);
  });

  test('persisted submissions survive close for delivery, while a snapshot holds confirmed rows only', async () => {
    const doc = await open();
    const sync = serverSync(doc);
    await doc.page(file.page).annotations.create(circle);
    const [submission] = await sync.pending();
    const id = submission!.submissionId;
    const saved = stringifySyncChange(submission!.change);
    expect((await sync.snapshot()).records).toEqual([]);
    await doc.close();
    opened.delete(doc);
    await expect(sync.pending()).rejects.toMatchObject({ code: 'DocNotOpen' });
    expect(() => sync.onPending(() => {})).toThrow();
    const room = new Room();
    const answer = room.submit({ submissionId: id, change: await parseSyncChange(saved) });
    await expect(sync.answer(answer)).rejects.toMatchObject({ code: 'DocNotOpen' });
    const fresh = await open();
    const other = await open(bob);
    expect(await serverSync(fresh).answer(answer)).toBe('ignored');
    await fresh.sync.apply(rowsOf(answer));
    await other.sync.apply(rowsOf(answer));
    expect((await fresh.sync.snapshot()).records[0]!.data?.contents).toBe('early');
    await agree(fresh, other);
  });

  test.each(['created', 'edited'] as const)(
    'a refused delete preserves the ref, stacking and earlier undo of a confirmed %s square',
    async (source) => {
      const a = await open();
      const b = await open(bob);
      const sync = serverSync(a);
      const page = a.page(file.page).annotations;
      const room = new Room();
      const confirm = async () => {
        const answer = room.submit((await sync.pending())[0]!);
        await sync.answer(answer);
        await b.sync.apply(rowsOf(answer));
      };
      const earlier =
        source === 'created'
          ? await page.create({ subtype: 'square', rect, interiorColor: '#ff0000' })
          : await page.update((await sync.refOf(decodeSyncKey(file.SQUARE)!))!, {
              interiorColor: '#ff0000',
            });
      const { ref, rect: bounds } = earlier.annotation;
      const key = (await sync.keyOf(ref))!;
      await confirm();
      await page.create({ subtype: 'square', rect: bounds, interiorColor: '#0000ff' });
      await confirm();
      const before = await listed(a, file.page);
      await page.delete(ref);
      await sync.answer(room.submit((await sync.pending())[0]!, false));

      expect(await sync.refOf(key)).toEqual(ref);
      expect(await listed(a, file.page)).toEqual(before);
      await agree(a, b);
      const undo = await a.apply({ undoOf: earlier.meta.opId });
      expect(undo.items[0]?.type).toBe(
        source === 'created' ? 'annotations.delete' : 'annotations.update',
      );
      expect(await sync.pending()).toHaveLength(1);
    },
  );

  test('a refused update followed by a refused delete restores the confirmed values', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const page = a.page(file.page).annotations;
    const room = new Room();
    const { annotation } = await page.create(circle);
    const first = room.submit((await sync.pending())[0]!);
    await sync.answer(first);
    await b.sync.apply(rowsOf(first));
    await page.update(annotation.ref, { contents: 'unconfirmed' });
    await page.delete(annotation.ref);
    const [update, deletion] = await sync.pending();
    await sync.answer(room.submit(deletion!, false));
    expect(await sync.refOf(first.records[0]!.key)).toBeNull();
    await sync.answer(room.submit(update!, false));
    expect(await sync.refOf(first.records[0]!.key)).toEqual(annotation.ref);
    await agree(a, b);
  });

  test('a newer confirmed edit wins while a refused delete keeps its place', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const page = a.page(file.page).annotations;
    const room = new Room();
    const { annotation } = await page.create(circle);
    const first = room.submit((await sync.pending())[0]!);
    await sync.answer(first);
    await b.sync.apply(rowsOf(first));
    const key = first.records[0]!.key;
    await page.delete(annotation.ref);
    const refusal = room.submit((await sync.pending())[0]!, false);
    await b.page(file.page).annotations.update((await b.sync.refOf(key))!, { contents: 'later' });
    const later = room.submit((await serverSync(b).pending())[0]!);
    await serverSync(b).answer(later);
    await sync.apply(rowsOf(later));
    await sync.answer(refusal);
    expect(await sync.refOf(key)).toEqual(annotation.ref);
    await agree(a, b);
  });

  test('a refused update restores raw popup links, undo does not remove a later change', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const page = a.page(file.page).annotations;
    const before = await annotationsByKey(a, file.page);
    const note = (await sync.refOf(decodeSyncKey(file.NOTE)!))!;
    const edit = await page.update(note, { contents: 'refused' });
    await sync.answer(refuse((await sync.pending())[0]!));
    expect(await annotationsByKey(a, file.page)).toEqual(before);
    const room = new Room();
    await b.page(file.page).annotations.update((await b.sync.refOf(decodeSyncKey(file.NOTE)!))!, {
      contents: 'accepted',
    });
    const update = room.submit((await serverSync(b).pending())[0]!);
    await serverSync(b).answer(update);
    await sync.apply(rowsOf(update));
    const undo = await a.apply({ undoOf: edit.meta.opId });
    expect(undo.items[0]?.type).toBe('skipped');
    const deletion = await page.delete(note);
    expect(deletion.meta.opId).toBeTruthy();
    const pending = (await sync.pending())[0]!;
    expect(pending.change.records).toContainEqual(
      expect.objectContaining({ key: decodeSyncKey(file.NOTE), data: null }),
    );
    await sync.answer(room.submit(pending, false));
    await agree(a, b);
  });

  test('an open popup and a reply both return to the original note when refused', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const page = a.page(file.page).annotations;
    const note = (await sync.refOf(decodeSyncKey(file.NOTE)!))!;
    const popup = (await sync.refOf(decodeSyncKey(file.NOTE_POPUP)!))!;
    await page.delete(popup);
    const room = new Room();
    const deletion = room.submit((await sync.pending())[0]!);
    await sync.answer(deletion);
    await b.sync.apply(rowsOf(deletion));
    await page.create({ subtype: 'popup', rect, open: true, parent: note });
    const pending = (await sync.pending())[0]!;
    expect(pending.change.records).toHaveLength(2);
    await expect(
      sync.answer({ ...refuse(pending), none: [pending.change.records[0]!.key] }),
    ).rejects.toMatchObject({ code: 'InvalidArg' });
    await sync.answer(refuse(pending));
    await page.create({
      subtype: 'text',
      rect: iconRect(150, 150),
      reply: { to: note },
      contents: 'not allowed',
    });
    await sync.answer(refuse((await sync.pending())[0]!));
    await agree(a, b);
  });

  test('a replay queues nothing and answer input is captured before delivery', async () => {
    const a = await open();
    const sync = serverSync(a);
    const notified = vi.fn();
    const stop = sync.onPending(notified);
    const create = {
      ops: [{ type: 'annotations.create' as const, page: file.page, data: circle }],
    };
    await a.apply(create, { opId: 'stable' });
    await a.apply(create, { opId: 'stable' });
    await turn();
    expect(notified).toHaveBeenCalledTimes(1);
    const pending = await sync.pending();
    expect(pending).toHaveLength(1);
    const answer = refuse(pending[0]!);
    const settle = sync.answer(answer);
    Reflect.set(answer.none, 'length', 0);
    expect(await settle).toBe('settled');
    stop();
    expect(await sync.pending()).toEqual([]);
  });

  test('replacing an attachment keeps the original bytes until their own answer arrives', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    const page = a.page(file.page).annotations;
    const original = new Uint8Array([9, 7, 5]);
    const replacement = new Uint8Array([6, 4, 2]);
    const { annotation } = await page.create(
      { subtype: 'file-attachment', rect: iconRect(150, 150), file: { name: 'example.bin' } },
      { resources: { file: original } },
    );
    await page.update(
      annotation.ref,
      { file: { name: 'updated.bin' } },
      { resources: { file: replacement } },
    );
    const [first, second] = await sync.pending();
    const room = new Room();
    const initial = room.submit(first!);
    const final = room.submit(second!);
    expect(Object.values(first!.change.resources)).toEqual([original]);
    expect(Object.values(second!.change.resources)).toEqual([replacement]);
    await b.sync.apply(rowsOf(initial, first!.change.resources));
    await b.sync.apply(rowsOf(final, second!.change.resources));
    Object.values(first!.change.resources)[0]!.fill(0);
    expect(Object.values((await sync.pending())[0]!.change.resources)).toEqual([original]);
    await sync.answer(initial);
    expect(Object.values((await sync.snapshot()).resources)).toEqual([original]);
    await sync.answer(final);
    await agree(a, b);
  });

  test('unknown protocol versions cannot apply a broadcast or settle a submission', async () => {
    const a = await open();
    const b = await open(bob);
    const sync = serverSync(a);
    await a.page(file.page).annotations.create(circle);
    const pending = await sync.pending();
    const error = {
      code: 'InvalidArg',
      details: { reason: 'unsupported-version', expected: 1, received: 2 },
    };
    const future = { ...pending[0]!.change, version: 2 };
    await expect(b.sync.apply(future)).rejects.toMatchObject(error);
    expect((await b.sync.snapshot()).records).toEqual([]);
    const answer = refuse(pending[0]!);
    await expect(sync.answer({ ...answer, version: 2 } as never)).rejects.toMatchObject(error);
    expect(await sync.pending()).toEqual(pending);
    await sync.answer(answer);
    await agree(a, b);
  });

  test('malformed, checked and cancelled responses leave the whole submission available for retry', async () => {
    const doc = await open();
    const sync = serverSync(doc);
    const page = doc.page(file.page).annotations;
    await page.create(circle);
    const pending = await sync.pending();
    const answer = refuse(pending[0]!);
    await expect(sync.answer({ ...answer, none: [] })).rejects.toMatchObject({
      code: 'InvalidArg',
    });
    await expect(sync.apply(pending[0]!.change, { author: {} as never })).rejects.toMatchObject({
      code: 'InvalidArg',
    });
    const before = sync.snapshot();
    const cancelled = sync.answer(answer);
    cancelled.abort();
    await expect(cancelled).rejects.toThrow();
    await before;
    expect(await sync.pending()).toEqual(pending);
    await sync.answer(answer);
    expect(await sync.pending()).toEqual([]);
  });

  test.each(['doc.annotate.import', 'doc.download'])(
    'without %s, an edit cannot leave a stranded submission',
    async (missing) => {
      const scope = [
        'doc.open',
        'doc.annotate.modify',
        'doc.annotate.read',
        'doc.annotate.import',
        'doc.download',
      ].filter((x) => x !== missing);
      const doc = await open(ann, { scope });
      const sync = serverSync(doc);
      const before = await listed(doc, file.page);
      await expect(doc.page(file.page).annotations.create(circle)).rejects.toMatchObject({
        code: 'Forbidden',
      });
      expect(await listed(doc, file.page)).toEqual(before);
      if (missing === 'doc.download') {
        expect(() => sync.onPending(() => {})).toThrow();
        await expect(sync.pending()).rejects.toMatchObject({ code: 'Forbidden' });
      } else {
        expect(await sync.pending()).toEqual([]);
        await expect(sync.answer({} as SyncAnswer)).rejects.toMatchObject({ code: 'Forbidden' });
      }
    },
  );
});
