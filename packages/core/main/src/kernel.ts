import { printerNow } from './app-functions';
import { createBurstGate } from './bursts';
import { createDocumentChanges } from './changes';
import { createPageView, layoutFromEvent, NO_PENDING_PAGES, type PageView } from './page-view';
import { timerClock, type HostClock } from './clock';
import type { HostTextMeasurer } from './measurer';
import { createStore } from './store';
import {
  createPluginContext,
  markConnected,
  readWrapped,
  runSaveFollowUps,
  runWrapped,
  sliceKey,
  type ContextServices,
  type SessionPhase,
  type SessionRef,
} from './context';
import type { SliceLease } from './store';
import { cancellable } from './cancellable';
import { createEventHook } from './event-hook';
import { PluginError, toPluginError, toPluginErrorInfo, type PluginErrorCode } from './errors';
import { findPage } from './page-of';
import { isPdf } from './pdf-header';
import { permissionDenied, sessionAllows } from './permissions';
import { settle } from './settle';
import {
  createSettingsStore,
  type DeepPartial,
  type SettingsApi,
  type SettingsOf,
  type SettingsStore,
} from './settings';
import { planPlugins } from './order';
import { createScope, CancelledError, isCancelled, type Scope } from './scope';
import {
  connectSync,
  syncAtOpen,
  syncConnectionOf,
  syncOrderOf,
  tracksSync,
  type ViewerSync,
} from './sync-connection';
import {
  DocumentsToken,
  type AnyPlugin,
  type CapabilityToken,
  type CoreState,
  type DocumentHandle,
  type DocumentInfo,
  type DocumentMeta,
  type DocumentsCapability,
  type Engine,
  type GlobalState,
  type OpenDocumentOptions,
  type OpenDocumentResult,
  type OpenInput,
  type OpenSource,
  type DocumentOpenedEvent,
  type DocumentOpenFailedEvent,
  type DocumentLockedEvent,
  type DocumentClosedEvent,
  type DocumentIdChangedEvent,
  type DocumentActiveChangedEvent,
  type DocumentPagesChangedEvent,
  type DocumentUnsavedChangesChangedEvent,
  type HostFetch,
  type HostPrinter,
  type PageInfo,
  type PendingMeta,
  type Permission,
  type PreparedPrint,
  type PrintOptions,
  type PrintQuality,
  type PrintSheet,
  type StagedPrint,
  type PluginScope,
  type Unsubscribe,
  type UnlockOptions,
  type UrlSource,
  type RetryOptions,
  type SaveOptions,
  type GrantOpenRequest,
} from './types';
import {
  createPlatform,
  handOver,
  PlatformToken,
  saverOf,
  type HostPlatform,
  type SaveFileResult,
} from './platform';
import { VIEWER_DEFAULTS, VIEWER_WHOLE_SETTINGS, type ViewerSettings } from './viewer-settings';
import {
  CONTINUOUS_RENDER_POLICY,
  isLocalDocument,
  pageRefsEqual,
  grantOpenRequestOf,
  visitorIdentityRequestOf,
  type OpenInputGrant,
  type VisitorAnswers,
  type VisitorIdentityRequest,
  type DocumentEvent,
  type EngineRenderPolicy,
  type PageLayout,
  type PageRef,
  type PdfSaveMode,
  type PrintDpi,
} from '@embedpdf/engine-core/runtime';

const EMPTY_PAGES: readonly PageLayout[] = Object.freeze([]);

/**
 * How long the close of a document that tracks annotation records waits, in all, for its
 * edits to be finished and for the app's sync handlers and cleanup.
 */
const SYNC_CLOSE_WAIT_MS = 10_000;

/** Kernel lifecycle. Monotonic: created → starting → started, then destroying →
 *  destroyed; `failed` is a terminal branch off starting. */
export type KernelStatus =
  | 'created'
  | 'starting'
  | 'started'
  | 'failed'
  | 'destroying'
  | 'destroyed';

/**
 * The viewer: the engine, the plugins and the open documents. Its own settings
 * (`getSettings()`, `updateSettings()`, …) are what every document gets unless it says
 * otherwise, and what every plugin's colors fall back to (`viewer-settings.ts`).
 */
export interface Kernel extends SettingsApi<ViewerSettings> {
  readonly engine: Engine;
  readonly documents: DocumentsCapability;
  /**
   * Resolve a capability. For document-scoped tokens, `documentId` defaults to the active doc.
   * For a workspace token, a `documentId` gives the capability as seen from that document's
   * scope (`PluginDefinition.inScope`; the documents capability too): the same object on every call
   * while the document is open.
   */
  capability<T>(token: CapabilityToken<T>, documentId?: string): T;
  /**
   * Total sibling of `capability()`: `null` instead of throwing — no
   * provider, no document, or a document that isn't `ready` yet. This is the
   * method adapters subscribe to (`useKernelValue`-style): resolution is a
   * value derived from kernel state, not a pure function of its arguments —
   * a pending document's promotion changes the result while the id stays the
   * same, so caching a `capability()` call by id goes stale. The returned
   * instance is reference-stable per (plugin, document), so equality-cached
   * reads don't churn.
   */
  tryCapability<T>(token: CapabilityToken<T>, documentId?: string): T | null;
  /** A token's scope — adapters use this to decide whether to bind a document. */
  scopeOf(token: CapabilityToken<unknown>): PluginScope;
  /**
   * A plugin's settings calls, with or without a document open: settings belong to the plugin
   * as the app registered it, not to a document. For adapters (a settings hook renders before
   * the first document opens) and for an app that changes them before opening one. Throws
   * when no installed plugin provides `token`, or its plugin declares no settings.
   */
  settingsOf<C>(token: CapabilityToken<C>): SettingsApi<SettingsOf<C>>;
  subscribe(listener: () => void): Unsubscribe;
  getState(): GlobalState;
  getStatus(): KernelStatus;
  /** Idempotent: a second call joins the first. Throws after destroy(). */
  start(): Promise<void>;
  /**
   * Idempotent: every call returns the same promise. Joins an in-flight
   * start(), closes every document (their engine handles included), then
   * unwinds workspace resources. Never throws.
   */
  destroy(): Promise<void>;
}

const isDocumentScoped = (plugin: AnyPlugin) => plugin.scope === 'document';
const initialStateOf = (plugin: AnyPlugin): unknown => plugin.state?.();
/**
 * A document's public fields, one object per registry entry: the entries are replaced, never
 * changed, so the same entry gives the same object, and readers re-render only for their own.
 */
const infoByEntry = new WeakMap<DocumentMeta | PendingMeta, DocumentInfo>();
function documentInfoOf(entry: DocumentMeta | PendingMeta): DocumentInfo {
  let info = infoByEntry.get(entry);
  if (!info) {
    info = 'pages' in entry ? readyInfo(entry) : pendingInfo(entry);
    infoByEntry.set(entry, info);
  }
  return info;
}
const readyInfo = (meta: DocumentMeta): DocumentInfo =>
  Object.freeze({
    id: meta.id,
    name: meta.name,
    status: 'ready',
    pageCount: meta.pageCount,
    hasUnsavedChanges: meta.hasUnsavedChanges,
    ...(meta.identityRequest ? { identityRequest: meta.identityRequest } : {}),
    ...(meta.openRequest ? { openRequest: meta.openRequest } : {}),
  });
const pendingInfo = (meta: PendingMeta): DocumentInfo =>
  Object.freeze({
    id: meta.id,
    name: meta.name,
    status: meta.status,
    pageCount: 0,
    hasUnsavedChanges: false,
    ...(meta.status === 'locked' ? { passwordProvided: meta.passwordProvided ?? false } : {}),
    ...(meta.status === 'error' && meta.error !== undefined
      ? { error: toPluginErrorInfo(toPluginError('documents', meta.error)) }
      : {}),
    ...(meta.openRequest ? { openRequest: meta.openRequest } : {}),
  });

/**
 * What an open from a grant (`grant`) that failed with `error` waits for: the grant's
 * passphrase, or the visitor's answers. `share` says whether a passphrase was tried.
 */
function openRequestOf(error: unknown, grant: OpenInputGrant | null): GrantOpenRequest | undefined {
  if (!grant) return undefined;
  return grantOpenRequestOf(error, grant.passphrase !== undefined) ?? undefined;
}

/**
 * What `retry()` opens: the failed document's source, or, with the passphrase the visitor gave
 * (`RetryOptions`), the grant it opened with that passphrase.
 */
function retrySourceOf(
  source: OpenSource,
  grant: OpenInputGrant | null,
  options: RetryOptions | undefined,
): OpenSource {
  const { passphrase, visitorIdentity } = options ?? {};
  if (passphrase === undefined && visitorIdentity === undefined) return source;
  if (!grant) {
    throw new PluginError(
      'invalid-input',
      'documents',
      'only a document from a grant takes its passphrase or answers',
    );
  }
  return passphrase !== undefined ? { ...grant, passphrase } : grant;
}

/** Whether an event is a change to the document, one a download would carry. */
const changesDocument = (event: DocumentEvent): boolean =>
  event.type !== 'stream.desynced' &&
  event.type !== 'document.versioned' &&
  event.type !== 'signatures.prepared' &&
  event.type !== 'signatures.cancelled';

/** What a download's HTTP status says: the file isn't there, the user may not have it, or neither. */
const downloadErrorCode = (status: number): PluginErrorCode =>
  status === 404
    ? 'not-found'
    : status === 401 || status === 403
      ? 'permission-denied'
      : 'operation-failed';

/**
 * Download a URL source's file with the host's `fetch`, or the global one; its tab shows why
 * when the server says no, or answers with something that isn't a PDF.
 */
async function fetchUrlSource(
  source: UrlSource,
  signal: AbortSignal,
  hostFetch: HostFetch | undefined,
): Promise<OpenInput> {
  // Called as a plain function: the browser's own `fetch` refuses any other `this`.
  const fetchFile = hostFetch ?? (globalThis as { fetch?: HostFetch }).fetch;
  if (!fetchFile) {
    throw new PluginError('unsupported', 'documents', `can't download ${source.url}: no fetch()`);
  }
  const response = await fetchFile(source.url, { signal });
  if (!response.ok) {
    throw new PluginError(
      downloadErrorCode(response.status),
      'documents',
      `couldn't download ${source.url} (HTTP ${response.status})`,
    );
  }
  const bytes = new Uint8Array(await response.arrayBuffer());
  // Said here, where it's known: the engine says only that it couldn't open the file. A sign-in
  // page a server answers with instead is the usual one.
  if (!isPdf(bytes)) {
    throw new PluginError('invalid-input', 'documents', `${source.url} isn't a PDF`);
  }
  return { kind: 'bytes', ...(source.id !== undefined ? { id: source.id } : {}), bytes };
}

const isUrlSource = (source: OpenInput | UrlSource): source is UrlSource => source.kind === 'url';

const noLayer = () =>
  new PluginError('unsupported', 'documents', 'only the local engine gives a layer to download');

