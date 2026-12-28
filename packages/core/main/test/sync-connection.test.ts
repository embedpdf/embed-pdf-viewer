import type {
  ChangeResult,
  DocumentHandle,
  SyncChange,
  SyncChangeHandler,
  SyncPendingHandler,
  SyncSnapshot,
} from '@embedpdf/engine-core/runtime';
import { LOCAL_ENGINE_BRAND } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { isPluginError } from '../src/errors';
import { createCapabilityToken } from '../src/index';
import { createKernel } from '../src/kernel';
import { clientSync, serverSync } from '../src/sync-connection';
import { manualClock } from '../src/testing';
import type { AnyPlugin, PluginContext } from '../src/types';
import { bytesInput, immediateEngine, makeHandle } from './helpers';

/**
 * A document opened with a sync connection: the kernel calls `connect` once with the engine's
 * `doc.sync`, and before the document closes it finishes the edits already made and waits for
 * what the app's handlers returned.
 */

const CHANGE = { records: [] } as unknown as SyncChange;
const SNAPSHOT = { records: [] } as unknown as SyncSnapshot;

/** A local engine's document that tracks records, and the writes a test makes in it. */
function syncedDocument(id: string, order: 'client' | 'server' = 'client') {
  const changeHandlers = new Set<SyncChangeHandler>();
  const pendingHandlers = new Set<SyncPendingHandler>();
  const refusal = new Error('the engine refused the records');
  const lookups = {
    snapshot: vi.fn(async () => SNAPSHOT),
    keyOf: vi.fn(async () => null),
    refOf: vi.fn(async () => null),
    apply: vi.fn(async () => Promise.reject(refusal)),
  };
  const sync =
    order === 'client'
      ? {
          order,
          ...lookups,
          onChange: (handler: SyncChangeHandler) => {
            changeHandlers.add(handler);
            return () => void changeHandlers.delete(handler);
          },
        }
      : {
          order,
          recovery: null,
          ...lookups,
          onPending: (handler: SyncPendingHandler) => {
            pendingHandlers.add(handler);
            return () => void pendingHandlers.delete(handler);
          },
          pending: vi.fn(async () => []),
          answer: vi.fn(async () => 'settled' as const),
        };
  const close = vi.fn(async () => {});
  const handle = Object.assign(makeHandle(id), { [LOCAL_ENGINE_BRAND]: true, sync, close });
  return {
    handle: handle as DocumentHandle,
    close,
    refusal,
    /** The engine hands a local write's records to the handlers listening. */
    write: () => {
      for (const handler of [...changeHandlers]) void handler(CHANGE);
    },
    /** The engine says a submission is pending. */
    hint: () => {
      for (const handler of [...pendingHandlers]) void handler();
    },
    listening: () => changeHandlers.size + pendingHandlers.size,
  };
}

interface HolderApi {
  readonly created: true;
}
const holderToken = createCapabilityToken<HolderApi>('holder');

/** A document plugin that holds an edit back until it is asked to finish, as typed text is. */
function holderPlugin(log: string[], finish: () => Promise<void> | void = () => {}): AnyPlugin {
  return {
    id: 'holder',
    scope: 'document',
    token: holderToken,
    create: (ctx: PluginContext<unknown>) => {
      log.push('plugin created');
      ctx.onSettle(async () => {
        log.push('plugin finishes');
        await finish();
      });
      ctx.cleanup(() => void log.push('plugin torn down'));
      return { api: { created: true } satisfies HolderApi };
    },
  };
}

/** A promise with its settle functions, for work the test finishes by hand. */
function deferred<Value = void>() {
  let resolve!: (value: Value) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<Value>((settle, fail) => {
    resolve = settle;
    reject = fail;
  });
  return { promise, resolve, reject };
}

const tick = () => new Promise((resolve) => setTimeout(resolve, 0));

function boot(
  handles: Record<string, DocumentHandle>,
  plugins: AnyPlugin[] = [],
  clock = manualClock(),
) {
  const reported: unknown[] = [];
  const engine = immediateEngine(handles);
  const open = vi.spyOn(engine, 'open');
  const kernel = createKernel({
    engine,
    plugins,
    clock: clock.clock,
    report: (error) => void reported.push(error),
  });
  return { kernel, open, reported, clock };
}

/** What the kernel reported, as `code: message` lines. */
const linesOf = (reported: unknown[]) =>
  reported.map((error) =>
    isPluginError(error) ? `${error.code}: ${error.message}` : String(error),
  );

