import { setFlagsFromString } from 'node:v8';
import { runInNewContext } from 'node:vm';

import {
  LOCAL_ENGINE_BRAND,
  type DocumentHandle,
  type Engine,
} from '@embedpdf/engine-core/runtime';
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

/** A reference that doesn't keep its object in memory (`WeakRef`, newer than the compiled `lib`). */
const weakly = (target: object): { deref(): object | undefined } =>
  new (
    globalThis as unknown as {
      WeakRef: new (target: object) => { deref(): object | undefined };
    }
  ).WeakRef(target);

/** Wait until nothing holds the object any more. */
const isFreed = async (target: { deref(): object | undefined }) => {
  setFlagsFromString('--expose-gc');
  const collectGarbage = runInNewContext('gc') as () => void;
  await vi.waitFor(() => {
    collectGarbage();
    expect(target.deref() === undefined).toBe(true);
  });
};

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

describe('closing the one that waits just as the other close ends', () => {
  it('never opens it, and leaves the id free', async () => {
    const { engine, log } = strictEngine();
    const { documents } = boot(engine);
    await documents.open(bytesInput('a'));

    const closing = documents.close('a');
    const reopened = documents.open(bytesInput('a'));
    reopened.catch(() => {});
    await closing;
    await documents.close('a');

    await expect(reopened).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(log).toEqual(['open a', 'close a']);
    await documents.open(bytesInput('a'));
    expect(tabs(documents)).toEqual(['a ready']);
  });

  it('shows no password prompt for one whose id only the engine knows', async () => {
    const slow = gate();
    const handles = [
      { ...makeHandle('a'), close: () => slow.promise },
      { ...makeHandle('a'), security: { passwordPrompt: { state: 'required', incorrect: false } } },
    ];
    const { documents } = boot({
      open: () => Promise.resolve(handles.shift()),
      destroy: () => Promise.resolve(),
    } as unknown as Engine);
    await documents.open(bytesInput('a'));

    const closing = documents.close('a');
    const reopened = documents.open({ kind: 'bytes', bytes: new Uint8Array() });
    reopened.catch(() => {});
    await settle();
    expect(tabs(documents)).toEqual(['a loading']);
    slow.open();
    await closing;
    await documents.close('a');

    await expect(reopened).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(documents.has('a')).toBe(false);
  });
});

describe('a closed document whose id another one has', () => {
  /** An engine that gives these handles in turn. */
  const engineOf = (...handles: unknown[]) =>
    ({
      open: () => Promise.resolve(handles.shift()),
      destroy: () => Promise.resolve(),
    }) as unknown as Engine;

  /** A handle whose grant asks for a passphrase, and checks it for as long as `checked` takes. */
  const grantHandle = (checked: Promise<void>) => ({
    ...makeHandle('a'),
    grant: {
      openRequest: { kind: 'passphrase', passphraseProvided: true },
      identityRequest: null,
      resume: () => checked,
      onIdentityRequested: () => () => {},
      onOpenRequested: () => () => {},
    },
  });

  it('never answers its own open() with the new one', async () => {
    const { documents } = boot(strictEngine().engine);
    let reopened: Promise<unknown> | undefined;
    const stop = documents.onOpened(() => {
      stop();
      void documents.close('a');
      reopened = documents.open(bytesInput('a'), { name: 'second' });
    });

    await expect(documents.open(bytesInput('a'))).rejects.toMatchObject({
      code: 'instance-closed',
    });
    await expect(reopened).resolves.toMatchObject({ document: { name: 'second' } });
  });

  it('never answers its own retry() with the new one', async () => {
    const check = gate();
    const { documents } = boot(engineOf(grantHandle(check.promise), makeHandle('a')));
    await documents.open(bytesInput('a'));

    const retried = documents.retry('a', { passphrase: 'x' });
    void documents.close('a');
    const reopened = documents.open(bytesInput('a'));
    check.open();
    await expect(retried).rejects.toMatchObject({ code: 'instance-closed' });
    await reopened;
  });

  it('shows no late passphrase request on the new one', async () => {
    let refuse!: (error: Error) => void;
    const checked = new Promise<void>((_, reject) => (refuse = reject));
    const { documents } = boot(engineOf(grantHandle(checked), makeHandle('a')));
    await documents.open(bytesInput('a'));

    const retried = documents.retry('a', { passphrase: 'x' });
    await documents.close('a');
    await documents.open(bytesInput('a'));
    refuse(new Error('wrong passphrase'));
    await expect(retried).rejects.toThrow('wrong passphrase');
    expect(documents.get('a')?.openRequest).toBeUndefined();
  });

  it('leaves the new one its unsaved changes when a late download ends', async () => {
    const read = gate();
    const localHandle = () =>
      Object.assign(
        makeHandle('a') as DocumentHandle & { events: { emit(event: unknown): void } },
        {
          [LOCAL_ENGINE_BRAND]: true,
          sync: { order: null },
          download: () => read.promise.then(() => new Uint8Array([1])),
        },
      );
    const second = localHandle();
    const { documents } = boot(engineOf(localHandle(), second));
    await documents.open(bytesInput('a'));

    const downloaded = documents.download('a');
    downloaded.catch(() => {});
    await settle();
    await documents.close('a');
    await documents.open(bytesInput('a'));
    second.events.emit({ type: 'metadata.updated', origin: { kind: 'local' } });
    expect(documents.get('a')?.hasUnsavedChanges).toBe(true);
    read.open();
    await downloaded.catch(() => {});
    expect(documents.get('a')?.hasUnsavedChanges).toBe(true);
  });

  it('is freed from memory while the new one is open', async () => {
    const { documents } = boot(strictEngine().engine);
    // In a function of its own, so nothing in this test holds the bytes.
    const openLarge = async () => {
      const input = { ...bytesInput('a'), bytes: new Uint8Array(1_000_000) };
      await documents.open(input);
      return weakly(input.bytes);
    };
    const bytes = await openLarge();

    void documents.close('a');
    await documents.open(bytesInput('a'));
    await isFreed(bytes);
    expect(tabs(documents)).toEqual(['a ready']);
  });
});

