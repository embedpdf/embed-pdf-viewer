import type { DocumentHandle, Engine, SyncChangeHandler } from '@embedpdf/engine-core/runtime';
import { LOCAL_ENGINE_BRAND } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { bytesInput, makeHandle } from './helpers';
import { createKernel } from '../src/kernel';
import type { DeepPartial } from '../src/settings';
import { clientSync, createSyncFollower, serverSync } from '../src/sync-connection';
import { VIEWER_DEFAULTS, viewerSettingsOf, type ViewerSettings } from '../src/viewer-settings';

/**
 * The viewer's own `sync` and `annotationNamePrefix`: what every document opens with unless it
 * says otherwise, as `identity` and `scope` are. A change reaches the documents opened after it.
 */

/** A local engine's document that tracks records in client order. */
function syncedDocument(id: string) {
  const handlers = new Set<SyncChangeHandler>();
  const sync = {
    order: 'client' as const,
    onChange: (handler: SyncChangeHandler) => {
      handlers.add(handler);
      return () => void handlers.delete(handler);
    },
  };
  const handle = Object.assign(makeHandle(id), { [LOCAL_ENGINE_BRAND]: true, sync });
  return { handle: handle as DocumentHandle, listening: () => handlers.size };
}

/** A kernel whose engine opens `handles` by id, and what each open was given. */
function boot(
  settings: DeepPartial<ViewerSettings> | undefined,
  handles: Record<string, DocumentHandle> = {},
) {
  const open = vi.fn(
    async (input: { id: string }, _options?: object) => handles[input.id] ?? makeHandle(input.id),
  );
  const kernel = createKernel({
    engine: { canOpenFiles: true, open, destroy: async () => {} } as unknown as Engine,
    plugins: [],
    ...(settings ? { settings } : {}),
  });
  return { kernel, open, optionsOf: () => open.mock.calls.map((call) => call[1]) };
}

describe("the viewer's sync", () => {
  it('is none when the app gives none, and the engine is told nothing', async () => {
    const { kernel, optionsOf } = boot(undefined);

    await kernel.documents.open(bytesInput('a'));

    expect(kernel.getSettings().sync).toBeNull();
    expect(optionsOf()).toEqual([{}]);
    expect('sync' in (optionsOf()[0] as object)).toBe(false);
  });

  it('opens every document that names no sync of its own', async () => {
    const { kernel, optionsOf } = boot({ sync: 'client' });

    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'), { sync: undefined });

    expect(optionsOf()).toEqual([{ sync: 'client' }, { sync: 'client' }]);
  });

  it("is replaced by a document's own, and turned off by a document's null", async () => {
    const { kernel, optionsOf } = boot({ sync: 'client' });

    await kernel.documents.open(bytesInput('a'), { sync: 'server' });
    await kernel.documents.open(bytesInput('b'), { sync: null });

    expect(optionsOf()).toEqual([{ sync: 'server' }, { sync: null }]);
  });

  it('connects every document it opens, each with its own id', async () => {
    const first = syncedDocument('a');
    const second = syncedDocument('b');
    const connected: string[] = [];
    const { kernel, optionsOf } = boot(
      { sync: clientSync(({ id }) => void connected.push(id)) },
      { a: first.handle, b: second.handle },
    );

    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'));

    expect(connected).toEqual(['a', 'b']);
    // The engine takes the order alone.
    expect(optionsOf()).toEqual([{ sync: 'client' }, { sync: 'client' }]);
  });

  it("leaves a document with a connection of its own, or with null, to that document's choice", async () => {
    const first = syncedDocument('a');
    const viewerConnect = vi.fn();
    const ownConnect = vi.fn();
    const { kernel } = boot({ sync: clientSync(viewerConnect) }, { a: first.handle });

    await kernel.documents.open(bytesInput('a'), { sync: clientSync(ownConnect) });
    await kernel.documents.open(bytesInput('b'), { sync: null });

    expect(ownConnect).toHaveBeenCalledTimes(1);
    expect(viewerConnect).not.toHaveBeenCalled();
  });

  it('reaches the documents opened after a change; open ones keep their connection', async () => {
    const first = syncedDocument('a');
    const second = syncedDocument('b');
    const third = syncedDocument('c');
    const before: string[] = [];
    const after: string[] = [];
    const cleanedUp = vi.fn();
    const { kernel, optionsOf } = boot(
      {
        sync: clientSync(({ id, sync }) => {
          before.push(id);
          sync.onChange(() => {});
          return cleanedUp;
        }),
      },
      { a: first.handle, b: second.handle, c: third.handle },
    );

    await kernel.documents.open(bytesInput('a'));
    kernel.updateSettings({ sync: clientSync(({ id }) => void after.push(id)) });

    // The open document is not connected again, and its handler still listens.
    expect(before).toEqual(['a']);
    expect(after).toEqual([]);
    expect(cleanedUp).not.toHaveBeenCalled();
    expect(first.listening()).toBe(1);

    await kernel.documents.open(bytesInput('b'));
    expect(after).toEqual(['b']);

    kernel.updateSettings({ sync: null });
    await kernel.documents.open(bytesInput('c'));
    expect(after).toEqual(['b']);
    expect(optionsOf()).toEqual([{ sync: 'client' }, { sync: 'client' }, {}]);
    expect(first.listening()).toBe(1);
  });

  it('is replaced whole: a connection, an order or none, never a mix of two', () => {
    const { kernel } = boot({ sync: clientSync(() => {}) });
    const server = serverSync(() => {});

    kernel.updateSettings({ sync: 'server' });
    expect(kernel.getSettings().sync).toBe('server');
    kernel.updateSettings({ sync: server });
    expect(kernel.getSettings().sync).toBe(server);
    kernel.updateSettings({ sync: null });
    expect(kernel.getSettings().sync).toBeNull();
  });

  it('changes when the connection is another one, and not when it is the same one', () => {
    const connection = clientSync(() => {});
    const { kernel } = boot({ sync: connection });
    const changed = vi.fn();
    kernel.onSettingsChanged(changed);

    kernel.updateSettings({ sync: connection });
    expect(changed).not.toHaveBeenCalled();

    kernel.updateSettings({ sync: clientSync(() => {}) });
    expect(changed).toHaveBeenCalledTimes(1);
    expect(changed.mock.calls[0]?.[0].changedKeys).toEqual(['sync']);
  });

  it('connects a locked document with the sync it was opened with, whatever the viewer has by then', async () => {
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
    const opened = vi.fn();
    const later = vi.fn();
    const { kernel } = boot({ sync: clientSync(opened) }, { d: document.handle });

    await kernel.documents.open(bytesInput('d'));
    kernel.updateSettings({ sync: clientSync(later) });
    await kernel.documents.unlock('d', { password: 'secret' });

    expect(opened).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
  });

  it('opens a failed document again with the sync the viewer has then', async () => {
    const { kernel, open, optionsOf } = boot({ sync: 'client' });
    open.mockRejectedValueOnce(new Error('the download failed'));

    await kernel.documents.open(bytesInput('a')).catch(() => {});
    kernel.updateSettings({ sync: 'server' });
    await kernel.documents.retry('a');

    expect(optionsOf()).toEqual([{ sync: 'client' }, { sync: 'server' }]);
  });
});