describe('initial annotation sync', () => {
  it('keeps the tab loading and its plugins unavailable until the initial changes arrive', async () => {
    const log: string[] = [];
    const document = syncedDocument('a');
    const { kernel, clock } = boot({ a: document.handle }, [holderPlugin(log)]);
    const ready = deferred();
    const cleanup = vi.fn();
    const opened = vi.fn();
    kernel.documents.onOpened(opened);
    const opening = kernel.documents.open(bytesInput('a'), {
      sync: clientSync(async ({ sync }) => {
        sync.onChange(() => void log.push('write'));
        await ready.promise;
        return cleanup;
      }),
    });
    await tick();
    clock.advance(180_000);
    expect(kernel.documents.get('a')?.status).toBe('loading');
    expect(kernel.tryCapability(holderToken, 'a')).toBeNull();
    expect(() => kernel.capability(holderToken, 'a')).toThrow('loading');
    expect(document.listening()).toBe(1);
    expect(opened).not.toHaveBeenCalled();
    expect(log).toEqual([]);

    ready.resolve();
    await opening;
    expect(opened).toHaveBeenCalledTimes(1);
    expect(kernel.documents.get('a')?.status).toBe('ready');
    document.write();
    expect(log).toEqual(['plugin created', 'write']);
    expect(cleanup).not.toHaveBeenCalled();
    await kernel.destroy();
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it.each(['client', 'server'] as const)(
    'delivers the first edit to a %s handler registered after an await',
    async (order) => {
      const document = syncedDocument('a', order);
      const { kernel } = boot({ a: document.handle });
      const joined = deferred();
      const send = vi.fn();
      const edit = order === 'client' ? document.write : document.hint;
      kernel.documents.onOpened(edit);
      const connection =
        order === 'client'
          ? clientSync(async ({ sync }) => {
              await joined.promise;
              return sync.onChange(send);
            })
          : serverSync(async ({ sync }) => {
              await joined.promise;
              return sync.onPending(send);
            });

      const opening = kernel.documents.open(bytesInput('a'), { sync: connection });
      await tick();
      expect(kernel.documents.get('a')?.status).toBe('loading');
      expect(document.listening()).toBe(0);
      joined.resolve();
      await opening;
      expect(send).toHaveBeenCalledTimes(1);
      edit();
      expect(send).toHaveBeenCalledTimes(2);
      await kernel.destroy();
      expect(document.listening()).toBe(0);
    },
  );

  it('rejects an invalid JavaScript callback result during open', async () => {
    const document = syncedDocument('a');
    const { kernel, reported } = boot({ a: document.handle });
    const opening = kernel.documents.open(bytesInput('a'), {
      // @ts-expect-error A connection can return only a cleanup function or nothing.
      sync: clientSync(async () => ({ ready: Promise.resolve(), cleanup: vi.fn() })),
    });
    await expect(opening).rejects.toMatchObject({
      code: 'operation-failed',
      cause: expect.objectContaining({ message: expect.stringContaining('cleanup function') }),
    });
    expect(kernel.documents.get('a')?.status).toBe('error');
    await kernel.destroy();
    expect(reported).toEqual([]);
  });

  it('keeps the other tab responsive while a server connection waits after a burst', async () => {
    const document = syncedDocument('a', 'server');
    const { kernel } = boot({ a: document.handle });
    const ready = deferred();
    const pending = vi.fn();
    const opening = kernel.documents.open(bytesInput('a'), {
      sync: serverSync(({ sync }) => {
        sync.onPending(pending);
        return ready.promise;
      }),
    });
    await tick();
    document.hint();
    expect(pending).toHaveBeenCalledTimes(1);
    const { emit } = document.handle.events as unknown as { emit(event: unknown): void };
    for (const index of [0, 1]) {
      emit({
        type: 'annotations.created',
        origin: { kind: 'remote', transaction: { id: 'batch', count: 2, index } },
      });
    }
    const listener = vi.fn();
    kernel.subscribe(listener);
    await kernel.documents.open(bytesInput('b'));
    expect(listener).toHaveBeenCalled();
    expect(kernel.documents.get('a')?.status).toBe('loading');
    ready.resolve();
    await opening;
    expect(kernel.documents.get('a')?.hasUnsavedChanges).toBe(true);
    expect(kernel.documents.getActive()?.id).toBe('b');
    await kernel.destroy();
  });

  it('rolls back an initial sync failure and starts a fresh connection on retry', async () => {
    const document = syncedDocument('a');
    const { kernel } = boot({ a: document.handle });
    const signals: AbortSignal[] = [];
    const cleanup = vi.fn();
    const failed = vi.fn();
    kernel.documents.onOpenFailed(failed);
    // An app's network timeout may look like cancellation even when the tab is still open.
    const cause = Object.assign(new Error('fetch failed'), { name: 'AbortError' });
    const opening = kernel.documents.open(bytesInput('a'), {
      sync: clientSync(({ sync, signal }) => {
        signals.push(signal);
        sync.onChange(() => {});
        signal.addEventListener('abort', cleanup);
        if (signals.length === 1) return Promise.reject(cause);
      }),
    });
    await expect(opening).rejects.toMatchObject({ code: 'operation-failed', cause });
    expect(kernel.documents.get('a')?.status).toBe('error');
    expect(failed).toHaveBeenCalledTimes(1);
    expect(signals[0].aborted).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(1);
    expect(document.close).toHaveBeenCalledTimes(1);
    expect(document.listening()).toBe(0);

    await kernel.documents.retry('a');
    expect(kernel.documents.get('a')?.status).toBe('ready');
    expect(signals[1].aborted).toBe(false);
    await kernel.destroy();
    expect(signals[1].aborted).toBe(true);
    expect(cleanup).toHaveBeenCalledTimes(2);
  });

  it('cancels a server connection even if setup finishes while close is in progress', async () => {
    const document = syncedDocument('a', 'server');
    const { kernel, reported } = boot({ a: document.handle });
    const joined = deferred();
    const release = vi.fn();
    const started = vi.fn();
    const opening = kernel.documents.open(bytesInput('a'), {
      sync: serverSync(async ({ sync, signal }) => {
        sync.onPending(
          () =>
            new Promise<void>((resolve) => {
              started();
              signal.addEventListener('abort', () => resolve(), { once: true });
            }),
        );
        await joined.promise;
        return release;
      }),
    });
    const cancelled = expect(opening).rejects.toMatchObject({ code: 'operation-cancelled' });
    await tick();
    document.hint();
    expect(started).toHaveBeenCalledTimes(1);
    const closing = kernel.documents.close('a');
    joined.resolve();
    await closing;
    await cancelled;
    expect(release).toHaveBeenCalledTimes(1);
    expect(document.listening()).toBe(0);
    expect(reported).toEqual([]);
    await kernel.destroy();
  });

  it('ignores a late setup failure after a new document takes the same id', async () => {
    const document = syncedDocument('a');
    const { kernel, reported } = boot({ a: document.handle });
    const joined = deferred();
    const failed = vi.fn();
    kernel.documents.onOpenFailed(failed);
    const opening = kernel.documents.open(bytesInput('a'), {
      sync: clientSync(async ({ sync }) => {
        await joined.promise;
        sync.onChange(() => {});
        throw new Error('stale connection');
      }),
    });
    const cancelled = expect(opening).rejects.toMatchObject({ code: 'operation-cancelled' });
    await tick();
    await kernel.documents.close('a');
    await cancelled;
    await kernel.documents.open(bytesInput('a'));
    joined.resolve();
    await tick();
    expect(document.listening()).toBe(0);
    expect(kernel.documents.get('a')?.status).toBe('ready');
    expect(failed).not.toHaveBeenCalled();
    expect(reported).toEqual([]);
    await kernel.destroy();
  });

  it('does not restore an error tab if close wins during cleanup of a failed sync', async () => {
    const document = syncedDocument('a');
    const { kernel } = boot({ a: document.handle });
    const cleaning = deferred();
    const finish = deferred();
    const failed = vi.fn();
    kernel.documents.onOpenFailed(failed);
    document.close.mockImplementation(() => {
      cleaning.resolve();
      return finish.promise;
    });
    const opening = kernel.documents.open(bytesInput('a'), {
      sync: clientSync(() => Promise.reject(new Error('unavailable'))),
    });
    await cleaning.promise;
    const closing = kernel.documents.close('a');
    finish.resolve();
    await expect(opening).rejects.toMatchObject({ code: 'operation-cancelled' });
    await closing;
    expect(kernel.documents.get('a')).toBeNull();
    expect(failed).not.toHaveBeenCalled();
    await kernel.destroy();
  });

  it.each(['close', 'destroy', 'abort'])('cancels a stalled initial sync on %s', async (action) => {
    const document = syncedDocument('a');
    const { kernel, reported } = boot({ a: document.handle });
    const request = new AbortController();
    const aborted = vi.fn();
    const opened = vi.fn();
    kernel.documents.onOpened(opened);
    const opening = kernel.documents.open(bytesInput('a'), {
      signal: request.signal,
      sync: clientSync(
        ({ signal }) =>
          new Promise<void>((_, reject) => {
            signal.addEventListener('abort', () => {
              aborted();
              reject(new Error('cancelled'));
            });
          }),
      ),
    });
    const cancelled = expect(opening).rejects.toMatchObject({ code: 'operation-cancelled' });
    await tick();
    if (action === 'abort') request.abort();
    if (action === 'destroy') await kernel.destroy();
    else await kernel.documents.close('a');
    await cancelled;
    expect(aborted).toHaveBeenCalledTimes(1);
    expect(document.close).toHaveBeenCalledTimes(1);
    expect(opened).not.toHaveBeenCalled();
    if (action !== 'destroy') await kernel.documents.open(bytesInput('a'));
    await tick();
    expect(reported).toEqual([]);
    if (action !== 'destroy') {
      expect(kernel.documents.get('a')?.status).toBe('ready');
      expect(opened).toHaveBeenCalledTimes(1);
      await kernel.destroy();
    }
  });
});

describe('a document opened with a sync connection', () => {
  it('connects once, with its id and its doc.sync, before its plugins are created', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    const { kernel, open } = boot({ d: document.handle }, [holderPlugin(log)]);
    const connect = vi.fn(({ id, sync }) => void log.push(`connect ${id} ${sync.order}`));

    await kernel.documents.open(bytesInput('d'), { sync: clientSync(connect) });

    expect(log).toEqual(['connect d client', 'plugin created']);
    expect(connect).toHaveBeenCalledTimes(1);
    // The engine takes the order alone.
    expect(open.mock.calls[0]?.[1]).toEqual({ sync: 'client' });
  });

  it('hands each local write to the handler connect subscribed', async () => {
    const document = syncedDocument('d');
    const { kernel } = boot({ d: document.handle });
    const received: SyncChange[] = [];

    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => {
        sync.onChange((change) => void received.push(change));
      }),
    });
    document.write();

    expect(received).toEqual([CHANGE]);
  });

  it("answers with the engine's own values and errors", async () => {
    const document = syncedDocument('d');
    const { kernel } = boot({ d: document.handle });
    let view!: Parameters<Parameters<typeof clientSync>[0]>[0]['sync'];

    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => void (view = sync)),
    });

    await expect(view.snapshot()).resolves.toBe(SNAPSHOT);
    await expect(view.apply(CHANGE)).rejects.toBe(document.refusal);
  });

  it('gives a server-order document the server members', async () => {
    const document = syncedDocument('d', 'server');
    const { kernel, open } = boot({ d: document.handle });
    const hints: string[] = [];

    await kernel.documents.open(bytesInput('d'), {
      sync: serverSync(({ sync }) => {
        sync.onPending(() => void hints.push(sync.order));
        expect(sync.recovery).toBeNull();
      }),
    });
    document.hint();

    expect(hints).toEqual(['server']);
    expect(open.mock.calls[0]?.[1]).toEqual({ sync: 'server' });
  });

  it('connects each document, and connects again when one is opened again', async () => {
    const first = syncedDocument('a');
    const second = syncedDocument('b');
    const { kernel } = boot({ a: first.handle, b: second.handle });
    const connected: string[] = [];
    const sync = clientSync(({ id }) => void connected.push(id));

    await kernel.documents.open(bytesInput('a'), { sync });
    await kernel.documents.open(bytesInput('b'), { sync });
    await kernel.documents.close('a');
    await kernel.documents.open(bytesInput('a'), { sync });

    expect(connected).toEqual(['a', 'b', 'a']);
  });

  it('connects a locked document once it is unlocked', async () => {
    const document = syncedDocument('d');
    let unlocked = false;
    Object.assign(document.handle, {
      security: {
        allows: () => true,
        get passwordPrompt() {
          return unlocked
            ? { state: 'none' as const }
            : { state: 'required' as const, hint: null, incorrect: false };
        },
        unlock: async () => {
          unlocked = true;
          return {};
        },
      },
    });
    const { kernel } = boot({ d: document.handle });
    const ready = deferred();
    const connect = vi.fn(() => ready.promise);
    await kernel.documents.open(bytesInput('d'), { sync: clientSync(connect) });
    expect(connect).not.toHaveBeenCalled();
    const unlocking = kernel.documents.unlock('d', { password: 'secret' });
    await tick();
    expect(connect).toHaveBeenCalledTimes(1);
    expect(kernel.documents.get('d')?.status).toBe('loading');
    ready.resolve();
    await unlocking;
    expect(kernel.documents.get('d')?.status).toBe('ready');
    await kernel.destroy();
  });

  it.each(['throws', 'rejects'])('fails the open once when connect %s', async (failure) => {
    const document = syncedDocument('d');
    const { kernel, reported } = boot({ d: document.handle });
    const cause = new Error('no room');
    const opening = kernel.documents.open(bytesInput('d'), {
      sync: clientSync(() => {
        if (failure === 'throws') throw cause;
        return Promise.reject(cause);
      }),
    });

    await expect(opening).rejects.toMatchObject({ code: 'operation-failed', cause });
    expect(kernel.documents.get('d')?.status).toBe('error');
    expect(reported).toEqual([]);
    await kernel.destroy();
  });

  it('reports a handler that throws or rejects, with the document, and tells the engine nothing', async () => {
    const document = syncedDocument('d');
    const { kernel, reported } = boot({ d: document.handle });
    let attempt = 0;

    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => {
        sync.onChange(() => {
          attempt += 1;
          if (attempt === 1) throw new Error('offline');
          return Promise.reject(new Error('offline'));
        });
      }),
    });
    expect(() => document.write()).not.toThrow();
    document.write();
    await tick();

    expect(linesOf(reported)).toEqual([
      'operation-failed: a sync handler of "d" failed',
      'operation-failed: a sync handler of "d" failed',
    ]);
  });

  it('counts a handler added twice as one, as the engine does', async () => {
    const document = syncedDocument('d');
    const { kernel } = boot({ d: document.handle });
    const handler = vi.fn();

    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => {
        sync.onChange(handler);
        sync.onChange(handler);
      }),
    });
    document.write();

    expect(handler).toHaveBeenCalledTimes(1);
  });

  it('stops a handler with the function onChange returned', async () => {
    const document = syncedDocument('d');
    const { kernel } = boot({ d: document.handle });
    const handler = vi.fn();
    let stop!: () => void;

    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => void (stop = sync.onChange(handler))),
    });
    stop();
    document.write();

    expect(handler).not.toHaveBeenCalled();
    expect(document.listening()).toBe(0);
  });

  it('opens a document of an engine without doc.sync, and does not connect it', async () => {
    const { kernel, open, reported } = boot({ d: makeHandle('d') });
    const connect = vi.fn();

    await kernel.documents.open(bytesInput('d'), { sync: clientSync(connect) });

    expect(kernel.documents.list().map((info) => info.status)).toEqual(['ready']);
    expect(connect).not.toHaveBeenCalled();
    // The engine is told the order, and says itself that it does not use it.
    expect(open.mock.calls[0]?.[1]).toEqual({ sync: 'client' });
    expect(reported).toEqual([]);
  });

  it('takes the plain order as before, and `null` for none', async () => {
    const document = syncedDocument('d');
    const { kernel, open } = boot({ d: document.handle, e: makeHandle('e') });

    await kernel.documents.open(bytesInput('d'), { sync: 'client' });
    await kernel.documents.open(bytesInput('e'), { sync: null });

    expect(open.mock.calls.map((call) => call[1])).toEqual([{ sync: 'client' }, { sync: null }]);
  });
});

