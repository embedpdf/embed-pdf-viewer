import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { iconRect } from '@embedpdf/engine-core/conformance';
import {
  decodeSyncKey,
  type OpenInput,
  type PageRef,
  type SyncCheckpoint,
  type SyncOpenRequest,
  type SyncSubmission,
} from '@embedpdf/engine-core/runtime';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { afterEach, describe, expect, test, vi } from 'vitest';

import { SyncTracker, syncTrackerOf } from '../../services/src/features/sync/SyncTracker';
import { LocalEngine, type LocalDocumentHandle } from '../src/index';
import { InlineTransport } from '../src/transport/InlineTransport';
import { pdf } from './helpers/miniPdf';
import { syncWorkerTransport } from './helpers/syncWorkerTransport';
import { refuse, serverSync } from './helpers/syncHandles';
import { annotationsByKey, listed, sortedSnapshot, syncFile } from './helpers/syncNetwork';

const fixture = async (name = 'hello_world.pdf') =>
  new Uint8Array(await readFile(new URL('./fixtures/' + name, import.meta.url)));
const rect = { x: 25, y: 30, width: 65, height: 45 };
const turn = () => new Promise<void>((resolve) => setImmediate(resolve));
const accept = (entry: SyncSubmission) => ({
  ...refuse(entry),
  records: entry.change.records,
  none: [],
});
const firstPage = async (doc: LocalDocumentHandle) => (await doc.pages.list()).pages[0]!.ref;

async function pixels(doc: LocalDocumentHandle, page: PageRef) {
  const raw = await doc.page(page).render.raw({ viewport: { kind: 'scale', scale: 0.6 } });
  return createHash('sha256').update(new Uint8Array(raw.data)).digest('hex');
}

async function state(doc: LocalDocumentHandle, page: PageRef) {
  return {
    annotations: await annotationsByKey(doc, page),
    pending: await serverSync(doc).pending(),
    confirmed: sortedSnapshot(await doc.sync.snapshot()),
    pixels: await pixels(doc, page),
  };
}

/** Supply the saved generation at the worker boundary. No restore job can run on a live handle. */
async function device(prefer: 'native' | 'wasm', worker = false) {
  const runtime = await createPdfRuntime({ prefer });
  const transport = worker ? await syncWorkerTransport(runtime) : new InlineTransport(runtime);
  const send = transport.send.bind(transport);
  let recovery: SyncOpenRequest['recovery'];
  vi.spyOn(transport, 'send').mockImplementation((pack) => {
    const req = pack.payload;
    if (
      recovery &&
      (req.kind === 'open.fatMem' ||
        req.kind === 'open.layerMemBase' ||
        req.kind === 'open.layerFileBase') &&
      req.sync
    ) {
      req.sync.recovery = recovery;
    }
    send(pack);
  });
  const engine = LocalEngine.fromTransport({ transport });
  const keep = vi.spyOn(SyncTracker, 'keep');
  const save = () => syncTrackerOf(keep.mock.calls.at(-1)![1])!.checkpoint('ann', 'generation');
  const open = async (
    source: OpenInput | Uint8Array,
    checkpoint: SyncCheckpoint | null = null,
    userId = 'ann',
    scope = ['*'],
    password?: string,
  ) => {
    const input: OpenInput =
      source instanceof Uint8Array
        ? { kind: 'bytes', bytes: source.slice() }
        : structuredClone(source);
    recovery = { checkpoint, userId, scope };
    try {
      return await engine.open(input, { sync: 'server', scope, identity: { userId }, password });
    } finally {
      recovery = undefined;
    }
  };
  return { engine, open, save };
}

afterEach(() => vi.restoreAllMocks());

