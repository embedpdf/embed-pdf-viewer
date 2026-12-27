import { LOCAL_ENGINE_BRAND, type DocumentHandle } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { createKernel } from '../src/kernel';
import type { HostPlatform, SaveFile } from '../src/platform';
import type { AnyPlugin, PluginContext } from '../src/types';
import { bytesInput, immediateEngine, makeHandle, settle } from './helpers';

/**
 * Saving the document as the Saving page describes it: `documents.save()` makes the PDF and gives
 * it to the app's `saveFile`, or to the host, and only a save that worked runs what follows it and
 * clears `hasUnsavedChanges`.
 */

const change = { type: 'metadata.updated', origin: { kind: 'local' } };

/** A document whose bytes count its changes: a file tells which ones it has. */
function localHandle(id: string, allows: (permission: string) => boolean = () => true) {
  const handle = makeHandle(id) as DocumentHandle & { events: { emit(event: unknown): void } };
  let changes = 0;
  return Object.assign(handle, {
    [LOCAL_ENGINE_BRAND]: true,
    security: { allows },
    sync: { order: null },
    download: vi.fn(async (_options?: { mode?: string }) => new Uint8Array([changes])),
    edit() {
      changes += 1;
      handle.events.emit(change);
    },
  });
}

/** Something a test finishes by hand. */
function deferred() {
  let resolve!: () => void;
  const promise = new Promise<void>((done) => {
    resolve = done;
  });
  return { promise, resolve };
}

/** A plugin that logs what the kernel runs around a read, and after a save. */
const logging = (name: string, log: string[]): AnyPlugin => ({
  id: name,
  scope: 'document',
  create: (ctx: PluginContext<unknown>) => {
    ctx.aroundDownload(async (read, { saving }) => {
      log.push(`${name}: before${saving ? ' (saving)' : ''}`);
      const bytes = await read();
      log.push(`${name}: read`);
      return bytes;
    });
    ctx.afterSave(() => void log.push(`${name}: saved`));
    return { api: {} };
  },
});

async function boot({
  handle = localHandle('a'),
  plugins = [],
  saveFile = null,
  platform,
}: {
  handle?: ReturnType<typeof localHandle>;
  plugins?: AnyPlugin[];
  saveFile?: SaveFile | null;
  platform?: HostPlatform | null;
} = {}) {
  const downloads: File[] = [];
  const report = vi.fn();
  const host: HostPlatform = {
    addressOf: () => null,
    openUri: () => {},
    saveFile: (file) => void downloads.push(file),
  };
  const kernel = createKernel({
    engine: immediateEngine({ a: handle, b: localHandle('b') }),
    plugins,
    report,
    settings: { saveFile },
    ...(platform === null ? {} : { platform: platform ?? host }),
  });
  await kernel.start();
  await kernel.documents.open(bytesInput('a'), { name: 'Contract' });
  const unsaved = () => kernel.documents.get('a')?.hasUnsavedChanges;
  return { kernel, documents: kernel.documents, handle, downloads, report, unsaved };
}

const bytesOf = async (file: File) => [...new Uint8Array(await file.arrayBuffer())];

describe('who saves the document', () => {
  it('is the host without a saveFile, with the file named after the document', async () => {
    const { documents, handle, downloads, unsaved } = await boot();
    handle.edit();

    expect(await documents.save()).toEqual({ status: 'saved' });

    expect(downloads).toHaveLength(1);
    expect(downloads[0]).toMatchObject({ name: 'Contract.pdf', type: 'application/pdf' });
    expect(await bytesOf(downloads[0]!)).toEqual([1]);
    expect(unsaved()).toBe(false);
  });

  it('is the app’s saveFile when it gave one, told what the file is and whose', async () => {
    const saveFile = vi.fn();
    const { kernel, documents, downloads } = await boot({ saveFile });
    await documents.open(bytesInput('b')); // the active one

    await documents.save('a');
    kernel.updateSettings({ saveFile: null });
    await documents.save('a');

    expect(saveFile).toHaveBeenCalledTimes(1);
    expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Contract.pdf' }), {
      documentId: 'a',
      purpose: 'document:download',
    });
    expect(downloads).toHaveLength(1);
  });

  it('is one save’s own saveFile before the app’s', async () => {
    const app = vi.fn();
    const once = vi.fn();
    const { documents } = await boot({ saveFile: app });

    await documents.save(undefined, { saveFile: once });

    expect(once).toHaveBeenCalledTimes(1);
    expect(app).not.toHaveBeenCalled();
  });

  it('is nobody in a kernel without either: refused before anything runs', async () => {
    const log: string[] = [];
    const { documents, handle } = await boot({ platform: null, plugins: [logging('p', log)] });

    await expect(documents.save()).rejects.toMatchObject({ code: 'unsupported' });
    expect(log).toEqual([]);
    expect(handle.download).not.toHaveBeenCalled();
  });

  it('refuses without doc.download, and with no document open', async () => {
    const saveFile = vi.fn();
    const handle = localHandle('a', (permission) => permission !== 'doc.download');
    const { documents } = await boot({ handle, saveFile });

    await expect(documents.save()).rejects.toMatchObject({
      code: 'permission-denied',
      permission: 'doc.download',
    });
    await documents.close('a');
    await expect(documents.save()).rejects.toMatchObject({ code: 'not-ready' });
    expect(saveFile).not.toHaveBeenCalled();
  });

  it('passes the mode on', async () => {
    const { documents, handle } = await boot();
    await documents.save(undefined, { mode: 'rewrite' });
    expect(handle.download).toHaveBeenCalledWith({ mode: 'rewrite' });
  });
});