describe('a connection', () => {
  it('gives a client connection the client view, and a server connection the server view', () => {
    // Checked by `pnpm typecheck`: each line marked must fail to compile.
    clientSync(({ sync }) => {
      void sync.onChange;
      // @ts-expect-error Only the server order has writes waiting for an answer.
      void sync.pending;
    });
    serverSync(({ sync }) => {
      void sync.pending;
      // @ts-expect-error Only the client order hears each change.
      void sync.onChange;
    });
  });
});

describe('a sync that follows a prop', () => {
  it('answers with one connection for every connection of an order', () => {
    const follow = createSyncFollower();

    const first = follow(clientSync(() => {}));
    const second = follow(clientSync(() => {}));
    const server = follow(serverSync(() => {}));

    expect(second).toBe(first);
    expect(first).toMatchObject({ order: 'client' });
    expect(server).toMatchObject({ order: 'server' });
    expect(follow(serverSync(() => {}))).toBe(server);
  });

  it('passes an order alone, null and a prop left out through', () => {
    const follow = createSyncFollower();

    expect(follow('client')).toBe('client');
    expect(follow('server')).toBe('server');
    expect(follow(null)).toBeNull();
    expect(follow(undefined)).toBeUndefined();
  });

  it('connects a document with the connect given as it started to open, whatever came while it opened', async () => {
    const document = syncedDocument('a');
    let finishOpen!: () => void;
    const opened = new Promise<void>((resolve) => (finishOpen = resolve));
    const given: unknown[] = [];
    const follow = createSyncFollower();
    const started = vi.fn();
    const later = vi.fn();
    const settingsOf = (userId: string, connect: () => void) =>
      viewerSettingsOf({ identity: { userId }, sync: follow(clientSync(connect)) });
    const kernel = createKernel({
      engine: {
        canOpenFiles: true,
        open: async (_input: object, options: object) => {
          given.push(options);
          await opened;
          return document.handle;
        },
        destroy: async () => {},
      } as unknown as Engine,
      plugins: [],
      settings: settingsOf('alice', started),
    });

    const opening = kernel.documents.open(bytesInput('a'));
    kernel.updateSettings(settingsOf('bob', later));
    finishOpen();
    await opening;

    // Who the document acts for and how it is connected are of one moment.
    expect(given).toEqual([{ identity: { userId: 'alice' }, sync: 'client' }]);
    expect(started).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
  });

  it('connects a locked document with the connect given as it started to open', async () => {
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
    const follow = createSyncFollower();
    const started = vi.fn();
    const later = vi.fn();
    const { kernel } = boot({ sync: follow(clientSync(started)) }, { d: document.handle });

    await kernel.documents.open(bytesInput('d'));
    kernel.updateSettings({ sync: follow(clientSync(later)) });
    await kernel.documents.unlock('d', { password: 'secret' });

    expect(started).toHaveBeenCalledTimes(1);
    expect(later).not.toHaveBeenCalled();
  });

  it('connects a document with the latest connect given, and returns its cleanup', async () => {
    const document = syncedDocument('a');
    const follow = createSyncFollower();
    const cleanup = vi.fn();
    const older = vi.fn();
    const latest = vi.fn((_document: { readonly id: string }) => cleanup);
    const { kernel } = boot({ sync: follow(clientSync(older)) }, { a: document.handle });

    // The next render gives a new connection: the same setting, so no change.
    const changed = vi.fn();
    kernel.onSettingsChanged(changed);
    kernel.updateSettings({ sync: follow(clientSync(latest)) });
    expect(changed).not.toHaveBeenCalled();

    await kernel.documents.open(bytesInput('a'));
    expect(older).not.toHaveBeenCalled();
    expect(latest).toHaveBeenCalledTimes(1);
    expect(latest.mock.calls[0]?.[0]).toMatchObject({ id: 'a' });

    await kernel.documents.close('a');
    expect(cleanup).toHaveBeenCalledTimes(1);
  });

  it('changes the setting when the order changes, or the prop becomes an order or none', () => {
    const follow = createSyncFollower();
    const { kernel } = boot({ sync: follow(clientSync(() => {})) });
    const changed = vi.fn();
    kernel.onSettingsChanged(changed);

    kernel.updateSettings({ sync: follow(serverSync(() => {})) });
    kernel.updateSettings({ sync: follow('server') });
    kernel.updateSettings({ sync: follow(null) });

    expect(changed).toHaveBeenCalledTimes(3);
  });

  it("keeps each order's latest connect of its own", () => {
    const follow = createSyncFollower();
    const client = vi.fn();
    const server = vi.fn();
    const followedClient = follow(clientSync(client));
    follow(serverSync(server));
    const document = { id: 'a', sync: {} } as never;

    // A document opened in client order connects with a client connection, whatever came after.
    if (typeof followedClient !== 'object' || followedClient === null)
      throw new Error('unexpected');
    void followedClient.connect(document);

    expect(client).toHaveBeenCalledTimes(1);
    expect(server).not.toHaveBeenCalled();
  });
});