/** How a print comes out at each tier, one object each, so readers can compare them with `Object.is`. */
const PRINT_STANDARD: PrintQuality = Object.freeze({ kind: 'images', dpi: 150 });
const PRINT_HIGH: Extract<PrintQuality, { kind: 'images' }> = Object.freeze({
  kind: 'images',
  dpi: 300,
});
const PRINT_PDF: PrintQuality = Object.freeze({ kind: 'pdf' });

/** The PDF as the engine writes it, with every change. */
const readPdf =
  (mode: PdfSaveMode | undefined) =>
  (handle: DocumentHandle): Promise<Uint8Array> =>
    handle.download(mode !== undefined ? { mode } : undefined);

/** Whether `error` says that the user, or the caller's signal, cancelled: an `AbortError`. */
const isCancel = (error: unknown): boolean =>
  toPluginError('documents', error).code === 'operation-cancelled';

/** A saved document's file name: the document's name, ending in `.pdf`. */
function pdfNameOf(name: string | null | undefined): string {
  if (!name) return 'document.pdf';
  return /\.pdf$/i.test(name) ? name : `${name}.pdf`;
}

/** One print being staged: the document, its pages, what prints beside them, the job's name. */
interface PrintJob {
  readonly handle: DocumentHandle;
  readonly pages: readonly PageInfo[];
  readonly layers: { readonly includeAnnotations: boolean; readonly includeFormFields: boolean };
  readonly name: string;
  readonly options: PrintOptions;
}

/**
 * The documents capability as seen from inside one document's scope: every call whose document
 * is optional uses that document instead of the active one. The rest is the registry itself.
 */
const documentsInScope = (
  documents: DocumentsCapability,
  documentId: string,
): DocumentsCapability => ({
  ...documents,
  get: (id = documentId) => documents.get(id),
  download: (id = documentId, options) => documents.download(id, options),
  downloadLayer: (id = documentId, options) => documents.downloadLayer(id, options),
  save: (id = documentId, options) => documents.save(id, options),
  canDownload: (id = documentId) => documents.canDownload(id),
  preparePrint: (id = documentId, options) => documents.preparePrint(id, options),
  print: (id = documentId, options) => documents.print(id, options),
  getPrintQuality: (id = documentId) => documents.getPrintQuality(id),
  canPrint: (id = documentId) => documents.canPrint(id),
  listPages: (id = documentId) => documents.listPages(id),
  getPage: (page, id = documentId) => documents.getPage(page, id),
  getPageIndex: (ref, id = documentId) => documents.getPageIndex(ref, id),
  getRevision: (id = documentId) => documents.getRevision(id),
});

/** The stable id an input implies, if it carries one ('bytes'/'layerBytes'/'id'). */
const idOfInput = (input: OpenInput | UrlSource): string | null =>
  'id' in input && typeof input.id === 'string' ? input.id : null;

/** A save whose file is with who saves it. */
interface HandOver {
  /** The newest change in a file read for it: the one handed over, or one read since. */
  changesRead: number;
  /** Whether it ended, with the file saved. */
  worked: boolean;
}

/**
 * Everything one open document owns, in one place: the engine handle, the
 * resource scope (event subs, slices, plugin cleanups, the handle's own
 * close), the capability instances, and the in-flight lifecycle operation.
 * The session is the document's lifecycle; the store's `documents`/`pending`
 * entries are its UI projection.
 *
 *   opening — resolving the source, waiting for the id's previous document to close, opening
 *             the engine document or connecting sync
 *   locked  — parked on a password; the scope already owns handle.close
 *   bringup — creating document state and connecting plugins before publication
 *   ready   — committed; the only phase adapters resolve capabilities in
 *   error   — open failed after the slot was reserved; resources disposed
 *   closing — close() won; unpublished, joining the operation, disposing; another document
 *             may take the id
 */
interface DocumentSession extends SessionRef {
  name?: string;
  /** What `open()` was called with, so a failed tab can `retry()`. */
  source: OpenSource | null;
  /** The grant the source opened (`{ kind: 'grant' }`), once a function source gave it. */
  grantInput: OpenInputGrant | null;
  openOptions: OpenDocumentOptions | undefined;
  /**
   * The `sync` this open decided on: the document's own, else the viewer's at that moment,
   * with the `connect` a connection had then. The engine opened with its order, so the same
   * one connects before plugins are created, including after an unlock.
   */
  sync: ViewerSync | undefined;
  phase: SessionPhase;
  /** The document that had this id before, until its close has finished ({@link claimId}). */
  waitsFor: DocumentSession | null;
  /** In-flight open/unlock — close() cancels, then joins this before disposing,
   *  so "close resolved" means "no producer is still acquiring resources". */
  operation: Promise<unknown> | null;
  /** The current engine call, retained so close() can abort real worker-side
   *  work instead of waiting for it to land at a checkpoint. */
  engineOp: { abort(reason?: unknown): void } | null;
  cancel: AbortController;
  capabilities: Map<AnyPlugin, unknown>;
  /**
   * The plugins whose `create()` is running. A read that reaches one of them meanwhile finds
   * no capability yet, instead of building it a second time. (Listeners can't cause one: the
   * store holds its notifications while a document's plugins are built.)
   */
  building: Set<AnyPlugin>;
  /** Workspace capabilities as seen from this document's scope (`PluginDefinition.inScope`), by token. */
  views: Map<CapabilityToken<unknown>, unknown>;
  /** `connect` halves of `create()`, run once every instance of the document is built. */
  connectors: Map<AnyPlugin, () => void>;
  /** The edits being finished before the close, once a close that waits for them began. */
  finishing: Promise<void> | null;
  /** The end of what the close waits for (`SYNC_CLOSE_WAIT_MS`), from its first wait on. */
  closeWait: { readonly signal: AbortSignal; cancel(): void } | null;
  /** The save whose file is with who saves it, until that ended. */
  handingOver: HandOver | null;
  /** How many changes the document has had since it opened: a download that read them all clears `hasUnsavedChanges`. */
  changeCount: number;
  /**
   * How many changes the document has had since it opened, on any engine and from any session:
   * a prepared print that saw fewer is prepared again before it prints.
   */
  changesSeen: number;
  close(): Promise<void>;
}

let instanceCounter = 0;

/** Engine rejections carry AbortError when close() aborts the live call;
 *  match structurally so test fakes with plain promises still work. */
const isAbortLike = (error: unknown): boolean =>
  error instanceof Error && error.name === 'AbortError';

/**
 * Assemble a kernel from an engine + plugins.
 *
 *   planPlugins        — validate dependencies, order them
 *   resolveCapability  — workspace singletons (or their view from a document's scope),
 *                        or per-document instances built lazily
 *   settings           — one store per plugin registration, built up front, shared
 *                        by its instances and readable with no document
 *   document lifecycle — one DocumentSession per document: transactional open
 *                        (publish-last), one idempotent close for every phase
 *   start / destroy    — explicit status machine; destroy closes everything
 *
 * The kernel closes every handle it opened; it never destroys the engine —
 * ownership follows acquisition, and the engine was handed in by the caller.
 */
