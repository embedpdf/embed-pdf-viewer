/**
 * Annotation sync for an open document: how an app connects the engine's `doc.sync` to its own
 * transport, once per open document. `clientSync()` and `serverSync()` build the `sync` open
 * option. The kernel calls `connect` as the document opens, and ends the connection as it
 * closes: the handlers stop, what they returned is waited for, then the cleanup runs, all
 * before the engine's document closes.
 */
import type {
  ClientDocumentSync,
  DocumentHandle,
  DocumentSync,
  ServerDocumentSync,
} from '@embedpdf/engine-core/runtime';
import { isLocalDocument } from '@embedpdf/engine-core/runtime';

import { PluginError } from './errors';

/** Ends what `connect` started: leaves a room, closes a socket. */
export type SyncCleanup = () => void | Promise<void>;

/** The open document a connection is for. */
export interface SyncDocument<Sync> {
  /** The document's id, as `documents.list()` gives it. */
  readonly id: string;
  /** Aborted when this connection ends, including if opening fails or the tab closes during sync. */
  readonly signal: AbortSignal;
  /**
   * The engine's `doc.sync` of this document: the same members, the same answers and the same
   * errors. What a handler given to it returns is waited for when the document closes, and a
   * handler that fails is reported to the kernel's `report`.
   */
  readonly sync: Sync;
}

/**
 * Connects one open document to the app's transport. Called once per open, before the
 * document's plugins are created, so a handler it subscribes before its first `await` misses
 * no write. A cleanup runs once when the connection ends.
 *
 * Return `{ ready, cleanup }` synchronously to keep the document loading until the initial
 * changes have been applied. Rejecting `ready` fails the open. Closing cancels the wait.
 * A promise returned directly provides cleanup asynchronously and never delays opening.
 */
export type SyncConnect<Sync> = (document: SyncDocument<Sync>) =>
  | SyncCleanup
  | void
  | Promise<SyncCleanup | void>
  | {
      readonly ready: Promise<void>;
      readonly cleanup?: SyncCleanup;
    };

/** A document opened with `sync: 'client'`, and how the app connects it. */
export interface ClientSyncConnection {
  readonly order: 'client';
  readonly connect: SyncConnect<ClientDocumentSync>;
}

/** A document opened with `sync: 'server'`, and how the app connects it. */
export interface ServerSyncConnection {
  readonly order: 'server';
  readonly connect: SyncConnect<ServerDocumentSync>;
}

/**
 * The `sync` option of an open: the engine's order alone, an order with the app's connection
 * (`clientSync()`, `serverSync()`), or `null` for none.
 */
export type ViewerSync = 'client' | 'server' | ClientSyncConnection | ServerSyncConnection | null;

/** Open with `sync: 'client'`, and connect each open document with `connect`. */
export function clientSync(connect: SyncConnect<ClientDocumentSync>): ClientSyncConnection {
  return { order: 'client', connect };
}

/** Open with `sync: 'server'`, and connect each open document with `connect`. */
export function serverSync(connect: SyncConnect<ServerDocumentSync>): ServerSyncConnection {
  return { order: 'server', connect };
}

/**
 * For a viewer whose `sync` is a prop it follows. A connection written inline is a new one at
 * every render, so the function made here answers with one connection per order for as long as
 * the viewer lives: the viewer's setting stays the same, and its `connect` is the latest one
 * given for its order. A document keeps the `connect` it reads as it starts to open
 * (`syncAtOpen()`), so what the app gives later is for the documents opened later. An order
 * alone, `null` and a prop left out pass through as they are.
 */
export function createSyncFollower(): (sync: ViewerSync | undefined) => ViewerSync | undefined {
  let latestClient: ClientSyncConnection | null = null;
  let latestServer: ServerSyncConnection | null = null;
  const client: ClientSyncConnection = {
    order: 'client',
    get connect() {
      return latestClient!.connect;
    },
  };
  const server: ServerSyncConnection = {
    order: 'server',
    get connect() {
      return latestServer!.connect;
    },
  };
  return (sync) => {
    const connection = syncConnectionOf(sync);
    if (!connection) return sync;
    if (connection.order === 'client') {
      latestClient = connection;
      return client;
    }
    latestServer = connection;
    return server;
  };
}