describe("the viewer's annotation name prefix", () => {
  it('is none when the app gives none, and the engine is told nothing', async () => {
    const { kernel, optionsOf } = boot(undefined);

    await kernel.documents.open(bytesInput('a'));

    expect(kernel.getSettings().annotationNamePrefix).toBeNull();
    expect(optionsOf()).toEqual([{}]);
  });

  it("opens every document, unless it has its own, which replaces the viewer's", async () => {
    const { kernel, optionsOf } = boot({ annotationNamePrefix: 'dana:' });

    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'), { annotationNamePrefix: 'sam:' });

    expect(optionsOf()).toEqual([
      { annotationNamePrefix: 'dana:' },
      { annotationNamePrefix: 'sam:' },
    ]);
  });

  it('reaches the documents opened after a change', async () => {
    const { kernel, optionsOf } = boot({ annotationNamePrefix: 'dana:' });

    kernel.updateSettings({ annotationNamePrefix: 'sam:' });
    await kernel.documents.open(bytesInput('a'));
    kernel.updateSettings({ annotationNamePrefix: null });
    await kernel.documents.open(bytesInput('b'));

    expect(optionsOf()).toEqual([{ annotationNamePrefix: 'sam:' }, {}]);
  });
});

describe('viewerSettingsOf()', () => {
  it('takes sync and the name prefix as given, and none when they are left out', () => {
    const connection = clientSync(() => {});

    expect(viewerSettingsOf({})).toEqual(VIEWER_DEFAULTS);
    expect(viewerSettingsOf({ sync: connection, annotationNamePrefix: 'dana:' })).toMatchObject({
      sync: connection,
      annotationNamePrefix: 'dana:',
    });
    expect(viewerSettingsOf({ sync: connection }).sync).toBe(connection);
    expect(viewerSettingsOf({ sync: null, annotationNamePrefix: null })).toMatchObject({
      sync: null,
      annotationNamePrefix: null,
    });
  });
});