describe('a URL opened under the id of a document that is still closing', () => {
  /** Closes `a` and opens a URL as `a`, whose first download fails when `download` opens. */
  const replaceWithUrl = async (slowClose?: Promise<void>) => {
    const download = gate();
    const answers = [
      () => download.promise.then(() => new Response(null, { status: 403 })),
      async () => new Response('%PDF-1.7'),
    ];
    const { documents } = createKernel({
      engine: strictEngine({ slowClose }).engine,
      plugins: [],
      fetch: () => answers.shift()!(),
    });
    const input = { ...bytesInput('a'), bytes: new Uint8Array(1_000_000) };
    await documents.open(input);
    const closing = documents.close('a');
    const reopened = documents.open({ kind: 'url', id: 'a', url: '/a.pdf' });
    reopened.catch(() => {});
    return { documents, download, closing, reopened, bytes: weakly(input.bytes) };
  };

  it('frees the closed document while the download still runs', async () => {
    const { documents, download, closing, reopened, bytes } = await replaceWithUrl();
    await closing;
    await isFreed(bytes);
    expect(tabs(documents)).toEqual(['a loading']);
    download.open();
    await expect(reopened).rejects.toMatchObject({ code: 'permission-denied' });
    expect(tabs(documents)).toEqual(['a error']);
  });

  it('shows a failed download when the old one has closed, so a retry can open', async () => {
    const slow = gate();
    const { documents, download, reopened } = await replaceWithUrl(slow.promise);
    download.open();
    await settle();
    expect(tabs(documents)).toEqual(['a loading']);
    slow.open();
    await expect(reopened).rejects.toMatchObject({ code: 'permission-denied' });
    await documents.retry('a');
    expect(tabs(documents)).toEqual(['a ready']);
  });

  it('cancels at once when it is closed after its download failed', async () => {
    const slow = gate();
    const { documents, download, closing, reopened } = await replaceWithUrl(slow.promise);
    download.open();
    await settle();

    let closed = false;
    const close = documents.close('a').then(() => (closed = true));
    await expect(reopened).rejects.toMatchObject({ code: 'operation-cancelled' });
    expect(closed).toBe(false);
    slow.open();
    await Promise.all([closing, close]);
    expect(tabs(documents)).toEqual([]);
  });
});

describe('a retry that was cancelled before it began', () => {
  it('leaves the failed document its tab and its id', async () => {
    const { engine } = strictEngine({ opens: [() => Promise.reject(new Error('not a PDF'))] });
    const { documents } = boot(engine);
    await documents.open(bytesInput('a')).catch(() => {});

    await expect(documents.retry('a', { signal: AbortSignal.abort() })).rejects.toMatchObject({
      code: 'operation-cancelled',
    });
    await expect(documents.open(async () => bytesInput('a'))).rejects.toMatchObject({
      code: 'conflict',
    });
    expect(documents.get('a')?.status).toBe('error');
    expect(documents.getOrder().filter((id) => id === 'a')).toEqual(['a']);
    await documents.retry('a');
    expect(documents.get('a')?.status).toBe('ready');
    await documents.close('a');
    expect(documents.has('a')).toBe(false);
  });
});