/**
 * `sync` as a document keeps it from the moment it starts to open. A connection's `connect` is
 * read here, once: the document is connected by it when it is open, after a download or a
 * password too, whatever the app gives meanwhile. So who a document acts for and how it is
 * connected are of one moment.
 */
export function syncAtOpen(sync: ViewerSync | undefined): ViewerSync | undefined {
  const connection = syncConnectionOf(sync);
  if (!connection) return sync;
  return connection.order === 'client'
    ? clientSync(connection.connect)
    : serverSync(connection.connect);
}

/** The connection a `sync` option carries, or null for a plain order or none. */
export function syncConnectionOf(
  sync: ViewerSync | undefined,
): ClientSyncConnection | ServerSyncConnection | null {
  return typeof sync === 'object' ? sync : null;
}

/** The engine's `sync` open option for the viewer's: the order alone. */
export function syncOrderOf(sync: ViewerSync): 'client' | 'server' | null {
  if (typeof sync !== 'object') return sync;
  return sync === null ? null : sync.order;
}

// Type guards, so the order narrows the same with and without `strictNullChecks`: an app's
// plain JavaScript is checked against these sources with `strict` off.
const hasClientOrder = (sync: DocumentSync | null): sync is ClientDocumentSync =>
  sync?.order === 'client';
const hasServerOrder = (sync: DocumentSync | null): sync is ServerDocumentSync =>
  sync?.order === 'server';

/** Whether `doc` tracks annotation records: a local engine's document opened with `sync`. */
export function tracksSync(doc: DocumentHandle): boolean {
  return isLocalDocument(doc) && doc.sync.order !== null;
}

/** One open document's connection, from `connect` to the end of its close. */
export interface OpenSyncConnection {
  /** The initial changes to await before creating plugins, or null to open immediately. */
  readonly ready: Promise<void> | null;
  /**
   * End the connection: stop the handlers, wait for what they returned, then run the cleanup.
   * The waits end when `deadline` aborts; the cleanup runs either way.
   */
  end(deadline: AbortSignal): Promise<void>;
}

/** An app function whose failures are reported and whose returned promise is waited for. */
type Watched<Arguments extends unknown[]> = (...given: Arguments) => void;

const isPromiseLike = (value: unknown): value is PromiseLike<unknown> =>
  typeof (value as { then?: unknown } | null | undefined)?.then === 'function';

/**
 * Connect `doc` as `connection` says, when it tracks records in that order. Null when it does
 * not: a document of an engine without `doc.sync` opens unconnected, and that engine says so.
 */