describe('what a save runs', () => {
  it('what a plugin wraps around the read, then the hand-over, then what follows a save', async () => {
    const log: string[] = [];
    const { documents } = await boot({
      plugins: [logging('outer', log), logging('inner', log)],
      saveFile: async () => {
        log.push('uploading');
        await settle();
        log.push('uploaded');
      },
    });

    await documents.save();

    expect(log).toEqual([
      'outer: before (saving)',
      'inner: before (saving)',
      'inner: read',
      'outer: read',
      'uploading',
      'uploaded',
      'inner: saved',
      'outer: saved',
    ]);
  });

  it('a download runs the same around its read, and nothing after it', async () => {
    const log: string[] = [];
    const { documents } = await boot({ plugins: [logging('p', log)] });
    await documents.download();
    expect(log).toEqual(['p: before', 'p: read']);
  });

  it('lets a saveFile read the document again, as part of the same save', async () => {
    const log: string[] = [];
    let upload = Promise.reject(new Error('offline'));
    upload.catch(() => {});
    const { documents, handle, unsaved } = await boot({
      plugins: [logging('p', log)],
      saveFile: async () => {
        log.push(`again: ${await documents.download('a')}`);
        await upload;
      },
    });
    handle.edit();
    const reads = ['p: before (saving)', 'p: read', 'p: before (saving)', 'p: read', 'again: 1'];

    // What it read isn't stored: the changes are still unsaved, and nothing follows the save.
    await expect(documents.save()).rejects.toMatchObject({ code: 'operation-failed' });
    expect(unsaved()).toBe(true);
    expect(log.splice(0)).toEqual(reads);

    upload = Promise.resolve() as Promise<never>;
    expect(await documents.save()).toEqual({ status: 'saved' });
    expect(unsaved()).toBe(false);
    expect(log.splice(0)).toEqual([...reads, 'p: saved']);

    // Once the save ended, a download is a download again.
    handle.edit();
    await documents.download();
    expect(unsaved()).toBe(false);
    expect(log).toEqual(['p: before', 'p: read']);
  });

  it('a download during a save is settled at its end: saved with it when the file is stored', async () => {
    const log: string[] = [];
    let upload = deferred();
    const { documents, handle, unsaved } = await boot({
      plugins: [logging('p', log)],
      saveFile: () => upload.promise,
    });
    handle.edit();
    const saving = documents.save();
    await settle();
    handle.edit(); // not in the file on its way

    // Nothing tells whether `saveFile` reads it: the document waits for the end of the save.
    expect([...(await documents.download('a'))]).toEqual([2]);
    expect(unsaved()).toBe(true);
    upload.resolve();
    expect(await saving).toEqual({ status: 'saved' });
    expect(unsaved()).toBe(false);
    expect(log.filter((line) => line === 'p: saved')).toHaveLength(1);

    // A change after that read is in neither.
    upload = deferred();
    handle.edit();
    const next = documents.save();
    await settle();
    await documents.download('a');
    handle.edit();
    upload.resolve();
    await next;
    expect(unsaved()).toBe(true);
  });

  it('a download that ends after the save does counts on its own when the save worked', async () => {
    const upload = deferred();
    const read = deferred();
    const { documents, handle, unsaved } = await boot({ saveFile: () => upload.promise });
    handle.edit();
    const saving = documents.save();
    await settle();
    handle.edit();
    handle.download.mockImplementationOnce(() => read.promise.then(() => new Uint8Array([2])));
    const download = documents.download('a');
    await settle();
    upload.resolve();
    await saving;
    expect(unsaved()).toBe(true);

    read.resolve();
    await download;
    expect(unsaved()).toBe(false);
  });

  it('a download that ends after the document closed leaves the one opened with its id unsaved', async () => {
    const upload = deferred();
    const read = deferred();
    const { documents, handle, unsaved } = await boot({ saveFile: () => upload.promise });
    handle.edit();
    const saving = documents.save('a');
    await settle();
    handle.download.mockImplementationOnce(() => read.promise.then(() => new Uint8Array([1])));
    const download = documents.download('a').catch(() => {});
    await settle();
    upload.resolve();
    await saving;

    await documents.close('a');
    await documents.open(bytesInput('a'), { name: 'Contract' });
    handle.edit();
    expect(unsaved()).toBe(true);

    read.resolve();
    await download;
    expect(unsaved()).toBe(true);
  });

  it('a follow-up that fails is reported, and the others still run: the file is stored', async () => {
    const log: string[] = [];
    const failure = new Error('did-save failed');
    const plugin: AnyPlugin = {
      id: 'p',
      scope: 'document',
      create: (ctx: PluginContext<unknown>) => {
        ctx.afterSave(() => Promise.reject(failure));
        return { api: {} };
      },
    };
    // The last one registered runs first: the one that fails.
    const plugins = [logging('first', log), plugin];
    const { documents, handle, report, unsaved } = await boot({ plugins });
    handle.edit();

    expect(await documents.save()).toEqual({ status: 'saved' });
    expect(report).toHaveBeenCalledWith(expect.objectContaining({ message: 'did-save failed' }));
    expect(log.at(-1)).toBe('first: saved');
    expect(unsaved()).toBe(false);
  });
});

