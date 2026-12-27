import type { DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { bytesInput, makeHandle, settle } from './helpers';
import { createKernel } from '../src/kernel';

/**
 * A document opened under the id of one that is still closing: its tab is there at once, and
 * the engine opens it when the close has finished. Only an open document keeps its id.
 */

const gate = () => {
  let open!: () => void;
  const promise = new Promise<void>((resolve) => (open = resolve));
  return { promise, open };
};

/**
 * An engine that refuses an id until its document has closed, as the real one does. `slowClose`
 * holds every close; `opens` answers the opens in turn (`undefined`: at once).
 */
function strictEngine(
  options: {
    slowClose?: Promise<void>;
    opens?: (((handle: DocumentHandle) => Promise<DocumentHandle>) | undefined)[];
  } = {},
) {
  const inUse = new Set<string>();
  const log: string[] = [];
  const opens = [...(options.opens ?? [])];
  const engine = {
    canOpenFiles: true,
    open: (input: { id?: string }) => {
      const id = input.id ?? 'engine-id';
      if (inUse.has(id)) return Promise.reject(new Error(`the engine still has "${id}"`));
      log.push(`open ${id}`);
      const handle = {
        ...makeHandle(id),
        close: async () => {
          await options.slowClose;
          inUse.delete(id);
          log.push(`close ${id}`);
        },
      } as DocumentHandle;
      const answer = opens.shift();
      if (answer) return answer(handle);
      inUse.add(id);
      return Promise.resolve(handle);
    },
    destroy: () => Promise.resolve(),
  } as unknown as Engine;
  return { engine, log };
}

const boot = (engine: Engine) => {
  const report = vi.fn();
  const kernel = createKernel({ engine, plugins: [], report });
  return { kernel, documents: kernel.documents, report };
};

const tabs = (documents: ReturnType<typeof boot>['documents']) =>
  documents.list().map(({ id, status }) => `${id} ${status}`);

describe('opening the id of a document that is closing', () => {
  const states = {
    ready: {
      opens: [],
      reach: (opening: Promise<unknown>) => opening,
    },
    loading: {
      opens: [() => new Promise<DocumentHandle>(() => {})],
      reach: () => settle(),
    },
    failed: {
      opens: [() => Promise.reject(new Error('not a PDF'))],
      reach: (opening: Promise<unknown>) => opening.catch(() => {}),
    },
  };

  for (const [status, { opens, reach }] of Object.entries(states)) {
    it(`opens it after a ${status} document, without waiting for its close`, async () => {
      const { engine } = strictEngine({ opens });
      const { documents, report } = boot(engine);
      const first = documents.open(bytesInput('a'));
      first.catch(() => {});
      await reach(first);
      expect(tabs(documents)).toEqual([`a ${status === 'failed' ? 'error' : status}`]);

      const closing = documents.close('a');
      const reopened = documents.open(bytesInput('a'));
      expect(tabs(documents)).toEqual(['a loading']);

      await expect(reopened).resolves.toMatchObject({ document: { id: 'a', status: 'ready' } });
      await closing;
      expect(tabs(documents)).toEqual(['a ready']);
      expect(report).not.toHaveBeenCalled();
    });

    it(`opens it after a ${status} document whose close was awaited`, async () => {
      const { engine } = strictEngine({ opens });
      const { documents } = boot(engine);
      const first = documents.open(bytesInput('a'));
      first.catch(() => {});
      await reach(first);

      await documents.close('a');
      await documents.open(bytesInput('a'));
      expect(tabs(documents)).toEqual(['a ready']);
    });
  }

  it('gives it its tab at once, and asks the engine when the close has finished', async () => {
    const slow = gate();
    const { engine, log } = strictEngine({ slowClose: slow.promise });
    const { documents } = boot(engine);
    const events: string[] = [];
    documents.onClosed(({ documentId }) => events.push(`closed ${documentId}`));
    documents.onOpened(({ documentId }) => events.push(`opened ${documentId}`));
    await documents.open(bytesInput('a'));
    await documents.open(bytesInput('b'));

    void documents.close('a');
    const reopened = documents.open(bytesInput('a'));
    await settle();
    expect(tabs(documents)).toEqual(['b ready', 'a loading']);
    expect(documents.getActiveId()).toBe('a');
    expect(log).toEqual(['open a', 'open b']);

    slow.open();
    await reopened;
    expect(log).toEqual(['open a', 'open b', 'close a', 'open a']);
    expect(events).toEqual(['opened a', 'opened b', 'closed a', 'opened a']);
  });

  it('opens one whose id its source gives', async () => {
    const { engine } = strictEngine();
    const { documents } = boot(engine);
    await documents.open(bytesInput('a'));

    void documents.close('a');
    await documents.open(async () => bytesInput('a'));
    expect(tabs(documents)).toEqual(['a ready']);
  });

  it('opens one whose id only the engine knows', async () => {
    const slow = gate();
    const handles = [makeHandle('a'), makeHandle('a')];
    handles[0]!.close = (() => slow.promise) as DocumentHandle['close'];
    const { documents } = boot({
      canOpenFiles: true,
      open: () => Promise.resolve(handles.shift()),
      destroy: () => Promise.resolve(),
    } as unknown as Engine);
    const source = { kind: 'bytes' as const, bytes: new Uint8Array() };
    await documents.open(source);

    void documents.close('a');
    const reopened = documents.open(source);
    await settle();
    expect(tabs(documents)).toEqual(['a loading']);
    slow.open();
    await reopened;
    expect(tabs(documents)).toEqual(['a ready']);
  });

  it('openAll() opens it too', async () => {
    const { engine } = strictEngine();
    const { documents } = boot(engine);
    await documents.open(bytesInput('a'));

    void documents.close('a');
    expect(documents.openAll([{ source: bytesInput('a') }])).toEqual(['a']);
    await vi.waitFor(() => expect(tabs(documents)).toEqual(['a ready']));
  });

  it('refuses a second one with conflict: the first has the id', async () => {
    const slow = gate();
    const { engine } = strictEngine({ slowClose: slow.promise });
    const { documents } = boot(engine);
    await documents.open(bytesInput('a'));

    void documents.close('a');
    const reopened = documents.open(bytesInput('a'));
    await expect(documents.open(bytesInput('a'))).rejects.toMatchObject({ code: 'conflict' });
    slow.open();
    await reopened;
    expect(tabs(documents)).toEqual(['a ready']);
  });
});

describe('closing the one that waits', () => {
  it('cancels it at once, and resolves when both have closed', async () => {
    const slow = gate();
    const { engine, log } = strictEngine({ slowClose: slow.promise });
    const { documents } = boot(engine);
    await documents.open(bytesInput('a'));

    void documents.close('a');
    const reopened = documents.open(bytesInput('a'));
    let closed = false;
    const closing = documents.close('a').then(() => (closed = true));
    expect(tabs(documents)).toEqual([]);
    await expect(reopened).rejects.toMatchObject({ code: 'operation-cancelled' });
    await settle();
    expect(closed).toBe(false);

    slow.open();
    await closing;
    expect(log).toEqual(['open a', 'close a']);
  });

  it('leaves the id to the next one', async () => {
    const slow = gate();
    const { engine, log } = strictEngine({ slowClose: slow.promise });
    const { documents } = boot(engine);
    await documents.open(bytesInput('a'));

    void documents.close('a');
    const second = documents.open(bytesInput('a'));
    second.catch(() => {});
    void documents.close('a');
    const third = documents.open(bytesInput('a'));
    slow.open();
    await third;
    expect(tabs(documents)).toEqual(['a ready']);
    expect(log).toEqual(['open a', 'close a', 'open a']);
  });

  it('destroy() waits for the close too, and never opens it', async () => {
    const slow = gate();
    const { engine, log } = strictEngine({ slowClose: slow.promise });
    const { kernel, documents } = boot(engine);
    await documents.open(bytesInput('a'));

    void documents.close('a');
    const reopened = documents.open(bytesInput('a'));
    reopened.catch(() => {});
    const destroyed = kernel.destroy();
    await settle();
    expect(kernel.getStatus()).toBe('destroying');
    slow.open();
    await destroyed;
    await expect(reopened).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(log).toEqual(['open a', 'close a']);
  });
});