export function connectSync(options: {
  connection: ClientSyncConnection | ServerSyncConnection;
  doc: DocumentHandle;
  documentId: string;
  report: (error: unknown) => void;
}): OpenSyncConnection | null {
  const { connection, doc, documentId, report } = options;
  const sync = isLocalDocument(doc) ? doc.sync : null;
  const lifetime = new AbortController();
  const { signal } = lifetime;

  const failed = (what: string) => (cause: unknown) =>
    report(
      new PluginError('operation-failed', 'documents', `${what} of "${documentId}" failed`, {
        cause,
      }),
    );
  const closedWhile = (what: string) =>
    report(
      new PluginError('operation-failed', 'documents', `"${documentId}" closed while ${what}`),
    );

  /** What the handlers returned that has not settled yet. */
  const running = new Set<Promise<void>>();
  /** The engine tells handlers apart by function, so each app function has one watched form. */
  const watchedForms = new WeakMap<object, unknown>();
  const watched = <Arguments extends unknown[]>(
    handler: (...given: Arguments) => void | Promise<void>,
  ): Watched<Arguments> => {
    const known = watchedForms.get(handler) as Watched<Arguments> | undefined;
    if (known) return known;
    const form: Watched<Arguments> = (...given) => {
      let returned: void | Promise<void>;
      try {
        returned = handler(...given);
      } catch (error) {
        failed('a sync handler')(error);
        return;
      }
      if (!isPromiseLike(returned)) return;
      const settled: Promise<void> = Promise.resolve(returned)
        .catch(failed('a sync handler'))
        .finally(() => running.delete(settled));
      running.add(settled);
    };
    watchedForms.set(handler, form);
    return form;
  };

  /** The subscriptions the app has not stopped itself. */
  const stops = new Set<() => void>();
  const listening = (stopEngine: () => void): (() => void) => {
    const stop = (): void => {
      stops.delete(stop);
      stopEngine();
    };
    if (signal.aborted) stop();
    else stops.add(stop);
    return stop;
  };

  const clientView = (engine: ClientDocumentSync): ClientDocumentSync => ({
    order: 'client',
    snapshot: () => engine.snapshot(),
    keyOf: (ref) => engine.keyOf(ref),
    refOf: (key) => engine.refOf(key),
    apply: (change, applyOptions) => engine.apply(change, applyOptions),
    onChange: (handler) => listening(engine.onChange(watched(handler))),
  });
  const serverView = (engine: ServerDocumentSync): ServerDocumentSync => ({
    order: 'server',
    get recovery() {
      return engine.recovery;
    },
    snapshot: () => engine.snapshot(),
    keyOf: (ref) => engine.keyOf(ref),
    refOf: (key) => engine.refOf(key),
    apply: (change, applyOptions) => engine.apply(change, applyOptions),
    onPending: (handler) => listening(engine.onPending(watched(handler))),
    pending: () => engine.pending(),
    answer: (answer) => engine.answer(answer),
  });

  let connect: () => ReturnType<SyncConnect<never>>;
  if (connection.order === 'client') {
    if (!hasClientOrder(sync)) return null;
    connect = () => connection.connect({ id: documentId, signal, sync: clientView(sync) });
  } else {
    if (!hasServerOrder(sync)) return null;
    connect = () => connection.connect({ id: documentId, signal, sync: serverView(sync) });
  }

  // Called now, not a tick later: what `connect` subscribes before its first await is
  // listening before the document's first write.
  let returned: ReturnType<SyncConnect<never>> = undefined;
  try {
    returned = connect();
  } catch (error) {
    failed('connecting the sync')(error);
  }
  let ready: Promise<void> | null = null;
  if (returned && typeof returned === 'object' && 'ready' in returned) {
    ready = returned.ready;
    returned = returned.cleanup;
  }
  /** The cleanup `connect` gave, whenever it gives it; null for none, or when it failed. */
  let connecting = true;
  const cleanup: Promise<SyncCleanup | null> = Promise.resolve(returned)
    .then(
      (given) => given ?? null,
      (error: unknown) => {
        failed('connecting the sync')(error);
        return null;
      },
    )
    .finally(() => {
      connecting = false;
    });

  let ending: Promise<void> | null = null;
  return {
    ready,
    end(deadline) {
      return (ending ??= (async () => {
        // Nothing new is listened for. The engine still hands over a write asked for before.
        for (const stop of [...stops]) stop();
        lifetime.abort();

        const handlersDone = (async () => {
          while (running.size > 0) await Promise.all(running);
        })();
        if (running.size > 0 && !(await before(deadline, handlersDone))) {
          closedWhile('a sync handler was still running');
        }

        // The cleanup always runs, also one `connect` gives after the close; only waiting
        // for it has an end.
        const cleaned = cleanup.then((run) => run?.()).catch(failed('the sync cleanup'));
        if (deadline.aborted) return;
        if (!(await before(deadline, cleaned))) {
          closedWhile(
            connecting ? 'its sync was still connecting' : 'its sync cleanup was still running',
          );
        }
      })());
    },
  };
}

/** True once `work` settles; false when `deadline` aborts first. */
function before(deadline: AbortSignal, work: Promise<unknown>): Promise<boolean> {
  if (deadline.aborted) return Promise.resolve(false);
  return new Promise<boolean>((resolve) => {
    const late = (): void => resolve(false);
    deadline.addEventListener('abort', late, { once: true });
    void work.finally(() => {
      deadline.removeEventListener('abort', late);
      resolve(true);
    });
  });
}