describe('a save that didn’t work', () => {
  it('rejects when saveFile fails, and the changes stay unsaved', async () => {
    const log: string[] = [];
    const failure = new Error('the server said no');
    const { documents, handle, unsaved } = await boot({
      plugins: [logging('p', log)],
      saveFile: () => Promise.reject(failure),
    });
    handle.edit();

    await expect(documents.save()).rejects.toMatchObject({
      code: 'operation-failed',
      message: 'the server said no',
      cause: failure,
    });
    expect(unsaved()).toBe(true);
    expect(log).toEqual(['p: before (saving)', 'p: read']);
  });

  it('is cancelled when saveFile rejects with an AbortError, and nothing is reported', async () => {
    const log: string[] = [];
    const { documents, handle, report, unsaved } = await boot({
      plugins: [logging('p', log)],
      saveFile: () => Promise.reject(new DOMException('The user closed it.', 'AbortError')),
    });
    handle.edit();

    expect(await documents.save()).toEqual({ status: 'cancelled' });
    expect(unsaved()).toBe(true);
    expect(log).toEqual(['p: before (saving)', 'p: read']);
    expect(report).not.toHaveBeenCalled();
  });

  it('leaves the next save free to run', async () => {
    const saveFile = vi.fn().mockRejectedValueOnce(new Error('offline')).mockResolvedValue(null);
    const { documents } = await boot({ saveFile });
    await expect(documents.save()).rejects.toMatchObject({ code: 'operation-failed' });
    expect(await documents.save()).toEqual({ status: 'saved' });
  });
});

describe('a save whose saver goes while the file is made', () => {
  it('is refused, and the next download is one of its own', async () => {
    const log: string[] = [];
    const { kernel, documents, handle, unsaved } = await boot({
      platform: null,
      plugins: [logging('p', log)],
      saveFile: () => {},
    });
    handle.edit();
    const saving = documents.save();
    kernel.updateSettings({ saveFile: null });
    await expect(saving).rejects.toMatchObject({ code: 'unsupported' });
    expect(unsaved()).toBe(true);
    log.length = 0;

    await documents.download();
    expect(log).toEqual(['p: before', 'p: read']);
    expect(unsaved()).toBe(false);
  });
});

describe('unsaved changes', () => {
  it('stay on for a change made while the file is on its way', async () => {
    const upload = deferred();
    const { documents, handle, unsaved } = await boot({ saveFile: () => upload.promise });
    handle.edit();

    const saving = documents.save();
    await settle();
    expect(unsaved()).toBe(true);
    handle.edit();
    upload.resolve();

    expect(await saving).toEqual({ status: 'saved' });
    expect(unsaved()).toBe(true);
    await documents.save();
    expect(unsaved()).toBe(false);
  });

  it('stay on for a change what follows the save makes', async () => {
    const handle = localHandle('a');
    const plugin: AnyPlugin = {
      id: 'p',
      scope: 'document',
      create: (ctx: PluginContext<unknown>) => {
        ctx.afterSave(() => handle.edit());
        return { api: {} };
      },
    };
    const { documents, unsaved } = await boot({ handle, plugins: [plugin] });
    await documents.save();
    expect(unsaved()).toBe(true);
  });
});