describe.each(['wasm', 'native'] as const)('restoring at open (%s)', (prefer) => {
  test('the first read restores an out-of-order answer with no synthetic edits, then a late answer wins', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const bytes = await fixture();
      const doc = await open(bytes);
      const page = await firstPage(doc);
      const a = doc.page(page).annotations;
      const created = await a.create({ subtype: 'square', rect, contents: 'A' });
      await a.update(created.annotation.ref, { contents: 'B' });
      const sync = serverSync(doc);
      const [first, second] = await sync.pending();
      const row = second!.change.records[0]!;
      const remote = {
        ...row,
        rev: { n: 7, session: 'remote' },
        data: { ...row.data!, contents: 'C' },
      };
      await sync.apply({ base: first!.change.base, records: [remote], resources: {} });
      await sync.answer(accept(second!));
      const expected = await state(doc, page);
      const saved = save();
      await doc.close();

      const again = await open(bytes, saved);
      const changes = vi.fn();
      again.events.subscribe(changes);
      const pending = vi.fn();
      serverSync(again.with({ view: 'other' })).onPending(pending);
      expect(await state(again, page)).toEqual(expected);
      expect((await listed(again, page))[0]!.contents).toBe('B');
      await turn();
      expect(changes).not.toHaveBeenCalled();
      expect(pending).toHaveBeenCalledTimes(1);
      expect(save()).toEqual(saved);
      await expect(again.apply({ undoOf: created.meta.opId })).rejects.toMatchObject({
        code: 'UndoUnavailable',
      });
      expect(await serverSync(again).answer(accept(first!))).toBe('settled');
      const confirmed = (await listed(again, page))[0]!;
      expect(confirmed.contents).toBe('C');
      await again.page(page).annotations.update(confirmed.ref, { contents: 'D' });
      const next = (await serverSync(again).pending())[0]!;
      expect(next.change.records[0]!.rev.n).toBe(8);
      expect(next.change.records[0]!.rev.session).not.toEqual(row.rev.session);
      const downloaded = await engine.open({ kind: 'bytes', bytes: await again.download() });
      expect((await listed(downloaded, page))[0]!.contents).toBe('D');
      expect(await pixels(downloaded, page)).toBe(await pixels(again, page));
    } finally {
      await engine.destroy();
    }
  });

  test('two restarts keep both the visible replacement and the bytes needed for the original retry', async () => {
    const { engine, open, save } = await device(prefer, prefer === 'wasm');
    try {
      const bytes = await fixture();
      let doc = await open(bytes);
      const page = await firstPage(doc);
      const annotations = doc.page(page).annotations;
      const { annotation } = await annotations.create(
        { subtype: 'file-attachment', rect: iconRect(150, 150), file: { name: 'A.bin' } },
        { resources: { file: new Uint8Array([5, 4, 3]) } },
      );
      await annotations.update(
        annotation.ref,
        { file: { name: 'B.bin' } },
        { resources: { file: new Uint8Array([7, 9, 8]) } },
      );
      const [one, two] = await serverSync(doc).pending();
      await serverSync(doc).answer(refuse(two!));
      const expected = await state(doc, page);
      const file = two!.change.records[0]!.resources.file!;
      for (let restart = 0; restart < 2; restart++) {
        const saved = save();
        await doc.close();
        doc = await open(bytes, saved);
        expect(await state(doc, page)).toEqual(expected);
        expect((await doc.annotations.export()).resources[file]).toEqual(new Uint8Array([7, 9, 8]));
        expect(save()).toEqual(saved);
      }
      expect(await serverSync(doc).answer(refuse(one!))).toBe('settled');
      expect(await serverSync(doc).answer(refuse(one!))).toBe('ignored');
      expect(await listed(doc, page)).toHaveLength(0);
    } finally {
      await engine.destroy();
    }
  });

  test('a refused attachment replacement restores the confirmed file dates after restart', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const bytes = await fixture();
      const doc = await open(bytes);
      const page = await firstPage(doc);
      const a = doc.page(page).annotations;
      const { annotation } = await a.create(
        { subtype: 'file-attachment', rect: iconRect(150, 150), file: { name: 'one.bin' } },
        { resources: { file: new Uint8Array([5, 4, 3]) } },
      );
      const sync = serverSync(doc);
      const [first] = await sync.pending();
      const record = first!.change.records[0]!;
      if (record.data?.subtype !== 'file-attachment' || !record.data.file)
        throw new Error('expected file');
      const dates = { createdAt: '2020-05-04T03:02:01Z', modifiedAt: '2021-06-05T04:03:02Z' };
      const confirmed = {
        ...record,
        rev: { n: 2, session: 'remote' },
        data: { ...record.data, file: { ...record.data.file, ...dates } },
      };
      await sync.answer({ ...accept(first!), records: [confirmed] });
      expect((await listed(doc, page))[0]).toMatchObject({ file: dates });
      const before = await state(doc, page);
      await a.update(
        annotation.ref,
        { file: { name: 'two.bin' } },
        { resources: { file: new Uint8Array([7, 9, 8]) } },
      );
      const [edit] = await sync.pending();
      const saved = save();
      await doc.close();
      const again = await open(bytes, saved);
      await serverSync(again).answer(refuse(edit!));
      expect(await state(again, page)).toEqual(before);
      const copy = await engine.open({ kind: 'bytes', bytes: await again.download() });
      expect((await listed(copy, page))[0]).toMatchObject({ file: dates });
    } finally {
      await engine.destroy();
    }
  });

  test.each(['rotated', 'saved layer'] as const)(
    'a %s restores the file note, popup and reply after two refusals',
    async (kind) => {
      const { engine, open, save } = await device(prefer);
      try {
        const file = await syncFile(engine, 90);
        let input: OpenInput = { kind: 'bytes', bytes: file.bytes };
        if (kind === 'saved layer') {
          const maker = await engine.open(
            { kind: 'layerBytes', baseBytes: file.bytes.slice() },
            { scope: ['*'] },
          );
          await maker
            .page(file.page)
            .annotations.create({ subtype: 'circle', rect, contents: 'in layer' });
          input = {
            kind: 'layerBytes',
            baseBytes: file.bytes,
            layer: { kind: 'artifact', bytes: await maker.downloadLayer() },
          };
          await maker.close();
        }
        const doc = await open(input);
        const before = await state(doc, file.page);
        const ref = (await doc.sync.refOf(decodeSyncKey(file.NOTE)!))!;
        const page = doc.page(file.page).annotations;
        await page.update(ref, { contents: 'local' });
        await page.delete(ref);
        const deleted = await state(doc, file.page);
        const saved = save();
        await doc.close();
        if (kind === 'saved layer') {
          await expect(
            open({ kind: 'layerBytes', baseBytes: file.bytes }, saved),
          ).rejects.toMatchObject({ code: 'Conflict', details: { reason: 'other-version' } });
        }
        const again = await open(input, saved);
        expect(await state(again, file.page)).toEqual(deleted);
        for (const entry of [...deleted.pending].reverse())
          await serverSync(again).answer(refuse(entry));
        expect(await state(again, file.page)).toEqual(before);
        const copy = await engine.open({ kind: 'bytes', bytes: await again.download() });
        expect(await pixels(copy, file.page)).toBe(before.pixels);
      } finally {
        await engine.destroy();
      }
    },
  );

  test('a file edit undone before closing can still be refused after reopening', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const file = await syncFile(engine);
      const doc = await open(file.bytes);
      const before = await state(doc, file.page);
      const note = (await doc.sync.refOf(decodeSyncKey(file.NOTE)!))!;
      const updated = await doc.page(file.page).annotations.update(note, { contents: 'later' });
      await doc.apply({ undoOf: updated.meta.opId });
      const saved = save();
      await doc.close();
      const again = await open(file.bytes, saved);
      const queue = await serverSync(again).pending();
      expect(queue).toHaveLength(2);
      for (const entry of [...queue].reverse()) await serverSync(again).answer(refuse(entry));
      expect(await state(again, file.page)).toEqual(before);
    } finally {
      await engine.destroy();
    }
  });

  test('an inline annotation regains its file key and appearance after a refused delete', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const bytes = pdf({
        1: '<< /Type /Catalog /Pages 2 0 R >>',
        2: '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
        3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Annots [<< /Type /Annot /Subtype /Square /Rect [100 100 150 150] /C [0 0 1] >>] >>',
      });
      const doc = await open(bytes);
      const page = await firstPage(doc);
      const before = await state(doc, page);
      await doc.page(page).annotations.delete((await listed(doc, page))[0]!.ref);
      const saved = save();
      await doc.close();
      const again = await open(bytes, saved);
      expect(await listed(again, page)).toHaveLength(0);
      await serverSync(again).answer(refuse((await serverSync(again).pending())[0]!));
      expect(await state(again, page)).toEqual(before);
    } finally {
      await engine.destroy();
    }
  });

  test('unlock restores once after a wrong password and wakes an existing sender', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const bytes = await fixture('encrypted.pdf');
      const doc = await open(bytes, null, 'ann', ['*'], '5678');
      const page = await firstPage(doc);
      await doc.page(page).annotations.create({ subtype: 'square', rect });
      const before = await state(doc, page);
      const saved = save();
      await doc.close();
      const again = await open(bytes, saved);
      const pending = vi.fn();
      serverSync(again).onPending(pending);
      await expect(again.security.unlock({ password: 'incorrect' })).rejects.toMatchObject({
        code: 'DocPasswordIncorrect',
      });
      await expect(
        again.security.unlock({ password: '1234', mode: 'owner' }),
      ).rejects.toMatchObject({ code: 'DocPasswordIncorrect' });
      await expect(again.pages.list()).rejects.toMatchObject({ code: 'DocPasswordRequired' });
      expect(pending).not.toHaveBeenCalled();
      await again.security.unlock({ password: '5678', mode: 'owner' });
      await turn();
      expect(pending).toHaveBeenCalledTimes(1);
      expect(await state(again, page)).toEqual(before);
      const late = vi.fn();
      serverSync(again).onPending(late);
      await turn();
      expect(late).toHaveBeenCalledTimes(1);
      await serverSync(again).answer(accept(before.pending[0]!));
      expect(await serverSync(again).pending()).toHaveLength(0);
    } finally {
      await engine.destroy();
    }
  });

  test('a failed restore leaves the same ID reusable and the saved generation intact', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const input = { kind: 'bytes' as const, id: 'same', bytes: await fixture() };
      const doc = await open(input);
      const page = await firstPage(doc);
      await doc.page(page).annotations.create({ subtype: 'square', rect });
      const before = await state(doc, page);
      const saved = save();
      const copy = structuredClone(saved);
      await doc.close();
      await expect(open(input, saved, 'other')).rejects.toMatchObject({ code: 'Forbidden' });
      await expect(open(input, saved, 'ann', ['doc.open'])).rejects.toMatchObject({
        code: 'Forbidden',
      });
      await expect(
        open(input, { ...saved, version: 2 } as unknown as SyncCheckpoint),
      ).rejects.toMatchObject({ code: 'InvalidArg', details: { reason: 'unsupported-version' } });
      await expect(
        open(input, { ...saved, pending: [...saved.pending, ...saved.pending] }),
      ).rejects.toMatchObject({ code: 'InvalidArg', details: { reason: 'invalid-checkpoint' } });
      await expect(
        open({ ...input, bytes: new Uint8Array([...input.bytes, 10]) }, saved),
      ).rejects.toMatchObject({ code: 'Conflict', details: { reason: 'other-version' } });
      const restore = SyncTracker.prototype.restore;
      vi.spyOn(SyncTracker.prototype, 'restore').mockImplementationOnce(function (
        this: SyncTracker,
        ...args
      ) {
        expect(restore.apply(this, args)).toBe(true);
        throw new Error('injected after writing');
      });
      await expect(open(input, saved)).rejects.toThrow('injected after writing');
      expect(saved).toEqual(copy);
      const again = await open(input, saved);
      expect(await state(again, page)).toEqual(before);
    } finally {
      await engine.destroy();
    }
  });

  test('the competing popup waits across a restart and takes the link when the winner goes', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const bytes = await fixture();
      const doc = await open(bytes);
      const page = await firstPage(doc);
      const annotations = doc.page(page).annotations;
      const note = await annotations.create({
        subtype: 'text',
        rect: iconRect(150, 150),
        contents: 'note',
      });
      await annotations.create({
        subtype: 'popup',
        rect,
        parent: note.annotation.ref,
        nm: 'first',
      });
      const sync = serverSync(doc);
      const [parent, popup] = await sync.pending();
      await sync.answer(accept(parent!));
      await sync.answer(accept(popup!));
      const row = popup!.change.records[0]!;
      const other = {
        ...row,
        key: { kind: 'named' as const, page, name: 'second' },
        rev: { n: 7, session: 'remote' },
        data: { ...row.data!, nm: 'second' },
      };
      const incoming = { base: popup!.change.base, resources: {}, records: [other] };
      const applied = await sync.apply(incoming);
      expect(applied.waiting).toHaveLength(1);
      const before = await state(doc, page);
      const saved = save();
      await doc.close();
      const again = await open(bytes, saved);
      expect(await state(again, page)).toEqual(before);
      const sender = vi.fn();
      serverSync(again).onPending(sender);
      expect(await again.sync.refOf(other.key)).toBeNull();
      expect(sender).not.toHaveBeenCalled();
      await serverSync(again).apply({
        ...incoming,
        records: [{ ...row, rev: { n: 8, session: 'remote' }, data: null, resources: {} }],
      });
      expect(await again.sync.refOf(row.key)).toBeNull();
      const replacement = await again.sync.refOf(other.key);
      expect(replacement).not.toBeNull();
      expect((await listed(again, page)).filter((a) => a.subtype === 'popup')).toHaveLength(1);
      expect((await listed(again, page)).find((a) => a.subtype === 'text')).toMatchObject({
        popup: replacement,
      });
    } finally {
      await engine.destroy();
    }
  });

  test('a parked open rechecks the writer at unlock and cannot expose the PDF on failure', async () => {
    const { engine, open, save } = await device(prefer);
    try {
      const input = { kind: 'bytes' as const, bytes: await fixture('encrypted.pdf'), id: 'locked' };
      const doc = await open(input, null, 'ann', ['*'], '5678');
      const page = await firstPage(doc);
      await doc.page(page).annotations.create({ subtype: 'square', rect });
      const saved = save();
      await doc.close();
      const denied = await open(input, saved, 'other');
      await expect(denied.security.unlock({ password: '5678' })).rejects.toMatchObject({
        code: 'Forbidden',
      });
      await expect(denied.pages.list()).rejects.toMatchObject({ code: 'DocNotOpen' });
      await denied.close();
      const again = await open(input, saved, 'ann', ['*'], '5678');
      expect(await serverSync(again).pending()).toHaveLength(1);
    } finally {
      await engine.destroy();
    }
  });

  test('certification blocks recovery even under the wildcard grant', async () => {
    const { engine, open } = await device(prefer);
    try {
      await expect(
        open(await fixture('signature-long-term/ours-certified-p1-b-t.pdf')),
      ).rejects.toMatchObject({ code: 'ProtectedDocument' });
    } finally {
      await engine.destroy();
    }
  });

  test.each(['single', 'batch'] as const)(
    'a refused %s deletion restores the stack of overlapping confirmed squares',
    async (kind) => {
      const { engine, open, save } = await device(prefer);
      try {
        const bytes = await fixture();
        const doc = await open(bytes);
        const page = await firstPage(doc);
        const annotations = doc.page(page).annotations;
        const bottom = await annotations.create({
          subtype: 'square',
          rect,
          interiorColor: '#ff0000',
        });
        const middle = await annotations.create({
          subtype: 'square',
          rect: { ...rect, x: 42 },
          interiorColor: '#00ff00',
        });
        await annotations.create({
          subtype: 'square',
          rect: { ...rect, x: 59 },
          interiorColor: '#0000ff',
        });
        const sync = serverSync(doc);
        for (const entry of [...(await sync.pending())].reverse()) await sync.answer(accept(entry));
        const before = await state(doc, page);
        if (kind === 'single') await annotations.delete(bottom.annotation.ref);
        else
          await doc.apply({
            ops: [
              { type: 'annotations.delete', ref: bottom.annotation.ref },
              { type: 'annotations.delete', ref: middle.annotation.ref },
            ],
          });
        const [deletion] = await sync.pending();
        const saved = save();
        await doc.close();
        const again = await open(bytes, saved);
        await serverSync(again).answer(refuse(deletion!));
        expect(await state(again, page)).toEqual(before);
        const copy = await engine.open({ kind: 'bytes', bytes: await again.download() });
        expect(await pixels(copy, page)).toBe(before.pixels);
      } finally {
        await engine.destroy();
      }
    },
  );
});

test('native recovery also works with a file-backed layer', async () => {
  const { engine, open, save } = await device('native');
  try {
    const input = {
      kind: 'layerFile' as const,
      basePath: resolve(__dirname, 'fixtures', 'hello_world.pdf'),
    };
    const doc = await open(input);
    const page = await firstPage(doc);
    await doc.page(page).annotations.create({ subtype: 'circle', rect });
    const before = await state(doc, page);
    const saved = save();
    await doc.close();
    const again = await open(input, saved);
    expect(await state(again, page)).toEqual(before);
  } finally {
    await engine.destroy();
  }
});