describe('closing a document with annotation sync', () => {
  it.each(['close', 'destroy'] as const)(
    'withdraws the tab during %s while finishing earlier edits',
    async (how) => {
      const document = syncedDocument('d');
      const flush = deferred();
      const answer = deferred<ChangeResult>();
      const apply = vi.fn(async () => {
        document.write();
        return {} as ChangeResult;
      });
      Object.assign(document.handle, { apply });
      let plugin!: PluginContext<unknown>;
      let other!: PluginContext<unknown>['changes'];
      const { kernel, reported } = boot({ d: document.handle }, [
        {
          id: 'editor',
          scope: 'document',
          token: createCapabilityToken('editor'),
          create: (ctx: PluginContext<unknown>) => {
            other = ctx.changes;
            ctx.onSettle(() => {});
            return { api: {} };
          },
        },
        {
          id: 'holder',
          scope: 'document',
          token: holderToken,
          create: (ctx: PluginContext<unknown>) => {
            plugin = ctx;
            ctx.onSettle(async () => {
              await flush.promise;
              // A write queue finishes the edit it already had.
              ctx.changes.stage({ label: { key: 'finish' }, send: () => answer.promise });
            });
            return { api: { created: true } satisfies HolderApi };
          },
        },
      ]);
      const handler = vi.fn();
      await kernel.documents.open(bytesInput('d'), {
        sync: clientSync(({ sync }) => void sync.onChange(handler)),
      });
      const label = { key: 'typing' };
      const changes = plugin.changes;
      const held = changes.hold(label);
      held.set([{ type: 'metadata.update', patch: { title: 'before' } }]);
      const empty = changes.hold(label);
      const closing = how === 'close' ? kernel.documents.close('d') : kernel.destroy();

      expect(kernel.documents.list()).toEqual([]);
      expect(kernel.tryCapability(holderToken, 'd')).toBeNull();
      expect(plugin.isOpen()).toBe(false);
      expect(empty.open).toBe(false);
      const closed = expect.objectContaining({ code: 'instance-closed' });
      expect(() => changes.hold(label)).toThrow(closed);
      expect(() => changes.group(label, () => {})).toThrow(closed);
      expect(() => other.stage({ label, send: () => answer.promise })).toThrow(closed);
      await held.change!.result;
      expect(apply).toHaveBeenCalledTimes(1);
      expect(handler).toHaveBeenCalledTimes(1);

      flush.resolve();
      await tick();
      expect(document.close).not.toHaveBeenCalled();
      expect(changes.hasPending()).toBe(true);
      expect(() => changes.stage({ label, send: () => answer.promise })).toThrow(closed);
      answer.resolve({} as ChangeResult);
      await closing;
      expect(document.close).toHaveBeenCalledTimes(1);
      expect(reported).toEqual([]);
    },
  );

  it('finishes the edits its plugins hold while the document is still there, then closes', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    document.close.mockImplementation(async () => void log.push('engine closes'));
    const { kernel } = boot({ d: document.handle }, [
      holderPlugin(log, () => {
        log.push(`listed: ${kernel.documents.list().length}`);
        document.write();
      }),
    ]);
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => {
        sync.onChange(() => void log.push('handler'));
        return () => void log.push('cleanup');
      }),
    });
    log.length = 0;

    await kernel.documents.close('d');

    expect(log).toEqual([
      'plugin finishes',
      'listed: 1',
      'handler',
      'plugin torn down',
      'cleanup',
      'engine closes',
    ]);
  });

  it('waits for what a handler returned, after the tab left, before the cleanup', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    document.close.mockImplementation(async () => void log.push('engine closes'));
    const { kernel } = boot({ d: document.handle }, [holderPlugin(log, () => document.write())]);
    const sent = deferred();
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync, signal }) => {
        signal.addEventListener('abort', () => log.push('abort'));
        sync.onChange(async () => {
          log.push('send starts');
          await sent.promise;
          sync.onChange(() => {});
          log.push('send done');
        });
        return () => void log.push('cleanup');
      }),
    });
    log.length = 0;

    const closing = kernel.documents.close('d');
    await tick();
    expect(log).toEqual(['plugin finishes', 'send starts', 'plugin torn down']);
    expect(kernel.documents.list()).toEqual([]);

    sent.resolve();
    await closing;
    expect(log.slice(3)).toEqual(['send done', 'abort', 'cleanup', 'engine closes']);
    expect(document.listening()).toBe(0);
    await kernel.destroy();
  });

  it('lets the cleanup read the document a last time', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    document.close.mockImplementation(async () => void log.push('engine closes'));
    const { kernel } = boot({ d: document.handle });
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => async () => {
        log.push(`snapshot: ${(await sync.snapshot()) === SNAPSHOT}`);
      }),
    });

    await kernel.documents.close('d');

    expect(log).toEqual(['snapshot: true', 'engine closes']);
  });

  it('stops every handler still listening', async () => {
    const document = syncedDocument('d');
    const { kernel } = boot({ d: document.handle });
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => void sync.onChange(() => {})),
    });
    expect(document.listening()).toBe(1);

    await kernel.documents.close('d');

    expect(document.listening()).toBe(0);
  });

  it('waits for a pending handler of a server-order document too', async () => {
    const log: string[] = [];
    const document = syncedDocument('d', 'server');
    const { kernel } = boot({ d: document.handle }, [holderPlugin(log, () => document.hint())]);
    const sent = deferred();
    await kernel.documents.open(bytesInput('d'), {
      sync: serverSync(({ sync, signal }) => {
        signal.addEventListener('abort', () => log.push('abort'));
        sync.onPending(async () => {
          await sent.promise;
          log.push('sent');
        });
      }),
    });

    let closed = false;
    const closing = kernel.documents.close('d').then(() => void (closed = true));
    await tick();
    expect(closed).toBe(false);

    sent.resolve();
    await closing;
    expect(closed).toBe(true);
    expect(log.slice(-2)).toEqual(['sent', 'abort']);
    await kernel.destroy();
  });

  it('stops waiting for a handler after 10 seconds, reports it, and still cleans up', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    const { kernel, reported, clock } = boot({ d: document.handle }, [
      holderPlugin(log, () => document.write()),
    ]);
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync, signal }) => {
        signal.addEventListener('abort', () => log.push('abort'));
        sync.onChange(() => new Promise<void>(() => {}));
        return () => void log.push('cleanup');
      }),
    });

    let closed = false;
    const closing = kernel.documents.close('d').then(() => void (closed = true));
    await tick();
    clock.advance(9_999);
    await tick();
    expect(closed).toBe(false);

    expect(log).not.toContain('abort');
    clock.advance(1);
    await closing;
    expect(log.slice(-2)).toEqual(['abort', 'cleanup']);
    expect(document.close).toHaveBeenCalledTimes(1);
    expect(linesOf(reported)).toEqual([
      'operation-failed: "d" closed while a sync handler was still running',
    ]);
  });

  it('stops waiting for edits after 10 seconds, reports it, and closes', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    const { kernel, reported, clock } = boot({ d: document.handle }, [
      holderPlugin(log, () => new Promise<void>(() => {})),
    ]);
    await kernel.documents.open(bytesInput('d'), { sync: 'client' });

    const closing = kernel.documents.close('d');
    await tick();
    expect(kernel.documents.list()).toEqual([]);
    expect(document.close).not.toHaveBeenCalled();

    clock.advance(10_000);
    await closing;
    expect(kernel.documents.list()).toEqual([]);
    expect(document.close).toHaveBeenCalledTimes(1);
    expect(linesOf(reported)).toEqual([
      'operation-failed: "d" closed before its edits were finished',
    ]);
  });

  it('gives the whole close 10 seconds, not each wait', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    const held = deferred();
    const { kernel, clock } = boot({ d: document.handle }, [
      holderPlugin(log, async () => {
        document.write();
        await held.promise;
      }),
    ]);
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => void sync.onChange(() => new Promise<void>(() => {}))),
    });

    let closed = false;
    const closing = kernel.documents.close('d').then(() => void (closed = true));
    await tick();
    clock.advance(6_000);
    held.resolve();
    await tick();
    expect(closed).toBe(false);

    clock.advance(4_000);
    await closing;
    expect(closed).toBe(true);
  });

  it('runs a cleanup that connect returns after the close', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    const { kernel, reported } = boot({ d: document.handle });
    const joined = deferred<() => void>();
    const opening = kernel.documents.open(bytesInput('d'), {
      sync: clientSync(() => joined.promise),
    });
    const cancelled = expect(opening).rejects.toMatchObject({ code: 'operation-cancelled' });
    await tick();
    const closing = kernel.documents.close('d');
    await cancelled;
    await closing;
    expect(log).toEqual([]);
    expect(reported).toEqual([]);

    joined.resolve(() => void log.push('cleanup'));
    await tick();
    expect(log).toEqual(['cleanup']);
    await kernel.destroy();
  });

  it('stops waiting for a cleanup after 10 seconds, reports it, and closes', async () => {
    const document = syncedDocument('d');
    const { kernel, reported, clock } = boot({ d: document.handle });
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(() => () => new Promise<void>(() => {})),
    });

    const closing = kernel.documents.close('d');
    await tick();
    clock.advance(10_000);
    await closing;

    expect(document.close).toHaveBeenCalledTimes(1);
    expect(linesOf(reported)).toEqual([
      'operation-failed: "d" closed while its sync cleanup was still running',
    ]);
  });

  it('reports a cleanup that fails, and closes', async () => {
    const document = syncedDocument('d');
    const { kernel, reported } = boot({ d: document.handle });
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(() => () => {
        throw new Error('already left');
      }),
    });

    await kernel.documents.close('d');

    expect(document.close).toHaveBeenCalledTimes(1);
    expect(linesOf(reported)).toEqual(['operation-failed: the sync cleanup of "d" failed']);
  });

  it('shares the close with a listener that closes the document as its tab leaves', async () => {
    const document = syncedDocument('d');
    const flush = deferred();
    const { kernel } = boot({ d: document.handle }, [holderPlugin([], () => flush.promise)]);
    await kernel.documents.open(bytesInput('d'), { sync: 'client' });
    const closed = vi.fn();
    kernel.documents.onClosed(closed);
    let again: Promise<void> | undefined;
    kernel.documents.onActiveChanged(() => {
      again = kernel.documents.close('d');
    });

    const closing = kernel.documents.close('d');
    expect(again).toBeDefined();
    expect(closed).not.toHaveBeenCalled();
    flush.resolve();
    await Promise.all([closing, again]);
    expect(closed).toHaveBeenCalledTimes(1);
    expect(document.close).toHaveBeenCalledTimes(1);
  });

  it('finishes the edits before a document opened again under the id connects', async () => {
    const log: string[] = [];
    const flush = deferred();
    const document = syncedDocument('d');
    const { kernel, open } = boot({ d: document.handle }, [holderPlugin(log, () => flush.promise)]);
    const sync = clientSync(() => {
      log.push('connected');
      return () => void log.push('cleanup');
    });
    await kernel.documents.open(bytesInput('d'), { sync });
    log.length = 0;

    void kernel.documents.close('d');
    const reopened = kernel.documents.open(bytesInput('d'), { sync });
    await tick();
    expect(kernel.documents.get('d')?.status).toBe('loading');
    expect(open).toHaveBeenCalledTimes(1);

    flush.resolve();
    await reopened;
    expect(log).toEqual([
      'plugin finishes',
      'plugin torn down',
      'cleanup',
      'connected',
      'plugin created',
    ]);
    await kernel.destroy();
  });

  it('destroy() lets it finish its edits when another document waits for its id', async () => {
    const flush = deferred();
    const document = syncedDocument('d');
    const { kernel, open } = boot({ d: document.handle }, [holderPlugin([], () => flush.promise)]);
    await kernel.documents.open(bytesInput('d'), { sync: 'client' });

    void kernel.documents.close('d');
    const reopened = kernel.documents.open(bytesInput('d'), { sync: 'client' });
    const cancelled = expect(reopened).rejects.toMatchObject({ code: 'operation-cancelled' });
    const destroyed = kernel.destroy();
    await tick();
    // The plugin's last writes still need the kernel whole.
    expect(kernel.getStatus()).not.toBe('destroying');

    flush.resolve();
    await Promise.all([destroyed, cancelled]);
    expect(open).toHaveBeenCalledTimes(1);
    expect(document.close).toHaveBeenCalledTimes(1);
  });

  it('cleans up once when the document is closed twice', async () => {
    const document = syncedDocument('d');
    const { kernel } = boot({ d: document.handle });
    const cleanup = vi.fn();
    await kernel.documents.open(bytesInput('d'), { sync: clientSync(() => cleanup) });

    await Promise.all([kernel.documents.close('d'), kernel.documents.close('d')]);

    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('finishes the edits of a document opened with the plain order', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    const { kernel } = boot({ d: document.handle }, [holderPlugin(log)]);
    await kernel.documents.open(bytesInput('d'), { sync: 'client' });
    log.length = 0;

    await kernel.documents.close('d');

    expect(log).toEqual(['plugin finishes', 'plugin torn down']);
  });

  it('finishes the edits of every synced document before the kernel is destroyed', async () => {
    const log: string[] = [];
    const document = syncedDocument('d');
    let workspaceIsOpen = () => false;
    const workspace: AnyPlugin = {
      id: 'workspace',
      create: (ctx: PluginContext<unknown>) => {
        workspaceIsOpen = () => ctx.isOpen();
        ctx.cleanup(() => void log.push('workspace torn down'));
        return { api: {} };
      },
    };
    const { kernel } = boot({ d: document.handle }, [
      workspace,
      holderPlugin(log, () => {
        log.push(`workspace open: ${workspaceIsOpen()}`);
        document.write();
      }),
    ]);
    await kernel.start();
    await kernel.documents.open(bytesInput('d'), {
      sync: clientSync(({ sync }) => void sync.onChange(() => void log.push('handler'))),
    });
    log.length = 0;

    await kernel.destroy();

    expect(log).toEqual([
      'plugin finishes',
      'workspace open: true',
      'handler',
      'plugin torn down',
      'workspace torn down',
    ]);
  });
});

describe('closing a document without annotation sync', () => {
  it('takes the tab away at once and asks no plugin to finish', async () => {
    const log: string[] = [];
    const { kernel } = boot({ d: makeHandle('d') }, [holderPlugin(log)]);
    await kernel.documents.open(bytesInput('d'));
    log.length = 0;

    const closing = kernel.documents.close('d');
    expect(kernel.documents.list()).toEqual([]);
    await closing;

    expect(log).toEqual(['plugin torn down']);
  });

  it('closes a local document that tracks nothing in the same way', async () => {
    const log: string[] = [];
    const untracked = Object.assign(makeHandle('d'), {
      [LOCAL_ENGINE_BRAND]: true,
      sync: { order: null },
    }) as DocumentHandle;
    const { kernel } = boot({ d: untracked }, [holderPlugin(log)]);
    await kernel.documents.open(bytesInput('d'));
    log.length = 0;

    const closing = kernel.documents.close('d');
    expect(kernel.documents.list()).toEqual([]);
    await closing;

    expect(log).toEqual(['plugin torn down']);
  });
});