describe('two saves of one document', () => {
  it('run one after the other, the second with the newest changes', async () => {
    const uploads: { file: File; done: ReturnType<typeof deferred> }[] = [];
    const { documents, handle, unsaved } = await boot({
      saveFile: (file) => {
        const done = deferred();
        uploads.push({ file, done });
        return done.promise;
      },
    });
    handle.edit();
    const first = documents.save();
    await settle();
    handle.edit();
    const second = documents.save();
    await settle();
    expect(uploads).toHaveLength(1);

    uploads[0]!.done.resolve();
    await first;
    await settle();
    expect(uploads).toHaveLength(2);
    uploads[1]!.done.resolve();
    await second;

    expect(await bytesOf(uploads[0]!.file)).toEqual([1]);
    expect(await bytesOf(uploads[1]!.file)).toEqual([2]);
    expect(unsaved()).toBe(false);
  });

  it('run one after the other when the document closed and opened again in between', async () => {
    const stored: string[] = [];
    const uploads: ReturnType<typeof deferred>[] = [];
    const { documents, handle, unsaved } = await boot({
      saveFile: async (file) => {
        const upload = deferred();
        const nth = uploads.push(upload);
        await upload.promise;
        stored.push(`${nth}: ${await bytesOf(file)}`);
      },
    });
    handle.edit();
    const older = documents.save('a');
    await settle();
    await documents.close('a');
    await documents.open(bytesInput('a'), { name: 'Contract' });
    handle.edit();
    const newer = documents.save('a');
    await settle();
    expect(uploads).toHaveLength(1); // the newer file waits for the older one

    uploads[0]!.resolve();
    await older;
    await settle();
    expect(unsaved()).toBe(true); // the older file isn't this document's save
    uploads[1]!.resolve();
    expect(await newer).toEqual({ status: 'saved' });
    expect(stored).toEqual(['1: 1', '2: 2']);
    expect(unsaved()).toBe(false);
  });

  it('don’t wait for another document’s', async () => {
    const upload = deferred();
    const saveFile: SaveFile = (_file, { documentId }) =>
      documentId === 'a' ? upload.promise : undefined;
    const { documents } = await boot({ saveFile });
    await documents.open(bytesInput('b'));

    const slow = documents.save('a');
    expect(await documents.save('b')).toEqual({ status: 'saved' });
    upload.resolve();
    expect(await slow).toEqual({ status: 'saved' });
  });
});

describe('stopping a save', () => {
  it('a signal stops one that waits for its turn, and the one after it still runs', async () => {
    const upload = deferred();
    const saveFile = vi.fn().mockReturnValueOnce(upload.promise);
    const { documents } = await boot({ saveFile });
    const first = documents.save();
    await settle();

    const cancel = new AbortController();
    const waiting = documents.save(undefined, { signal: cancel.signal });
    const last = documents.save();
    cancel.abort();
    await expect(waiting).rejects.toMatchObject({ code: 'operation-cancelled' });

    await settle();
    expect(saveFile).toHaveBeenCalledTimes(1); // the last one still waits for the first
    upload.resolve();
    await first;
    expect(await last).toEqual({ status: 'saved' });
    expect(saveFile).toHaveBeenCalledTimes(2);
  });

  it('a signal stops one whose file is being made, and nothing is saved', async () => {
    const { documents, handle, downloads } = await boot();
    handle.download.mockImplementation(() => new Promise(() => {}));
    const cancel = new AbortController();
    const saving = documents.save(undefined, { signal: cancel.signal });
    await settle();
    cancel.abort();
    await expect(saving).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(downloads).toEqual([]);
  });

  it('a signal changes nothing once saveFile has the file', async () => {
    const upload = deferred();
    const { documents, handle, unsaved } = await boot({ saveFile: () => upload.promise });
    handle.edit();
    const cancel = new AbortController();
    const saving = documents.save(undefined, { signal: cancel.signal });
    await settle();
    cancel.abort();
    upload.resolve();
    expect(await saving).toEqual({ status: 'saved' });
    expect(unsaved()).toBe(false);
  });

  it('closing the document stops one whose file is being made', async () => {
    const { documents, handle, downloads } = await boot();
    handle.download.mockImplementation(() => new Promise(() => {}));
    const saving = documents.save();
    saving.catch(() => {});
    await settle();
    await documents.close('a');
    await expect(saving).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(downloads).toEqual([]);
  });

  it('closing the document while the file is on its way lets the save end', async () => {
    const log: string[] = [];
    const upload = deferred();
    const { documents, report } = await boot({
      plugins: [logging('p', log)],
      saveFile: () => upload.promise,
    });
    const saving = documents.save();
    await settle();
    await documents.close('a');
    upload.resolve();

    expect(await saving).toEqual({ status: 'saved' });
    expect(log).toEqual(['p: before (saving)', 'p: read']);
    expect(report).not.toHaveBeenCalled();
  });
});