export function createKernel(config: {
  engine: Engine;
  plugins: AnyPlugin[];
  /** The viewer's own settings, over `VIEWER_DEFAULTS`: what `resetSettings()` goes back to. */
  settings?: DeepPartial<ViewerSettings>;
  /** Observability seam: teardown, listener and join failures land here. Default: console.error. */
  report?: (error: unknown) => void;
  /**
   * The host's time: what plugins' `ctx.clock` schedules on. A browser passes
   * `browserClock()` from `@embedpdf/web`, for frames. Default: `timerClock`,
   * timers and no frames.
   */
  clock?: HostClock;
  /**
   * The host's print dialog: where `documents.print()` sends the pages when the app's settings
   * give no `printer` of their own. A browser passes `browserPrinter()` from `@embedpdf/web`.
   * Without either, nothing prints (`canPrint()` is false).
   */
  printer?: HostPrinter;
  /**
   * The host's text measuring: what plugins' `ctx.measurer` measures with. A browser passes
   * `browserTextMeasurer()` from `@embedpdf/web`. Without one, `ctx.measurer` is `null`.
   */
  measurer?: HostTextMeasurer;
  /**
   * How a `{ kind: 'url' }` source downloads, where the app's settings give no `fetch` of their
   * own: `fetch`'s own shape, called with the URL and the document's cancel `signal`, and again
   * on `retry()`. Yours adds headers or cookies. Default: the global `fetch`.
   */
  fetch?: HostFetch;
  /**
   * The host's way out of the viewer: which addresses in a document may open, and how one opens,
   * a file saves and a document's message shows where the app's settings give no `openUri`, no
   * `saveFile` and no `alert`. A browser passes `browserPlatform()` from `@embedpdf/web`. Without
   * one no address opens, also not with the app's `openUri`, and only the app's `saveFile` and
   * `alert` save and show anything.
   */
  platform?: HostPlatform;
}): Kernel {
  const { engine, plugins } = config;
  const report = config.report ?? ((error: unknown) => console.error('[kernel]', error));
  const clock = config.clock ?? timerClock;
  const store = createStore(report);
  const plan = planPlugins(plugins);
  const documentScopedPlugins = plan.ordered.filter(isDocumentScoped);

  const workspaceCapabilities = new Map<CapabilityToken<unknown>, unknown>();
  const workspaceLeases = new Map<AnyPlugin, SliceLease<unknown>>();
  const workspaceConnectors = new Map<AnyPlugin, () => void>();
  const workspaceCancel = new AbortController();
  const workspaceScope = createScope(report);
  /** The platform as `documentId` sees it: what it opens is from that document. */
  const platformFor = (documentId: string | null) =>
    createPlatform({
      host: config.platform,
      functions: () => viewerSettings.api.getSettings(),
      report,
      documentId,
    });
  /** How each workspace capability looks from inside a document's scope, by token. The
   *  documents and the platform are built in, so their views are declared here; plugins declare
   *  theirs. */
  const inScopeByToken = new Map<CapabilityToken<unknown>, NonNullable<AnyPlugin['inScope']>>([
    [DocumentsToken, documentsInScope],
    [PlatformToken, (_platform, documentId: string) => platformFor(documentId)],
  ]);
  for (const plugin of plan.ordered) {
    if (plugin.token && plugin.inScope && !isDocumentScoped(plugin)) {
      inScopeByToken.set(plugin.token, plugin.inScope);
    }
  }

  // ── lifecycle events (the kernel primitive; disposed at destroy) ──────────
  const opened = createEventHook<DocumentOpenedEvent>(report);
  const openFailed = createEventHook<DocumentOpenFailedEvent>(report);
  const locked = createEventHook<DocumentLockedEvent>(report);
  const closed = createEventHook<DocumentClosedEvent>(report);
  const idChanged = createEventHook<DocumentIdChangedEvent>(report);
  const activeChanged = createEventHook<DocumentActiveChangedEvent>(report);
  const pagesChanged = createEventHook<DocumentPagesChangedEvent>(report);
  const unsavedChangesChanged = createEventHook<DocumentUnsavedChangesChangedEvent>(report);
  workspaceScope.defer(() => {
    for (const hook of [
      opened,
      openFailed,
      locked,
      closed,
      idChanged,
      activeChanged,
      pagesChanged,
      unsavedChangesChanged,
    ])
      hook.destroy();
  });
  /** The active document as `onActiveChanged` last gave it. */
  let announcedActiveId: string | null = null;
  let isWritingCore = false;
  /**
   * Every core write goes through here so an active-tab change is observed exactly once, also
   * when `written` or a subscriber changes it again: the outermost write says it at the end.
   * `written` runs once the state has changed, before the store's subscribers read it.
   */
  const setCore = (patch: Partial<CoreState>, written?: () => void): void => {
    const isNested = isWritingCore;
    isWritingCore = true;
    const release = store.hold();
    try {
      store.setCore(patch);
      written?.();
    } finally {
      release();
      isWritingCore = isNested;
    }
    const { activeId } = store.getCore();
    if (isNested || activeId === announcedActiveId) return;
    const previousDocumentId = announcedActiveId;
    announcedActiveId = activeId;
    activeChanged.emit({ documentId: activeId, previousDocumentId });
  };
  const sessions = new Map<string, DocumentSession>();
  /**
   * The last save of each document id that began, settled once it ended: the next one waits for
   * it. Kept by id, since an upload goes on when its document closes, and the app may store the
   * one that opens under the same id in the same place.
   */
  const lastSaves = new Map<string, Promise<void>>();

  let status: KernelStatus = 'created';
  let startPromise: Promise<void> | null = null;
  let destroyPromise: Promise<void> | null = null;

  const guardUsable = (what: string) => {
    if (status === 'failed' || status === 'destroying' || status === 'destroyed') {
      throw new Error(`[kernel] ${what} on a ${status} kernel`);
    }
  };

  // ── sessions ─────────────────────────────────────────────────────────────────

  const checkpoint = (session: DocumentSession) => {
    if (session.cancel.signal.aborted) {
      throw new CancelledError(`closed while opening: ${session.id}`);
    }
  };

  /**
   * Await an engine/network call under the session's cancellation:
   *   - the call is retained so close() can abort real worker-side work
   *     (`AbortablePromise`), and
   *   - the await races the cancellation, so close()'s join never blocks on a
   *     call that cannot be aborted (a plain-promise engine, a stuck fetch).
   * When cancellation wins but the call later lands anyway, `onLateResult`
   * routes the result into the session scope — whose late-defer rule runs it
   * immediately after disposal — so a late-arriving resource cannot leak.
   * (Plugin inits are deliberately not raced: they are first-party code that
   * close() joins to completion; only unbounded external waits are raced.)
   */
  async function engineCall<T>(
    session: DocumentSession,
    call: Promise<T>,
    onLateResult?: (value: T) => void | Promise<void>,
  ): Promise<T> {
    const abortable = call as Promise<T> & { abort?: (reason?: unknown) => void };
    session.engineOp = typeof abortable.abort === 'function' ? (abortable as never) : null;
    const signal = session.cancel.signal;
    let onAbort: (() => void) | undefined;
    const cancellation = new Promise<never>((_, reject) => {
      onAbort = () => reject(new CancelledError(`closed while opening: ${session.id}`));
      if (signal.aborted) onAbort();
      else signal.addEventListener('abort', onAbort, { once: true });
    });
    try {
      return await Promise.race([call, cancellation]);
    } catch (error) {
      if (isCancelled(error)) {
        void call.then(
          (value) => {
            if (onLateResult) session.scope.defer(() => onLateResult(value));
          },
          () => {}, // the abandoned call's own rejection is not separately actionable
        );
      }
      throw error;
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
      session.engineOp = null;
    }
  }

  function createSession(id: string, name: string | undefined): DocumentSession {
    const cancel = new AbortController();
    // What the queue stages shows in the page list before anything else hears of it.
    const changes = createDocumentChanges({
      handle: () => session.handle,
      notify: () => {
        refreshPages(session);
        store.notify();
      },
      report,
    });
    const session: DocumentSession = {
      id,
      instanceId: `${id}#${++instanceCounter}`,
      name,
      source: null,
      grantInput: null,
      openOptions: undefined,
      sync: undefined,
      phase: 'opening',
      handle: null,
      stagedMeta: null,
      scope: createScope(report),
      waitsFor: null,
      operation: null,
      engineOp: null,
      cancel,
      signal: cancel.signal,
      capabilities: new Map(),
      building: new Set(),
      views: new Map(),
      connectors: new Map(),
      finishing: null,
      closeWait: null,
      leases: new Map(),
      settleFlushes: new Set(),
      downloadWraps: [],
      saveFollowUps: [],
      handingOver: null,
      printWraps: [],
      changes,
      pageView: createPageView({ changes, report }),
      changeCount: 0,
      changesSeen: 0,
      close: () => closeSession(session),
    };
    // A download waits for every change: open holds are sent, and the answers awaited.
    session.settleFlushes.add(() => session.changes.settle());
    session.scope.defer(() => session.changes.close());
    session.scope.defer(() => session.closeWait?.cancel());
    return session;
  }

  /** The signal that ends what this document's close waits for; its time runs from the first call. */
  function closeWaitOf(session: DocumentSession): AbortSignal {
    if (!session.closeWait) {
      const ended = new AbortController();
      session.closeWait = {
        signal: ended.signal,
        cancel: clock.after(SYNC_CLOSE_WAIT_MS, () => ended.abort()),
      };
    }
    return session.closeWait.signal;
  }

  /**
   * A document that tracks annotation records finishes the edits already made before it
   * closes, as a download does: what its plugins hold back is sent and the engine's answers
   * are awaited, so each edit reaches the document's sync handlers. Start the flushes while
   * the tab is still there, then take it away before yielding to the caller. The plugins
   * keep their leases until their queues and the writes those queues sent have finished.
   */
  function finishEdits(session: DocumentSession): Promise<void> | null {
    if (session.finishing) return session.finishing;
    if (session.phase !== 'ready' || !session.handle || !tracksSync(session.handle)) return null;
    session.finishing = settle(session.settleFlushes, [closeWaitOf(session)], report, () =>
      session.changes.finish(),
    ).catch(() => {
      report(
        new PluginError(
          'operation-failed',
          'documents',
          `"${session.id}" closed before its edits were finished`,
        ),
      );
    });
    session.changes.stopInput();
    session.stagedMeta = store.getCore().documents[session.id] ?? session.stagedMeta;
    session.phase = 'closing';
    unpublishSlot(session.id);
    return session.finishing;
  }

  /** The edits being finished under the session's id: its own, or those of the one it waits for. */
  const finishingOf = (session: DocumentSession): Promise<void> | null =>
    finishEdits(session) ?? (session.waitsFor && finishingOf(session.waitsFor));

  /**
   * Give the session its id. An open document keeps its own, so a second one is refused. One
   * that is closing gives it up: the session has its tab at once, and the engine opens its
   * document when that close has finished ({@link waitForClose}).
   */
  function claimId(session: DocumentSession, id: string): void {
    const holder = sessions.get(id);
    if (holder && holder.phase !== 'closing') {
      throw new PluginError('conflict', 'documents', `document already open: ${id}`);
    }
    sessions.set(id, session);
    if (!holder) return;
    session.waitsFor = holder;
    // Let go of the holder as soon as it has closed: its bytes are free to go.
    const closing = holder.close().then(() => {
      session.waitsFor = null;
    });
    // The session's own close ends after that one, so the next to take the id waits for both.
    session.scope.defer(() => closing);
  }

  /** Wait for the close of the document that had the id. Closing the session ends the wait at once. */
  const waitForClose = (session: DocumentSession, holder: DocumentSession): Promise<void> =>
    engineCall(session, holder.close());

  /** One transition at a time per session (open, then possibly unlock). */
  function beginOperation<T>(session: DocumentSession, run: () => Promise<T>): Promise<T> {
    if (session.operation) {
      throw new Error(`[documents] "${session.id}" already has an active transition`);
    }
    const operation = run().finally(() => {
      if (session.operation === operation) session.operation = null;
    });
    session.operation = operation;
    return operation;
  }

  /** Atomic ticket → real-id reconciliation: the sessions map, the store slot,
   *  order position, and activation all move together, or not at all. */
  function rekeySession(session: DocumentSession, nextId: string): void {
    const previousId = session.id;
    if (previousId === nextId) return;
    const core = store.getCore();
    claimId(session, nextId);
    sessions.delete(previousId);
    session.id = nextId;
    session.views.clear(); // a view is bound to the id it was built for
    const slot = core.pending[previousId];
    if (slot) {
      const { [previousId]: _moved, ...pending } = core.pending;
      setCore(
        {
          pending: { ...pending, [nextId]: { ...slot, id: nextId } },
          order: core.order.map((id) => (id === previousId ? nextId : id)),
          activeId: core.activeId === previousId ? nextId : core.activeId,
        },
        // First of all, so whoever keeps the id has the new one when anything reads again.
        () => idChanged.emit({ documentId: nextId, previousDocumentId: previousId }),
      );
      checkpoint(session); // a listener may have closed it
    }
  }

  const closingSessions = new WeakMap<DocumentSession, Promise<void>>();
  function closeSession(session: DocumentSession): Promise<void> {
    const inFlight = closingSessions.get(session);
    if (inFlight) return inFlight;
    // Taking the tab away can itself ask for a close. Publish the shared wait first.
    let join!: (work: Promise<void>) => void;
    const closing = new Promise<void>((resolve) => {
      join = resolve;
    });
    closingSessions.set(session, closing);
    join(disposeSession(session));
    return closing;
  }

  async function disposeSession(session: DocumentSession): Promise<void> {
    const finishing = finishEdits(session);
    if (finishing) await finishing;
    else {
      session.phase = 'closing';
      unpublishSlot(session.id);
    }
    for (const lease of session.leases.values()) lease.revoke(); // write authority ends now
    // Cancel, join the producer, then drain its resources — in that order.
    // After the join, no known producer can register more resources; the
    // scope's late-defer rule covers anything unknowable.
    const reason = new CancelledError(`closed while opening: ${session.id}`);
    session.cancel.abort(reason);
    session.engineOp?.abort(reason);
    await session.operation?.catch((error) => {
      if (!isCancelled(error) && !isAbortLike(error)) report(error);
    });
    await session.scope.destroy();
    if (hasId(session)) sessions.delete(session.id);
    session.views.clear();
    closed.emit({ documentId: session.id });
  }

  // ── store projection (publish/unpublish) ─────────────────────────────────────

  function nextActiveDocument(core: CoreState, removedId: string): string | null {
    if (core.activeId !== removedId) return core.activeId;
    const index = core.order.indexOf(removedId);
    const remaining = core.order.filter((id) => id !== removedId);
    return remaining.length === 0 ? null : (remaining[Math.max(0, index - 1)] ?? remaining[0]);
  }

  function publishPendingSlot(session: DocumentSession, activate: boolean): void {
    const core = store.getCore();
    setCore({
      pending: {
        ...core.pending,
        [session.id]: { id: session.id, name: session.name, status: 'loading' },
      },
      // A failed document opened again (`retry()`) keeps its place.
      order: core.order.includes(session.id) ? core.order : [...core.order, session.id],
      activeId: activate || core.activeId === null ? session.id : core.activeId,
    });
  }

  function publishLocked(session: DocumentSession, passwordProvided: boolean): void {
    const core = store.getCore();
    setCore({
      pending: {
        ...core.pending,
        [session.id]: { id: session.id, name: session.name, status: 'locked', passwordProvided },
      },
    });
    locked.emit({ documentId: session.id, passwordProvided });
  }

  function publishError(session: DocumentSession, error: unknown): void {
    const core = store.getCore();
    const openRequest = openRequestOf(error, session.grantInput);
    setCore({
      pending: {
        ...core.pending,
        [session.id]: {
          id: session.id,
          name: session.name,
          status: 'error',
          error,
          ...(openRequest ? { openRequest } : {}),
        },
      },
    });
    openFailed.emit({
      documentId: session.id,
      error: toPluginErrorInfo(toPluginError('documents', error)),
    });
  }

  function unpublishSlot(id: string): void {
    const core = store.getCore();
    if (!core.pending[id] && !core.documents[id]) return;
    const { [id]: _pending, ...pending } = core.pending;
    const { [id]: _document, ...documents } = core.documents;
    setCore({
      pending,
      documents,
      order: core.order.filter((other) => other !== id),
      activeId: nextActiveDocument(core, id),
    });
  }

  /** The one ready transition: swap the pending slot for the staged meta and
   *  announce `onOpened`. Everything before this is unpublished and rolls
   *  back by disposing the session scope; nothing after this can fail. */
  function commitReady(session: DocumentSession): void {
    session.phase = 'ready';
    session.pageView.refresh();
    const meta = pageMetaOf(session.stagedMeta!, session.pageView.current());
    const core = store.getCore();
    const { [session.id]: _resolved, ...pending } = core.pending;
    setCore({ documents: { ...core.documents, [session.id]: meta }, pending });
    // A grant that asks before the first change: a change waiting for the answers shows
    // on the document until the visitor gives them or declines.
    // A passphrase or questions the grant got after it opened show the same way, until given.
    const grant = session.handle?.grant;
    if (grant) {
      session.scope.defer(
        grant.onIdentityRequested((request) => setIdentityRequest(session, request)),
      );
      session.scope.defer(grant.onOpenRequested((request) => setOpenRequest(session, request)));
    }
    opened.emit({ documentId: session.id, info: documentInfoOf(meta) });
  }

  /** `meta` with the pages a page view shows: its revision moves when the pages do. */
  function pageMetaOf(meta: DocumentMeta, view: PageView): DocumentMeta {
    const { pages, labels, pending } = view;
    if (meta.pages === pages && meta.pageLabels === labels && meta.pendingPages === pending) {
      return meta;
    }
    return {
      ...meta,
      pageCount: pages.length,
      pages,
      pageLabels: labels,
      pendingPages: pending,
      pagesSequence: meta.pages === pages ? meta.pagesSequence : meta.pagesSequence + 1,
    };
  }

  /** Whether the session has its id: another document can take that of a closing one. */
  const hasId = (session: DocumentSession): boolean => sessions.get(session.id) === session;

  /**
   * The session's document as the store shows it: undefined until it's ready, and once it
   * closed, also when its id is another document's by then. An answer that arrives late goes
   * through this, never to whatever has the id.
   */
  const publishedOf = (session: DocumentSession): DocumentMeta | undefined =>
    hasId(session) ? store.getCore().documents[session.id] : undefined;

  /**
   * Show the document's pages as its page view has them now: after each of
   * the engine's events, and each time a change is staged or answered.
   * `onPagesChanged` tells when the pages moved, not when only which of them
   * the engine has did.
   */
  function refreshPages(session: DocumentSession): void {
    const view = session.pageView.refresh();
    if (!view) return;
    const now = store.getCore();
    const existing = publishedOf(session);
    if (!existing) return; // not published yet (commitReady publishes the view), or closed
    const updated = pageMetaOf(existing, view);
    if (updated === existing) return;
    setCore({ documents: { ...now.documents, [session.id]: updated } });
    if (updated.pages === existing.pages) return;
    pagesChanged.emit({
      documentId: session.id,
      pagesSequence: updated.pagesSequence,
      pages: updated.pages,
    });
  }

  /** Show, or stop showing, that the grant asks before the document goes on. */
  function setOpenRequest(session: DocumentSession, request: GrantOpenRequest | null): void {
    const core = store.getCore();
    const published = publishedOf(session);
    if (!published || (published.openRequest ?? null) === request) return;
    const { openRequest: _shown, ...rest } = published;
    setCore({
      documents: {
        ...core.documents,
        [session.id]: request ? { ...rest, openRequest: request } : rest,
      },
    });
  }

  /** Give a ready document's grant what it asks (`openRequest`): it goes on as the same visitor. */
  async function resumeGrant(session: DocumentSession, options: RetryOptions | undefined) {
    const grant = session.handle!.grant!;
    const { passphrase, visitorIdentity } = options ?? {};
    try {
      await grant.resume({
        ...(passphrase !== undefined ? { passphrase } : {}),
        ...(visitorIdentity !== undefined ? { visitorIdentity } : {}),
      });
    } catch (error) {
      // Still asked: the request shows what's wrong or missing.
      setOpenRequest(session, grant.openRequest);
      throw toPluginError('documents', error);
    }
    setOpenRequest(session, grant.openRequest);
    return openedResult(session);
  }

  /** Show, or stop showing, that a change waits for the visitor's answers. */
  function setIdentityRequest(
    session: DocumentSession,
    request: VisitorIdentityRequest | null,
  ): void {
    const core = store.getCore();
    const published = publishedOf(session);
    if (!published || (published.identityRequest ?? null) === request) return;
    const { identityRequest: _shown, ...rest } = published;
    setCore({
      documents: {
        ...core.documents,
        [session.id]: request ? { ...rest, identityRequest: request } : rest,
      },
    });
  }

  async function identify(id: string, answers: VisitorAnswers): Promise<void> {
    const session = readySession(id, 'identify');
    const grant = session.handle!.grant;
    if (!grant) {
      throw new PluginError('invalid-input', 'documents', `${id} isn't from a grant`);
    }
    try {
      await grant.identify(answers);
    } catch (error) {
      // Still asked: the request shows what's missing or can't be taken.
      const request = visitorIdentityRequestOf(error);
      if (request) setIdentityRequest(session, request);
      throw toPluginError('documents', error);
    }
    setIdentityRequest(session, grant.identityRequest);
  }

  function declineIdentity(id: string): void {
    const session = readySession(id, 'decline');
    session.handle!.grant?.decline();
    setIdentityRequest(session, null);
  }

  /**
   * The document changed, or a download read every change it had: set `hasUnsavedChanges` and
   * announce a flip. Before the document is published, its staged meta carries the flag.
   */
  function setUnsavedChanges(session: DocumentSession, hasUnsavedChanges: boolean): void {
    const core = store.getCore();
    const published = publishedOf(session);
    if (!published) {
      if (session.stagedMeta && session.stagedMeta.hasUnsavedChanges !== hasUnsavedChanges) {
        session.stagedMeta = { ...session.stagedMeta, hasUnsavedChanges };
      }
      return;
    }
    if (published.hasUnsavedChanges === hasUnsavedChanges) return;
    setCore({
      documents: { ...core.documents, [session.id]: { ...published, hasUnsavedChanges } },
    });
    unsavedChangesChanged.emit({ documentId: session.id, hasUnsavedChanges });
  }

  // ── capability resolution ────────────────────────────────────────────────────

  const sessionOf = (documentId?: string): DocumentSession | null => {
    const id = documentId ?? store.getCore().activeId;
    return id ? (sessions.get(id) ?? null) : null;
  };

  /** The handle plugins may touch: bring-up or ready — never locked, never
   *  a handle whose close already won. */
  const documentHandle = (documentId?: string): DocumentHandle | null => {
    const session = sessionOf(documentId);
    if (!session) return null;
    return session.phase === 'bringup' || session.phase === 'ready' ? session.handle : null;
  };

  /** The session a per-document verb acts on: `documentId`, or the active document. */
  function readySession(documentId: string | undefined, verb: string): DocumentSession {
    const session = sessionOf(documentId);
    if (!session || !documentHandle(session.id)) {
      throw new PluginError('not-ready', 'documents', `no open document to ${verb}`);
    }
    return session;
  }

  const allowsOn = (documentId: string | undefined, permission: Permission): boolean => {
    const handle = documentHandle(documentId);
    return handle ? sessionAllows(handle.security, permission) : false;
  };

  /**
   * Read the document's file, with everything the user sees: let it settle (what its plugins
   * held back is sent and answered, settle.ts), then read it inside every `aroundDownload` wrap
   * (the document's own save actions). `changesRead` is the change count the bytes have: while
   * it's still the document's, nothing changed since. Closing the document, or `signal`, cancels
   * it.
   */
  async function readFile(
    session: DocumentSession,
    signal: AbortSignal | undefined,
    verb: string,
    read: (handle: DocumentHandle) => Promise<Uint8Array>,
    { saving }: { readonly saving: boolean },
  ): Promise<{ bytes: Uint8Array; changesRead: number }> {
    await settle(session.settleFlushes, [signal, session.signal], report);
    // The same document, even if another became active while it settled.
    const handle = documentHandle(session.id);
    if (!handle) throw new PluginError('not-ready', 'documents', `no open document to ${verb}`);
    let changesRead = -1;
    const bytes = await readWrapped(
      session.downloadWraps,
      () => {
        changesRead = session.changeCount;
        return cancellable('documents', signal, read(handle));
      },
      saving,
    );
    return { bytes, changesRead };
  }

  /**
   * Read the document's file for whoever asked for its bytes: refused without `doc.download`. A
   * read that saw every change the document had clears `hasUnsavedChanges`; a change during the
   * read, or after it (a did-save script), keeps it.
   *
   * An app may read the file again inside its `saveFile`, to store only its layer, and nothing
   * tells that read from one elsewhere. So every read during a save is part of it: whether its
   * changes are saved, and the document's did-save action, wait for the end of the save. Taking
   * one that isn't for part of it says "unsaved" a while longer; the other way around, changes
   * whose upload fails would count as saved.
   */
  async function downloadFile(
    documentId: string | undefined,
    signal: AbortSignal | undefined,
    verb: string,
    read: (handle: DocumentHandle) => Promise<Uint8Array>,
    refuse?: (handle: DocumentHandle) => PluginError | null,
  ): Promise<Uint8Array> {
    const session = readySession(documentId, verb);
    if (!allowsOn(session.id, 'doc.download')) {
      throw permissionDenied('documents', 'doc.download', `documents.${verb}`);
    }
    const refusal = refuse?.(session.handle!);
    if (refusal) throw refusal;
    try {
      const save = session.handingOver;
      const { bytes, changesRead } = await readFile(session, signal, verb, read, {
        saving: save !== null,
      });
      if (save && !save.worked) save.changesRead = Math.max(save.changesRead, changesRead);
      else if (changesRead === session.changeCount) setUnsavedChanges(session, false);
      return bytes;
    } catch (error) {
      throw toPluginError('documents', error);
    }
  }

  /**
   * Save the document: read its file, give it to who saves it, and only once that worked run
   * what follows a save (the document's did-save action) and clear `hasUnsavedChanges`. The
   * hand-over is outside every `aroundDownload` wrap: an upload takes its time, and the
   * document's links and buttons wait for whatever runs in one.
   *
   * One save of a document id at a time, also when the document closed and opened again in
   * between: an older file never lands on a newer one. Until the file is handed over, `signal`
   * and closing the document stop the save; after that it is the saver's, and runs to its end.
   */
  async function saveDocument(
    documentId: string | undefined,
    { mode, signal, saveFile }: SaveOptions = {},
  ): Promise<SaveFileResult> {
    const session = readySession(documentId, 'save');
    if (!allowsOn(session.id, 'doc.download')) {
      throw permissionDenied('documents', 'doc.download', 'documents.save');
    }
    /** Who saves it, asked again once the file is there: the app may have changed its own. */
    const saver = () =>
      saverOf(config.platform, saveFile ?? viewerSettings.api.getSettings().saveFile);
    saver(); // refuses before anything runs when nobody saves files
    /** `task`, given up when the caller cancels or the document closes. */
    const untilStopped = <T>(task: Promise<T>): Promise<T> =>
      cancellable('documents', signal, cancellable('documents', session.signal, task));
    const { id } = session;
    const before = lastSaves.get(id) ?? Promise.resolve();
    let ended!: () => void;
    const thisSave = new Promise<void>((resolve) => (ended = resolve));
    const lastSave = before.then(() => thisSave);
    lastSaves.set(id, lastSave);
    void lastSave.then(() => {
      if (lastSaves.get(id) === lastSave) lastSaves.delete(id);
    });
    try {
      await untilStopped(before);
      const { bytes, changesRead } = await untilStopped(
        readFile(session, signal, 'save', readPdf(mode), { saving: true }),
      );
      const file = new File([bytes as Uint8Array<ArrayBuffer>], pdfNameOf(session.name), {
        type: 'application/pdf',
      });
      const saveIt = saver();
      const save: HandOver = { changesRead, worked: false };
      session.handingOver = save;
      let result: SaveFileResult;
      try {
        result = await handOver(saveIt, file, { documentId: id, kind: 'document' });
        save.worked = result.status === 'saved';
      } finally {
        session.handingOver = null;
      }
      if (save.worked && !session.signal.aborted) {
        await runSaveFollowUps(session.saveFollowUps, session.signal, report);
        if (save.changesRead === session.changeCount) setUnsavedChanges(session, false);
      }
      return result;
    } catch (error) {
      throw toPluginError('documents', error);
    } finally {
      ended();
    }
  }

  // ── printing ─────────────────────────────────────────────────────────────

  /** Where prints go now: the app's printer, else the host's. */
  const currentPrinter = (): HostPrinter | null =>
    viewerSettings.api.getSettings().printer ?? config.printer ?? null;

  const canPrintOn = (documentId: string | undefined): boolean =>
    currentPrinter() !== null && allowsOn(documentId, 'doc.print');

  /**
   * How a print comes out: the PDF copy with `doc.print.high`, a right to keep the copy (every
   * print dialog can save it as a file) and a printer that prints a PDF; else pictures, at the
   * resolution `doc.print.high` or `doc.print` allows.
   */
  const printQualityOf = (documentId: string | undefined): PrintQuality | null => {
    if (!canPrintOn(documentId)) return null;
    if (!allowsOn(documentId, 'doc.print.high')) return PRINT_STANDARD;
    const mayKeepCopy =
      allowsOn(documentId, 'doc.download') || allowsOn(documentId, 'doc.download.flattened');
    return mayKeepCopy && currentPrinter()?.stagePdf ? PRINT_PDF : PRINT_HIGH;
  };

  /** The pages a print asks for, in its order: every page when it names none. */
  function printPagesOf(
    session: DocumentSession,
    pages: readonly PageRef[] | undefined,
  ): readonly PageInfo[] {
    const all = metaOf(session.id)?.pages ?? EMPTY_PAGES;
    if (pages === undefined) return all;
    if (pages.length === 0) {
      throw new PluginError('invalid-input', 'documents', 'a print needs at least one page');
    }
    const found = pages.map((ref) => {
      const page = findPage(all, ref);
      if (!page) {
        throw new PluginError(
          'not-found',
          'documents',
          `page ${ref.objectNumber} is not in this document`,
        );
      }
      return page;
    });
    if (new Set(found).size !== found.length) {
      throw new PluginError('invalid-input', 'documents', 'a print names a page twice');
    }
    return found;
  }

  /**
   * What prints beside the page content: the annotations as the options ask, by default when
   * the user may read them; the form fields whenever the user may read the form.
   */
  const printLayersOf = (documentId: string, options: PrintOptions) => ({
    includeAnnotations: options.includeAnnotations ?? allowsOn(documentId, 'doc.annotate.read'),
    includeFormFields: allowsOn(documentId, 'doc.forms.read'),
  });

  /**
   * Make the pages as they print and hand them to the printer, once the document settled: the
   * PDF copy, or a picture of each page. The pages are looked up again each time, so one deleted
   * meanwhile refuses `not-found`. Returns the staged print, how it came out, and the change it
   * saw last, so a print can tell it went stale.
   */
  async function stagePrint(
    session: DocumentSession,
    activePrinter: HostPrinter,
    quality: PrintQuality,
    options: PrintOptions,
  ): Promise<{ staged: StagedPrint; quality: PrintQuality; changesSeen: number }> {
    const { signal } = options;
    await settle(session.settleFlushes, [signal, session.signal], report);
    const handle = documentHandle(session.id);
    if (!handle) throw new PluginError('not-ready', 'documents', 'no open document to print');
    const changesSeen = session.changesSeen;
    const job: PrintJob = {
      handle,
      pages: printPagesOf(session, options.pages),
      layers: printLayersOf(session.id, options),
      name: session.name ?? 'document',
      options,
    };
    options.onProgress?.({ pagesRendered: 0, pageCount: job.pages.length });
    if (quality.kind === 'images') {
      return { staged: await stagePictures(job, activePrinter, quality.dpi), quality, changesSeen };
    }
    try {
      return { staged: await stagePdfCopy(job, activePrinter), quality, changesSeen };
    } catch (error) {
      // A printer can turn the PDF copy down (a browser that reports a PDF viewer it doesn't
      // show): the same pages print as pictures. Not when the user cancelled.
      if (signal?.aborted || isCancel(error)) throw error;
      const staged = await stagePictures(job, activePrinter, PRINT_HIGH.dpi);
      return { staged, quality: PRINT_HIGH, changesSeen };
    }
  }

  /**
   * Open the printer's dialog with what it staged. A user who closes the dialog ends the print,
   * whether the printer says so (an `AbortError`) or, as a browser, can't tell.
   */
  async function openDialog(staged: StagedPrint): Promise<void> {
    try {
      await staged.print();
    } catch (error) {
      if (!isCancel(error)) throw error;
    }
  }

  /** The PDF copy of the pages as they print, staged with the printer. */
  async function stagePdfCopy(job: PrintJob, activePrinter: HostPrinter): Promise<StagedPrint> {
    const { handle, pages, layers, name, options } = job;
    const { signal } = options;
    if (!activePrinter.stagePdf) {
      throw new PluginError('unsupported', 'documents', 'this printer prints no PDF');
    }
    const pdf = await cancellable(
      'documents',
      signal,
      handle.pages.extract(
        pages.map((page) => page.ref),
        { flatten: { usage: 'print' }, ...layers },
      ),
    );
    const staged = await activePrinter.stagePdf(pdf, { name, ...(signal ? { signal } : {}) });
    options.onProgress?.({ pagesRendered: pages.length, pageCount: pages.length });
    return staged;
  }

  /** A picture of each page, drawn by the print rules at `dpi`, staged with the printer. */
  async function stagePictures(
    job: PrintJob,
    activePrinter: HostPrinter,
    dpi: PrintDpi,
  ): Promise<StagedPrint> {
    const { handle, pages, layers, name, options } = job;
    const { signal } = options;
    const sheets: PrintSheet[] = [];
    for (const page of pages) {
      const image = await cancellable(
        'documents',
        signal,
        handle.page(page.ref).render.image({
          usage: 'print',
          viewport: { kind: 'dpi', dpi },
          format: 'png',
          ...layers,
        }),
      );
      const blob = await cancellable('documents', signal, image.blob());
      sheets.push({ image: blob, widthPt: page.size.width, heightPt: page.size.height });
      options.onProgress?.({ pagesRendered: sheets.length, pageCount: pages.length });
    }
    return activePrinter.stage(sheets, { name, ...(signal ? { signal } : {}) });
  }

  /**
   * Get a print ready. Refused before anything runs without `doc.print` or a printer, or for
   * pages the document doesn't have. Its `print()` runs inside every `aroundPrint` wrap (the
   * document's own print actions), and prepares again first when the document changed since:
   * a will-print action that fills in a date is on the paper. When the printer turns the PDF
   * copy down, preparing or printing, the same pages print as pictures, and `quality` says so.
   */
  async function preparePrint(
    documentId: string | undefined,
    options: PrintOptions = {},
  ): Promise<PreparedPrint> {
    const session = readySession(documentId, 'preparePrint');
    if (!allowsOn(session.id, 'doc.print')) {
      throw permissionDenied('documents', 'doc.print', 'documents.preparePrint');
    }
    const given = currentPrinter();
    const quality = printQualityOf(session.id);
    if (!given || !quality) {
      throw new PluginError(
        'unsupported',
        'documents',
        'nobody prints: pass createKernel({ printer }), such as browserPrinter() from @embedpdf/web',
      );
    }
    // This print's own, to its end: the app may give another one meanwhile.
    const printer = printerNow(given);
    const pageCount = printPagesOf(session, options.pages).length;
    try {
      let {
        staged,
        changesSeen,
        quality: printed,
      } = await stagePrint(session, printer, quality, options);
      let disposed = false;
      const destroy = () => {
        if (disposed) return;
        disposed = true;
        staged.destroy();
      };
      session.scope.defer(destroy);
      /** Stage the print again, as `as`, in place of what was staged. */
      const restage = async (as: PrintQuality, signal: AbortSignal | undefined) => {
        const fresh = await stagePrint(session, printer, as, {
          ...(options.pages ? { pages: options.pages } : {}),
          ...(options.includeAnnotations !== undefined
            ? { includeAnnotations: options.includeAnnotations }
            : {}),
          ...(signal ? { signal } : {}),
        });
        staged.destroy();
        ({ staged, changesSeen, quality: printed } = fresh);
      };
      return {
        get quality() {
          return printed;
        },
        pageCount,
        needsTap: printer.needsTap === true,
        async print(printOptions) {
          if (disposed) {
            throw new PluginError('invalid-input', 'documents', 'this print was disposed');
          }
          const signal = printOptions?.signal;
          const run = async () => {
            if (session.changesSeen !== changesSeen) await restage(quality, signal);
            if (signal?.aborted) {
              throw new PluginError('operation-cancelled', 'documents', 'print cancelled', {
                cause: signal.reason,
              });
            }
            try {
              await openDialog(staged);
            } catch (error) {
              if (printed.kind !== 'pdf') throw error;
              await restage(PRINT_HIGH, signal);
              await openDialog(staged);
            }
          };
          try {
            await runWrapped(session.printWraps, run);
          } catch (error) {
            throw toPluginError('documents', error);
          }
        },
        destroy,
      };
    } catch (error) {
      throw toPluginError('documents', error);
    }
  }

  /** Whether the plugin's `create()` is running for this document: it has no capability yet. */
  const isBuilding = (plugin: AnyPlugin, session: DocumentSession): boolean =>
    session.building.has(plugin) && !session.capabilities.has(plugin);

  function buildDocumentCapability(plugin: AnyPlugin, session: DocumentSession): unknown {
    let capability = session.capabilities.get(plugin);
    if (!capability) {
      // A second instance would take the first one's state slice and mirror cells, leaving the
      // connected one with cells it can no longer write.
      if (session.building.has(plugin)) {
        throw new PluginError(
          'not-ready',
          plugin.id,
          `"${plugin.id}" was asked for while it is being created`,
        );
      }
      const ctx = createPluginContext(services, plugin, session, session.signal, session.scope);
      session.building.add(plugin);
      let created: ReturnType<AnyPlugin['create']>;
      try {
        created = plugin.create(ctx);
      } finally {
        session.building.delete(plugin);
      }
      const { api, connect } = created;
      capability = api;
      session.connectors.set(plugin, () => {
        connect?.();
        markConnected(ctx);
      });
      session.capabilities.set(plugin, capability);
    }
    return capability;
  }

  /**
   * A workspace capability as a document's scope sees it: the view its plugin declares
   * (`inScope`), built once per document and kept on the session, so it is the same object on
   * every call and goes when the document closes. Without a document, or for a document the
   * kernel doesn't know, it is the capability itself.
   */
  function workspaceViewOf<T>(
    token: CapabilityToken<T>,
    capability: T,
    documentId: string | undefined,
  ): T {
    const inScope = inScopeByToken.get(token);
    const session = documentId === undefined ? undefined : sessions.get(documentId);
    if (!inScope || !session) return capability;
    let view = session.views.get(token);
    if (view === undefined) {
      view = inScope(capability, session.id);
      session.views.set(token, view);
    }
    return view as T;
  }

  function resolveCapability<T>(token: CapabilityToken<T>, documentId?: string): T {
    guardUsable(`capability("${token.name}")`);
    const workspaceCapability = workspaceCapabilities.get(token);
    if (workspaceCapability) return workspaceViewOf(token, workspaceCapability as T, documentId);
    const provider = plan.providerOf(token);
    if (!provider) throw new Error(`No capability "${token.name}".`);
    const id = documentId ?? store.getCore().activeId;
    if (!id) throw new Error(`Capability "${token.name}" requires an active document.`);
    const session = sessions.get(id);
    if (!session) throw new Error(`Capability "${token.name}" unavailable: no document "${id}".`);
    if (session.phase === 'bringup' || session.phase === 'ready') {
      return buildDocumentCapability(provider, session) as T;
    }
    // Fail fast and truthfully: a loading/locked/error document has no
    // plugin instances yet. `useOptional*` adapters turn this into their
    // fallback; strict resolution surfaces the real state.
    const shown = session.phase === 'opening' ? 'loading' : session.phase;
    throw new Error(`Capability "${token.name}" unavailable: document "${id}" is ${shown}.`);
  }

  /** Internal total resolver: bring-up counts, so a plugin's `ctx.tryGet`
   *  works during its own document's init. */
  function tryResolveInternal<T>(token: CapabilityToken<T>, documentId?: string): T | null {
    if (status === 'destroying' || status === 'destroyed') return null;
    const workspaceCapability = workspaceCapabilities.get(token);
    if (workspaceCapability) return workspaceViewOf(token, workspaceCapability as T, documentId);
    const provider = plan.providerOf(token);
    if (!provider) return null;
    const session = sessionOf(documentId);
    if (!session || (session.phase !== 'bringup' && session.phase !== 'ready')) return null;
    if (isBuilding(provider, session)) return null;
    return buildDocumentCapability(provider, session) as T;
  }

  /** Public total resolver — see `Kernel.tryCapability`. `ready` only: the
   *  null→instance flip at commit time is the adapters' re-render signal. */
  function tryResolveCapability<T>(token: CapabilityToken<T>, documentId?: string): T | null {
    if (status === 'destroying' || status === 'destroyed') return null;
    const workspaceCapability = workspaceCapabilities.get(token);
    if (workspaceCapability) return workspaceViewOf(token, workspaceCapability as T, documentId);
    const provider = plan.providerOf(token);
    if (!provider) return null;
    const session = sessionOf(documentId);
    if (!session || session.phase !== 'ready') return null;
    if (isBuilding(provider, session)) return null;
    return buildDocumentCapability(provider, session) as T;
  }

  // ── settings ─────────────────────────────────────────────────────────────────
  // The viewer's own settings: one store, read when a document opens (its scope and identity),
  // when it downloads or opens an address (the app's functions), and by every adapter that
  // paints (the accent, the page).
  const viewerSettings = createSettingsStore<ViewerSettings>(
    { defaults: VIEWER_DEFAULTS, registered: config.settings, whole: VIEWER_WHOLE_SETTINGS },
    store.notify,
    report,
  );
  workspaceScope.defer(() => viewerSettings.destroy());

  // A plugin's settings belong to the plugin as the app registered it, not to one document.
  // Each registration's store is built here, before any plugin is created, so the settings
  // can be read and changed before any document opens. Every instance of the plugin then
  // shares it, so a change reaches every open document and the ones opened later, and wakes
  // every reader through the store's one change stream.
  const settingsStores = new Map<AnyPlugin, SettingsStore<object>>();
  for (const plugin of plan.ordered) {
    if (plugin.settings) {
      settingsStores.set(plugin, createSettingsStore(plugin.settings, store.notify, report));
    }
  }
  // Destroy ends the listeners; the values stay readable, so a reader unmounting late never throws.
  workspaceScope.defer(() => {
    for (const settings of settingsStores.values()) settings.destroy();
  });

  function settingsOf<C>(token: CapabilityToken<C>): SettingsApi<SettingsOf<C>> {
    const provider = plan.providerOf(token);
    if (!provider) throw new Error(`No capability "${token.name}".`);
    const settings = settingsStores.get(provider);
    if (!settings) throw new Error(`Plugin "${provider.id}" has no settings.`);
    // The token's capability type names the settings type; the store was built untyped.
    return settings.api as unknown as SettingsApi<SettingsOf<C>>;
  }

  const services: ContextServices = {
    engine,
    store,
    workspaceScope,
    workspaceSignal: workspaceCancel.signal,
    workspaceLeases,
    report,
    clock,
    measurer: config.measurer ?? null,
    resolveCapability,
    tryResolveCapability: tryResolveInternal,
    documentHandle,
    settingsStoreOf: (plugin) => settingsStores.get(plugin),
  };

  // ── document lifecycle ───────────────────────────────────────────────────────

  // Tickets for slots whose real id isn't known yet (thunk sources).
  let ticketCounter = 0;
  const nextTicket = () => `pending:${++ticketCounter}`;

  /** Slices, the registry's event subscription, and every plugin's
   *  construction and connection — every step's release deferred into the
   *  session scope, every await followed by a checkpoint. Runs entirely
   *  pre-commit: a failure anywhere rolls the whole session back and the
   *  document was never `ready`. */
  async function bringUp(
    session: DocumentSession,
    snapshot: {
      pageCount: number;
      pages: DocumentMeta['pages'];
      labels: DocumentMeta['pageLabels'];
    },
  ): Promise<void> {
    // A connection can spend time fetching history. Even strict capability lookups
    // must wait until the document's plugins can safely be constructed.
    session.phase = 'opening';
    // The render policy is a document fact (Pattern A, like the page
    // registry): async on the engine contract, materialized once here —
    // pre-publish — so every consumer reads it synchronously off the meta
    // and no "policy still resolving" state exists anywhere downstream.
    // Best-effort by design: no render service, or a failed read, means
    // `continuous` — a policy hiccup must never block a document open.
    let renderPolicy: EngineRenderPolicy = CONTINUOUS_RENDER_POLICY;
    try {
      renderPolicy = (await session.handle!.render?.getPolicy()) ?? CONTINUOUS_RENDER_POLICY;
    } catch {
      /* unreachable policy = continuous */
    }
    checkpoint(session);
    session.pageView.setEnginePages(snapshot);
    session.pageView.refresh();
    session.stagedMeta = {
      id: session.id,
      instanceId: session.instanceId,
      name: session.name,
      pageCount: snapshot.pageCount,
      pages: session.pageView.current().pages,
      pageLabels: session.pageView.current().labels,
      pendingPages: NO_PENDING_PAGES,
      pagesSequence: 0,
      renderPolicy,
      hasUnsavedChanges: false,
    };

    // Changes are unsaved only where they live in this tab until a download (the local
    // engine); the cloud engine stores each one as it's made.
    const tracksChanges = isLocalDocument(session.handle!);
    // Page mutation events (rotate, move, delete, insert, restore) carry the
    // engine's pages, the same list pages.list() returns, so they replace the
    // engine's pages whole; the page view replays the pending changes on top.
    // When the stream skipped events (`stream.desynced`), the list is read again.
    // Own and remote (collaborator) mutations arrive alike: the handler is
    // origin-agnostic, as the event model intends.
    // The kernel listens first and last, so a change's events land as one store update.
    const bursts = createBurstGate(store);
    session.scope.defer(bursts.close);
    /** How many events carried the engine's pages, and how many reads of them started. */
    let layoutsSeen = 0;
    let pageReads = 0;
    /**
     * The stream skipped events, a page change maybe among them: read the
     * pages again. A page event that arrives meanwhile carries pages at least
     * as new, and only the last read counts.
     */
    const readPagesAgain = (): void => {
      const seen = layoutsSeen;
      const read = ++pageReads;
      session.handle!.pages.list().then(
        (snapshot) => {
          if (session.cancel.signal.aborted || layoutsSeen !== seen || pageReads !== read) return;
          session.pageView.setEnginePages(snapshot);
          refreshPages(session);
        },
        (error: unknown) => {
          if (!session.cancel.signal.aborted) report(error);
        },
      );
    };
    const unsubscribeEvents = session.handle!.events.subscribe((event) => {
      // Until plugins subscribe, only the staged document changes. A burst must never
      // hold notifications for other tabs while the app waits for its next message.
      if (session.phase !== 'opening') bursts.first(event);
      if (changesDocument(event)) {
        session.changesSeen += 1;
        if (tracksChanges) {
          session.changeCount += 1;
          setUnsavedChanges(session, true);
        }
      }
      const layout = layoutFromEvent(event);
      if (layout) {
        layoutsSeen += 1;
        session.pageView.setEnginePages(layout);
      }
      if (event.type === 'stream.desynced') readPagesAgain();
      session.pageView.fold(event);
      refreshPages(session);
    });
    session.scope.defer(unsubscribeEvents);

    // The app's sync connection starts before any plugin exists, so before any write, and
    // ends after every plugin is torn down and before the engine's document closes.
    const connection = syncConnectionOf(session.sync);
    const connected =
      connection &&
      connectSync({ connection, doc: session.handle!, documentId: session.id, report });
    if (connected) {
      // Setup may resolve after cancellation wins the race. Only a published document
      // enters finishEdits and needs its last sends to finish before the connection ends.
      session.scope.defer(() => connected.end(closeWaitOf(session), session.finishing !== null));
      if (connected.ready) {
        // Unlock leaves the password prompt in the slot until the document opens.
        if (store.getCore().pending[session.id]?.status === 'locked')
          publishPendingSlot(session, false);
        try {
          await engineCall(session, connected.ready);
        } catch (cause) {
          // Only the session can cancel the open. An app's own AbortError fails it.
          checkpoint(session);
          throw new PluginError(
            'operation-failed',
            'documents',
            `initial sync of "${session.id}" failed`,
            { cause },
          );
        }
      }
      checkpoint(session);
    }
    session.phase = 'bringup';

    for (const plugin of documentScopedPlugins) {
      // The lease is the write authority for this instance's slice. Revoking it
      // is the first teardown to run at close (LIFO), synchronously, so nothing
      // retained by this instance can reach a reopened document's state.
      const lease = store.lease(
        sliceKey(plugin.id, session.id),
        initialStateOf(plugin),
        session.instanceId,
      );
      session.leases.set(plugin, lease);
      session.scope.defer(() => lease.revoke()); // LIFO ⇒ reverse dependency order
    }
    // Construction and connection are part of the transaction (either can
    // throw); the callbacks they register fire post-commit and are isolated
    // by the store instead. Eager, in dependency order, with the store's change
    // stream held: a `create()` writes state, and a listener told of it at once
    // could read a plugin that isn't built yet and build it out of order,
    // before the plugins it finds while it's created. Listeners hear of the
    // whole bring-up in one pass, once every plugin is there.
    const release = store.hold();
    try {
      for (const plugin of documentScopedPlugins) {
        buildDocumentCapability(plugin, session);
        session.connectors.get(plugin)?.();
      }
    } finally {
      release();
    }
    session.scope.defer(session.handle!.events.subscribe((event) => bursts.last(event)));
    checkpoint(session);
  }

  /** What `open()` and `retry()` resolve: the document as its tab shows it, ready or locked. */
  function openedResult(session: DocumentSession): OpenDocumentResult {
    const core = store.getCore();
    const entry = core.documents[session.id] ?? core.pending[session.id];
    if (!entry || !hasId(session)) {
      throw new PluginError('instance-closed', 'documents', `${session.id} was closed`);
    }
    return { document: documentInfoOf(entry) };
  }

  // `async` on purpose: a refused reservation (duplicate id, destroyed kernel)
  // is a rejection, never a synchronous throw, like every other open failure.
  async function openDocument(
    input: OpenSource,
    options?: OpenDocumentOptions,
    slotId?: string,
  ): Promise<OpenDocumentResult> {
    const signal = options?.signal;
    if (signal?.aborted) {
      throw new PluginError('operation-cancelled', 'documents', 'the open was cancelled');
    }
    try {
      const { session, done } = reserveAndOpen(input, options, slotId);
      // Cancelling closes the document while it opens; once it's open, the signal is spent.
      const cancel = () => void session.close();
      signal?.addEventListener('abort', cancel, { once: true });
      try {
        return openedResult(await done);
      } finally {
        signal?.removeEventListener('abort', cancel);
      }
    } catch (error) {
      throw toPluginError('documents', error);
    }
  }

  /**
   * The `sync` a document opens with: its own, else the viewer's. A document's `null` is its
   * own answer (no sync), so only a `sync` left out takes the viewer's. Undefined when neither
   * names one.
   */
  function syncOf(options: OpenDocumentOptions | undefined): ViewerSync | undefined {
    if (options?.sync !== undefined) return options.sync;
    return viewerSettings.api.getSettings().sync ?? undefined;
  }

  /**
   * The engine's open options for a document: its own, and the viewer's `scope`, `identity`,
   * `annotationNamePrefix` and `sync` where it has none. A document's own replace the viewer's,
   * never merge. Of `sync` the engine gets the order; the connection is the kernel's to make.
   */
  function engineOptionsOf(options: OpenDocumentOptions | undefined) {
    const {
      activate: _activate,
      name: _name,
      signal: _signal,
      sync: _sync,
      ...own
    } = options ?? {};
    const viewer = viewerSettings.api.getSettings();
    const scope = own.scope ?? viewer.scope ?? undefined;
    const identity = own.identity ?? viewer.identity ?? undefined;
    const annotationNamePrefix =
      own.annotationNamePrefix ?? viewer.annotationNamePrefix ?? undefined;
    const sync = syncOf(options);
    return {
      ...own,
      ...(sync !== undefined ? { sync: syncOrderOf(sync) } : {}),
      ...(annotationNamePrefix !== undefined ? { annotationNamePrefix } : {}),
      ...(scope !== undefined ? { scope } : {}),
      ...(identity !== undefined ? { identity } : {}),
    };
  }

  /**
   * Reserve the tab slot synchronously and start the open; returns the slot id at once.
   * `slotId` is a failed document's tab, which `retry()` opens again in place.
   */
  function reserveAndOpen(
    input: OpenSource,
    options?: OpenDocumentOptions,
    slotId?: string,
  ): { session: DocumentSession; done: Promise<DocumentSession> } {
    guardUsable('documents.open()');
    const engineOptions = engineOptionsOf(options);

    // 1. Reserve the tab slot synchronously (before the first await): id,
    //    order position, and activation are decided at request time; only the
    //    content arrives at completion time. Fire-and-forget concurrent opens
    //    therefore keep call order as tab order.
    const requestedId =
      slotId ?? (typeof input === 'function' ? nextTicket() : (idOfInput(input) ?? nextTicket()));
    const session = createSession(requestedId, options?.name);
    // A retry takes the id of the failed session, which keeps it until nothing refuses the retry.
    if (slotId !== undefined) sessions.delete(slotId);
    claimId(session, requestedId);
    session.source = input;
    session.openOptions = options;
    session.sync = syncAtOpen(syncOf(options));
    publishPendingSlot(session, options?.activate ?? true);

    const done = beginOperation(session, async () => {
      try {
        const given =
          typeof input === 'function'
            ? await engineCall(session, Promise.resolve(input(session.cancel.signal)))
            : input;
        checkpoint(session);
        // A URL is downloaded here, under the loading tab; closing the tab stops the download.
        const download = viewerSettings.api.getSettings().fetch ?? config.fetch;
        const source = isUrlSource(given)
          ? await engineCall(session, fetchUrlSource(given, session.cancel.signal, download))
          : given;
        checkpoint(session);
        session.grantInput = source.kind === 'grant' ? source : null;
        const sourceId = idOfInput(source);
        if (sourceId) rekeySession(session, sourceId);
        if (session.waitsFor) await waitForClose(session, session.waitsFor);
        checkpoint(session);

        // A handle that lands after close() won still gets closed — see engineCall.
        const handle = await engineCall(session, engine.open(source, engineOptions), (late) =>
          late.close(),
        );
        session.handle = handle;
        session.scope.defer(() => handle.close()); // paired at acquisition — no exit path leaks it
        checkpoint(session);
        if (handle.id !== session.id) rekeySession(session, handle.id);
        if (session.waitsFor) await waitForClose(session, session.waitsFor);
        checkpoint(session);

        // 2. A password-locked handle parks here — before pages.list(), which
        //    would reject on a locked document. `documents.unlock()` finishes
        //    the job later. The prompt's `incorrect` says a supplied password
        //    was tried and rejected (drives the "incorrect" copy).
        const prompt = handle.security?.passwordPrompt;
        if (prompt?.state === 'required') {
          session.phase = 'locked';
          publishLocked(session, prompt.incorrect);
          return session;
        }

        const snapshot = await engineCall(session, handle.pages.list());
        checkpoint(session);
        await bringUp(session, snapshot);
        checkpoint(session);
        commitReady(session);
        return session;
      } catch (error) {
        // Close won the race: close() owns unpublish + disposal; just get out
        // of its way, rejecting with the typed cancellation either way.
        if (isCancelled(error)) throw error;
        if (session.phase === 'closing' || isAbortLike(error)) {
          throw new CancelledError(`closed while opening: ${session.id}`);
        }
        // 3. Real failure: Rollback (scope releases exactly what was acquired,
        //    however far we got), then park the tab as `error` — closable, and
        //    reopenable after close. The document was never `ready`. A download can
        //    fail before the last close has finished, and a retry opens at once.
        if (session.waitsFor) await waitForClose(session, session.waitsFor);
        await session.scope.destroy();
        checkpoint(session);
        session.phase = 'error';
        publishError(session, error);
        throw error;
      }
    });
    return { session, done };
  }

  async function unlockDocument(id: string, options: UnlockOptions): Promise<void> {
    guardUsable('documents.unlock()');
    const session = sessions.get(id);
    if (!session || session.phase !== 'locked' || !session.handle) {
      throw new PluginError('invalid-input', 'documents', `document is not locked: ${id}`);
    }
    const handle = session.handle;
    return beginOperation(session, async () => {
      // Engine-agnostic by design: local loads the parked worker bytes, cloud
      // POSTs /access — same call, same result. A wrong password rejects here
      // and nothing changes: the document stays locked, unlock is retryable,
      // and so does a password check the caller's signal stopped.
      try {
        await cancellable(
          'documents',
          options.signal,
          engineCall(session, handle.security.unlock({ password: options.password })),
        );
      } catch (error) {
        if (session.phase === 'closing' || isAbortLike(error)) {
          throw new CancelledError(`closed while opening: ${session.id}`);
        }
        throw error; // still locked — deliberately no state change
      }
      checkpoint(session);
      // Past the password: failures from here are real open failures — the
      // same rollback + `error` policy as the open path.
      try {
        const snapshot = await engineCall(session, handle.pages.list());
        checkpoint(session);
        await bringUp(session, snapshot);
        checkpoint(session);
        commitReady(session);
      } catch (error) {
        if (isCancelled(error)) throw error;
        if (session.phase === 'closing' || isAbortLike(error)) {
          throw new CancelledError(`closed while opening: ${session.id}`);
        }
        await session.scope.destroy();
        checkpoint(session);
        session.phase = 'error';
        publishError(session, error);
        throw error;
      }
    }).catch((error: unknown) => {
      throw toPluginError('documents', error);
    });
  }

  async function closeDocument(documentId: string): Promise<void> {
    const session = sessions.get(documentId);
    if (!session) return; // idempotent — unknown or already closed
    await session.close();
  }

  function reorder(next: string[]) {
    setCore({ order: next });
  }

  const metaOf = (documentId?: string): DocumentMeta | null => {
    const core = store.getCore();
    const id = documentId ?? core.activeId;
    return id ? (core.documents[id] ?? null) : null;
  };

  /** The tab list: the same array until one of its documents changes, or the order does. */
  let listMemo: { core: CoreState; value: readonly DocumentInfo[] } | null = null;
  const listDocuments = (): readonly DocumentInfo[] => {
    const core = store.getCore();
    if (listMemo?.core === core) return listMemo.value;
    const next = core.order.map((id) => documentInfoOf(core.documents[id] ?? core.pending[id]));
    const previous = listMemo?.value;
    const same =
      previous !== undefined &&
      previous.length === next.length &&
      previous.every((info, i) => info === next[i]);
    const value = same ? previous : Object.freeze(next);
    listMemo = { core, value };
    return value;
  };

  /** A document's fields: `documentId`, or the active document's. */
  const getDocument = (documentId?: string): DocumentInfo | null => {
    const core = store.getCore();
    const id = documentId ?? core.activeId;
    const entry = id ? (core.documents[id] ?? core.pending[id]) : undefined;
    return entry ? documentInfoOf(entry) : null;
  };

  const documents: DocumentsCapability = {
    open: openDocument,
    // A file's bytes are the engine's to take or refuse: it says which.
    canOpenFiles: () => engine.canOpenFiles,
    retry: async (id, options) => {
      const session = sessions.get(id);
      if (session?.phase === 'ready' && session.handle?.grant?.openRequest) {
        return resumeGrant(session, options);
      }
      if (!session || session.phase !== 'error' || session.source === null) {
        throw new PluginError(
          'invalid-input',
          'documents',
          `${id} didn't fail to open; nothing to retry`,
        );
      }
      // In its own tab, which keeps its id and place; the active document stays the active one.
      // The failed session holds nothing (its scope was released when it failed), so the new
      // one takes its id without closing it: the tab never closes.
      const { source, grantInput, openOptions } = session;
      const given = retrySourceOf(source, grantInput, options);
      // The visitor's answers join who the page said the user is: the document's own, else the
      // viewer's.
      const identity =
        options?.visitorIdentity !== undefined
          ? { ...engineOptionsOf(openOptions).identity, ...options.visitorIdentity }
          : undefined;
      return openDocument(
        given,
        {
          ...openOptions,
          ...(identity !== undefined ? { identity } : {}),
          activate: false,
          signal: options?.signal,
        },
        id,
      );
    },
    identify,
    declineIdentity,
    rename: (id, name) => {
      const core = store.getCore();
      if (core.documents[id]) {
        setCore({ documents: { ...core.documents, [id]: { ...core.documents[id], name } } });
      } else if (core.pending[id]) {
        setCore({ pending: { ...core.pending, [id]: { ...core.pending[id], name } } });
      }
      const session = sessions.get(id);
      if (session) session.name = name;
    },
    openAll: (initialDocuments) => {
      guardUsable('documents.openAll()');
      // Fire-and-forget on purpose: each open() reserves its tab slot
      // synchronously, so tabs exist immediately in array order; exactly one
      // activation, decided here at request time. Failures are tab state
      // (`error`/`locked`), never unhandled rejections.
      const activeIndex = Math.max(
        0,
        initialDocuments.findIndex((initialDocument) => initialDocument.active),
      );
      // The returned ids are the reserved slots: a thunk source's ticket is
      // rekeyed to the real id on resolve (`onIdChanged`).
      return initialDocuments.map(({ source, active: _active, ...options }, index) => {
        try {
          const { session, done } = reserveAndOpen(source, {
            ...options,
            activate: index === activeIndex,
          });
          void done.catch(() => {});
          return session.id;
        } catch {
          // A refused reservation (an id already open) is not a boot failure:
          // the existing tab stands; report the id the caller asked for.
          return typeof source === 'function' ? '' : (idOfInput(source) ?? '');
        }
      });
    },
    unlock: unlockDocument,
    close: closeDocument,
    closeAll: async () => {
      for (const id of [...store.getCore().order]) await closeDocument(id);
    },
    setActive: (id) => {
      const core = store.getCore();
      // Pending tabs are selectable — a loading or locked tab is a real tab.
      if (core.documents[id] || core.pending[id]) setCore({ activeId: id });
    },
    getActiveId: () => store.getCore().activeId,
    getActive: () => getDocument(),
    list: listDocuments,
    get: getDocument,
    has: (id) => {
      const core = store.getCore();
      return core.documents[id] !== undefined || core.pending[id] !== undefined;
    },
    getCount: () => store.getCore().order.length,
    getOrder: () => store.getCore().order,
    setOrder: (ids) => {
      const current = store.getCore().order;
      const same =
        ids.length === current.length &&
        [...ids].sort().join('\0') === [...current].sort().join('\0');
      if (!same) {
        throw new PluginError(
          'invalid-input',
          'documents',
          'setOrder() needs a permutation of the current order',
        );
      }
      reorder([...ids]);
    },
    move: (id, toIndex) => {
      const core = store.getCore();
      if (!core.documents[id] && !core.pending[id]) return;
      const without = core.order.filter((documentId) => documentId !== id);
      const clamped = Math.max(0, Math.min(toIndex, without.length));
      without.splice(clamped, 0, id);
      reorder(without);
    },
    swap: (id, otherId) => {
      const core = store.getCore();
      const index = core.order.indexOf(id);
      const otherIndex = core.order.indexOf(otherId);
      if (index < 0 || otherIndex < 0) return;
      const next = [...core.order];
      next[index] = otherId;
      next[otherIndex] = id;
      reorder(next);
    },
    // Reading the file: download() and downloadLayer() (downloadFile above); save() also hands
    // it to who saves it (saveDocument above).
    download: (id, options) =>
      downloadFile(id, options?.signal, 'download', readPdf(options?.mode)),
    save: (id, options) => saveDocument(id, options),
    downloadLayer: (id, options) =>
      downloadFile(
        id,
        options?.signal,
        'downloadLayer',
        (handle) => (isLocalDocument(handle) ? handle.downloadLayer() : Promise.reject(noLayer())),
        // Refused before anything runs: the cloud engine keeps layers itself.
        (handle) => (isLocalDocument(handle) ? null : noLayer()),
      ),
    // Printing it: the pages drawn by the print rules, on the host's printer (preparePrint above).
    preparePrint: (id, options) => preparePrint(id, options),
    async print(id, options = {}) {
      const prepared = await preparePrint(id, options);
      try {
        await prepared.print(options.signal ? { signal: options.signal } : undefined);
      } finally {
        prepared.destroy();
      }
    },
    getPrintQuality: (id) => printQualityOf(id),
    // The verbs that need them live here, so their checks do too (permissions.md).
    canDownload: (id) => allowsOn(id, 'doc.download'),
    canPrint: (id) => canPrintOn(id),
    // The page registry, addressed by PageRef (durable) or display index.
    listPages: (id) => metaOf(id)?.pages ?? EMPTY_PAGES,
    getPage: (page, id) => findPage(metaOf(id)?.pages ?? EMPTY_PAGES, page),
    getPageIndex: (ref, id) =>
      metaOf(id)?.pages.findIndex((pageInfo) => pageRefsEqual(pageInfo.ref, ref)) ?? -1,
    getRevision: (id) => metaOf(id)?.pagesSequence ?? -1,
    onOpened: opened.on,
    onOpenFailed: openFailed.on,
    onLocked: locked.on,
    onClosed: closed.on,
    onIdChanged: idChanged.on,
    onActiveChanged: activeChanged.on,
    onPagesChanged: pagesChanged.on,
    onUnsavedChangesChanged: unsavedChangesChanged.on,
  };
  workspaceCapabilities.set(DocumentsToken, documents);
  workspaceCapabilities.set(PlatformToken, platformFor(null));

  // ── workspace plugins: seed slices, then build their capabilities ────────────
  for (const plugin of plan.ordered) {
    if (!isDocumentScoped(plugin)) {
      workspaceLeases.set(plugin, store.lease(plugin.id, initialStateOf(plugin)));
    }
  }
  for (const plugin of plan.ordered) {
    if (isDocumentScoped(plugin)) continue;
    const ctx = createPluginContext(
      services,
      plugin,
      undefined,
      workspaceCancel.signal,
      workspaceScope,
    );
    const { api, connect } = plugin.create(ctx);
    if (plugin.token) workspaceCapabilities.set(plugin.token, api);
    workspaceConnectors.set(plugin, () => {
      connect?.();
      markConnected(ctx);
    });
  }

  return {
    ...viewerSettings.api,
    engine,
    documents,
    capability: resolveCapability,
    tryCapability: tryResolveCapability,
    scopeOf: plan.scopeOf,
    settingsOf,
    subscribe: store.subscribe,
    getState: store.getState,
    getStatus: () => status,
    start: () => {
      if (status === 'destroying' || status === 'destroyed' || status === 'failed') {
        return Promise.reject(new Error(`[kernel] start() on a ${status} kernel`));
      }
      return (startPromise ??= (async () => {
        status = 'starting';
        try {
          for (const plugin of plan.ordered) {
            if (status !== 'starting') return; // destroy() raced us
            if (!isDocumentScoped(plugin)) workspaceConnectors.get(plugin)?.();
          }
          status = 'started';
        } catch (error) {
          // Startup failure unwinds everything construction + start registered;
          // the kernel is terminally failed (destroy() remains legal, and idle).
          status = 'failed';
          await workspaceScope.destroy();
          workspaceCapabilities.clear();
          throw error;
        }
      })());
    },
    destroy: () => {
      return (destroyPromise ??= (async () => {
        // Documents that track annotation records finish their edits while the kernel is
        // whole. Without one, nothing is awaited before the status changes.
        const finishing = [...sessions.values()].flatMap((session) => finishingOf(session) ?? []);
        if (finishing.length > 0) await Promise.all(finishing);
        const wasFailed = status === 'failed';
        status = 'destroying'; // an in-flight start exits at its next check
        workspaceCancel.abort(new CancelledError('kernel destroyed'));
        await startPromise?.catch((error) => {
          if (!isCancelled(error) && !wasFailed) report(error);
        });
        // Close every session — the resource-owning map, not store.order: a
        // session mid-close is already unpublished but still needs joining.
        await Promise.allSettled([...sessions.values()].map((session) => session.close()));
        sessions.clear();
        await workspaceScope.destroy();
        workspaceCapabilities.clear();
        store.destroy();
        status = 'destroyed';
      })());
    },
  };
}
