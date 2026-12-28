import { describe, expect, it, vi } from 'vitest';
import { createKernel } from '../src/kernel';
import { bytesInput, immediateEngine, makeHandle, page } from './helpers';
import type { DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';

/** The documents capability's lifecycle events and verbs. */
describe('documents · lifecycle events', () => {
  it('emits opened, activeChanged, pagesChanged and closed in order', async () => {
    const handle = makeHandle('a', [page(1, 0), page(2, 1)]);
    const kernel = createKernel({
      engine: immediateEngine({ a: handle, b: makeHandle('b') }),
      plugins: [],
    });
    await kernel.start();
    const log: string[] = [];
    const { documents } = kernel;
    documents.onOpened((event) => log.push(`opened:${event.documentId}:${event.info.pageCount}`));
    documents.onActiveChanged((event) =>
      log.push(`active:${event.previousDocumentId}->${event.documentId}`),
    );
    documents.onPagesChanged((event) =>
      log.push(`pages:${event.documentId}:${event.pagesSequence}:${event.pages.length}`),
    );
    documents.onClosed((event) => log.push(`closed:${event.documentId}`));

    await documents.open(bytesInput('a'));
    await documents.open(bytesInput('b'));
    (handle.events as unknown as { emit(error: unknown): void }).emit({
      type: 'pages.rotated',
      layout: { pageCount: 2, labels: [], pages: [page(1, 0), { ...page(2, 1), rotation: 90 }] },
    });
    documents.setActive('a');
    await documents.close('a');

    expect(log).toEqual([
      'active:null->a',
      'opened:a:2',
      'active:a->b',
      'opened:b:1',
      'pages:a:1:2',
      'active:b->a',
      'active:a->b', // closing the active tab selects the neighbour before the closed event
      'closed:a',
    ]);
    expect(documents.getActive()?.id).toBe('b');
    await kernel.destroy();
  });

  it('projects a failed open as DocumentInfo.error with the plugin vocabulary, and retry() re-runs it', async () => {
    let attempts = 0;
    const engine = {
      open: () =>
        ++attempts === 1
          ? Promise.reject(new Error('network down'))
          : Promise.resolve(makeHandle('a')),
      destroy: () => Promise.resolve(),
    } as unknown as Engine;
    const kernel = createKernel({ engine, plugins: [] });
    await kernel.start();
    const failed = vi.fn();
    kernel.documents.onOpenFailed(failed);
    await expect(kernel.documents.open(bytesInput('a'))).rejects.toThrow('network down');
    expect(kernel.documents.get('a')).toMatchObject({
      status: 'error',
      error: { code: 'operation-failed', message: 'network down' },
    });
    expect(failed).toHaveBeenCalledTimes(1);

    await expect(kernel.documents.retry('a')).resolves.toMatchObject({
      document: { id: 'a', status: 'ready' },
    });
    expect(kernel.documents.get('a')?.status).toBe('ready');
    await expect(kernel.documents.retry('a')).rejects.toMatchObject({ code: 'invalid-input' });
    await kernel.destroy();
  });

  it('retry() opens a failed document in its own tab: its place, and the active one stays', async () => {
    let attempts = 0;
    const engine = {
      open: (input: { id?: string }) =>
        input.id === 'b' && ++attempts === 1
          ? Promise.reject(new Error('network down'))
          : Promise.resolve(makeHandle(input.id ?? 'x')),
      destroy: () => Promise.resolve(),
    } as unknown as Engine;
    const kernel = createKernel({ engine, plugins: [] });
    await kernel.start();
    const { documents } = kernel;
    documents.openAll([
      { source: bytesInput('a') },
      { source: bytesInput('b') },
      { source: bytesInput('c') },
    ]);
    await vi.waitFor(() => expect(documents.get('c')?.status).toBe('ready'));
    expect(documents.get('b')?.status).toBe('error');
    documents.setActive('c');
    const log: string[] = [];
    documents.onActiveChanged((event) => log.push(`active:${event.documentId}`));
    documents.onClosed((event) => log.push(`closed:${event.documentId}`));

    const retried = documents.retry('b');
    await Promise.resolve();
    expect(documents.getOrder()).toEqual(['a', 'b', 'c']);
    expect(documents.get('b')?.status).toBe('loading');
    await expect(retried).resolves.toMatchObject({ document: { id: 'b', status: 'ready' } });
    expect(documents.getOrder()).toEqual(['a', 'b', 'c']);
    expect(documents.getActiveId()).toBe('c');
    // The tab never closed, and nothing switched.
    expect(log).toEqual([]);
    await kernel.destroy();
  });

  it('rename, setOrder, getOrder, getCount and a reference-stable list', async () => {
    const kernel = createKernel({ engine: immediateEngine(), plugins: [] });
    await kernel.start();
    const { documents } = kernel;
    await documents.open(bytesInput('a'));
    await documents.open(bytesInput('b'));
    const before = documents.list();
    expect(documents.list()).toBe(before); // memoised
    documents.rename('a', 'Alpha');
    expect(documents.get('a')?.name).toBe('Alpha');
    expect(documents.list()).not.toBe(before);
    expect(documents.getCount()).toBe(2);
    documents.setOrder(['b', 'a']);
    expect(documents.getOrder()).toEqual(['b', 'a']);
    expect(() => documents.setOrder(['b'])).toThrow(/permutation/);
    await kernel.destroy();
  });

  it('openAll returns the reserved ids', async () => {
    const kernel = createKernel({ engine: immediateEngine(), plugins: [] });
    await kernel.start();
    const ids = kernel.documents.openAll([
      { source: bytesInput('x') },
      { source: bytesInput('y'), active: true },
    ]);
    expect(ids).toEqual(['x', 'y']);
    await new Promise((resolve) => setTimeout(resolve, 0));
    expect(kernel.documents.getActiveId()).toBe('y');
    await kernel.destroy();
  });

  it('emits locked when a document parks on a password', async () => {
    const lockedHandle = {
      ...makeHandle('l'),
      security: { passwordPrompt: { state: 'required', incorrect: false }, allows: () => true },
    } as unknown as DocumentHandle;
    const kernel = createKernel({ engine: immediateEngine({ l: lockedHandle }), plugins: [] });
    await kernel.start();
    const locked = vi.fn();
    kernel.documents.onLocked(locked);
    await kernel.documents.open(bytesInput('l'));
    expect(locked).toHaveBeenCalledWith({ documentId: 'l', passwordProvided: false });
    expect(kernel.documents.get('l')?.status).toBe('locked');
    await kernel.destroy();
  });
});

const start = async (engine: Engine) => {
  const kernel = createKernel({ engine, plugins: [] });
  await kernel.start();
  return kernel;
};

/**
 * A tab opens under a temporary id when its source is a function or names no id. `onIdChanged`
 * says when it gets its own, before anything else hears of it.
 */
describe('documents · onIdChanged', () => {
  const noId = { kind: 'bytes' as const, bytes: new Uint8Array() };

  /** An engine whose first `failures` opens fail; the rest open 'doc', or the id asked for. */
  const failingEngine = (failures: number, handle?: DocumentHandle) => {
    let attempts = 0;
    return {
      open: (input: { id?: string }) =>
        ++attempts <= failures
          ? Promise.reject(new Error('network down'))
          : Promise.resolve(handle ?? makeHandle(input.id ?? 'doc')),
      destroy: () => Promise.resolve(),
    } as unknown as Engine;
  };

  it.each([
    ['a function', () => bytesInput('doc')],
    ['a source without an id', noId],
  ])('says the id a tab gets while it opens, for %s', async (_kind, source) => {
    const kernel = await start(immediateEngine());
    const { documents } = kernel;
    const changed = vi.fn();
    documents.onIdChanged(changed);
    const [temporaryId] = documents.openAll([{ source }]);
    await vi.waitFor(() => expect(documents.get('doc')?.status).toBe('ready'));
    expect(changed.mock.calls).toEqual([[{ documentId: 'doc', previousDocumentId: temporaryId }]]);
    await kernel.destroy();
  });

  it('says the id a failed tab gets when a retry opens it', async () => {
    const kernel = await start(failingEngine(1));
    const { documents } = kernel;
    const changed = vi.fn();
    documents.onIdChanged(changed);
    const [temporaryId] = documents.openAll([{ source: noId }]);
    await vi.waitFor(() => expect(documents.get(temporaryId)?.status).toBe('error'));
    expect(changed).not.toHaveBeenCalled();

    await documents.retry(temporaryId);
    expect(changed.mock.calls).toEqual([[{ documentId: 'doc', previousDocumentId: temporaryId }]]);
    await kernel.destroy();
  });

  it('stays quiet for a source with an id, a retry included', async () => {
    const kernel = await start(failingEngine(1));
    const { documents } = kernel;
    const changed = vi.fn();
    documents.onIdChanged(changed);
    await expect(documents.open(bytesInput('a'))).rejects.toThrow('network down');
    await documents.retry('a');
    await documents.open(bytesInput('b'));
    expect(changed).not.toHaveBeenCalled();
    await kernel.destroy();
  });

  it.each([
    ['an open', 0],
    ['a retry', 1],
  ])('comes before the store’s subscribers and onActiveChanged, on %s', async (_kind, failures) => {
    const kernel = await start(failingEngine(failures));
    const { documents } = kernel;
    const [temporaryId] = documents.openAll([{ source: noId }]);
    if (failures > 0) {
      await vi.waitFor(() => expect(documents.get(temporaryId)?.status).toBe('error'));
    }
    const log: string[] = [];
    documents.onIdChanged(({ documentId, previousDocumentId }) => {
      // The documents answer to the new id already, and no more to the one before.
      const status = documents.get(documentId)?.status;
      log.push(`id: ${status}, before: ${documents.get(previousDocumentId)}`);
      log.push(`order: ${documents.getOrder()}, active: ${documents.getActiveId()}`);
    });
    const stop = kernel.subscribe(() => {
      if (!documents.has('doc')) return;
      log.push('subscriber');
      stop();
    });
    documents.onActiveChanged(({ documentId, previousDocumentId }) =>
      log.push(`active: ${previousDocumentId} -> ${documentId}`),
    );

    if (failures > 0) await documents.retry(temporaryId);
    else await vi.waitFor(() => expect(documents.get('doc')?.status).toBe('ready'));
    expect(log).toEqual([
      'id: loading, before: null',
      'order: doc, active: doc',
      'subscriber',
      `active: ${temporaryId} -> doc`,
    ]);
    await kernel.destroy();
  });

  it('lets a listener close the document, a locked one too', async () => {
    const locked = {
      ...makeHandle('doc'),
      security: { passwordPrompt: { state: 'required', incorrect: false }, allows: () => true },
    } as unknown as DocumentHandle;
    const kernel = await start(failingEngine(0, locked));
    const { documents } = kernel;
    documents.onIdChanged(({ documentId }) => void documents.close(documentId));
    await expect(documents.open(noId)).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(documents.list()).toEqual([]);
    await kernel.destroy();
  });

  it('says once which document is active when a listener selects the document', async () => {
    const kernel = await start(immediateEngine());
    const { documents } = kernel;
    await documents.open(bytesInput('other'));
    const log: string[] = [];
    documents.onIdChanged(({ documentId }) => {
      log.push('id');
      documents.setActive(documentId);
    });
    const stop = kernel.subscribe(() => {
      if (!documents.has('doc')) return;
      log.push('subscriber');
      stop();
    });
    documents.onActiveChanged(({ previousDocumentId, documentId }) =>
      log.push(`active: ${previousDocumentId} -> ${documentId}`),
    );

    await documents.open(noId, { activate: false });
    expect(log).toEqual(['id', 'subscriber', 'active: other -> doc']);
    await kernel.destroy();
  });
});

describe('documents · onActiveChanged', () => {
  it('fires once, after every subscriber has read, when a subscriber selects another tab', async () => {
    const kernel = await start(immediateEngine());
    const { documents } = kernel;
    for (const id of ['a', 'b', 'c']) await documents.open(bytesInput(id));
    const log: string[] = [];
    const stops = [
      kernel.subscribe(() => {
        if (documents.getActiveId() === 'a') documents.setActive('b');
      }),
      kernel.subscribe(() => log.push(`read: ${documents.getActiveId()}`)),
      documents.onActiveChanged(({ previousDocumentId, documentId }) =>
        log.push(`active: ${previousDocumentId} -> ${documentId}`),
      ),
    ];

    documents.setActive('a');
    expect(log.at(-1)).toBe('active: c -> b');
    expect(log.filter((entry) => entry.startsWith('active'))).toHaveLength(1);
    for (const stop of stops) stop();
    await kernel.destroy();
  });

  it('stays quiet when a subscriber selects the active document again', async () => {
    const kernel = await start(immediateEngine());
    const { documents } = kernel;
    for (const id of ['a', 'b']) await documents.open(bytesInput(id));
    const changes: (string | null)[] = [];
    documents.onActiveChanged(({ documentId }) => changes.push(documentId));
    const stop = kernel.subscribe(() => {
      if (documents.getActiveId() === 'a') documents.setActive('b');
    });

    documents.setActive('a');
    expect(documents.getActiveId()).toBe('b');
    expect(changes).toEqual([]);
    stop();
    await kernel.destroy();
  });
});
