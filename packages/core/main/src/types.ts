/**
 * @embedpdf/core — core contracts.
 *
 * Framework-free and serializable. The engine boundary is the real one:
 * `@embedpdf/engine-core`'s `Engine`/`DocumentHandle` — implemented identically by
 * local-wasm (`@embedpdf/engine`), cloud (`@cloudpdf/engine`), and the test fake.
 * The kernel adds *document scope*: plugins declare a scope and the kernel
 * multiplexes document-scoped plugins per document.
 */
import type { ChangeQueue } from './changes';
import type { PluginClock } from './clock';
import type { EventHook, EventHookSource } from './event-hook';
import type { HostTextMeasurer } from './measurer';
import type { Mirror, MirrorSpec } from './mirror';
import type { PageMirror, PageMirrorSpec } from './page-mirror';
import type { SerialQueue } from './serial-queue';
import type { NoSettings, Settings, SettingsDeclaration } from './settings';
import type { PluginErrorInfo } from './errors';
import type { SaveFile, SaveFileResult } from './platform';
import type { ViewerSync } from './sync-connection';
import type {
  DocumentHandle,
  Engine,
  EngineFactory,
  OpenInput,
  OpenOptions,
  PageLabelSection,
  PageLayout,
  PageRef,
  PageObjectNumber,
  PdfRotation,
  PageRotateResult,
  PageReorderResult,
  PagePosition,
  PageDeleteResult,
  PageInsertResult,
  PageInsertBlankSpec,
  PdfSize,
  DocCapability,
  PluginPermission,
  PdfSaveMode,
  DocumentMetadata,
  MetadataPatch,
  MetadataUpdateResult,
  CustomMetadata,
  CustomMetadataPatch,
  CustomMetadataUpdateResult,
  DocumentEvent,
  EventOrigin,
  EngineRenderPolicy,
  FieldAssignment,
  PageDestination,
  PdfDestination,
  Identity,
  PrintDpi,
  Font,
  FontList,
  FontName,
  FontProgram,
  FontProgramInfo,
  FontResolution,
  FontResolveRequest,
  FontRestriction,
  FontSource,
  GrantOpenRequest,
  VisitorAnswers,
  VisitorIdentityRequest,
} from '@embedpdf/engine-core/runtime';

// re-export the engine contracts so consumers import them from @embedpdf/core
export type {
  GrantOpenRequest,
  VisitorAnswers,
  VisitorIdentityRequest,
  DocumentHandle,
  Engine,
  EngineFactory,
  OpenInput,
  OpenOptions,
  PageLayout,
  PageDestination,
  PdfDestination,
  PageObjectNumber,
  PdfRotation,
  PageRotateResult,
  PageReorderResult,
  PagePosition,
  PageDeleteResult,
  PageInsertResult,
  PageInsertBlankSpec,
  PdfSize,
  DocCapability,
  PluginPermission,
  PdfSaveMode,
  DocumentMetadata,
  MetadataPatch,
  MetadataUpdateResult,
  CustomMetadata,
  CustomMetadataPatch,
  CustomMetadataUpdateResult,
  /** The fonts that can be named in a document, what each allows, and their programs (`doc.fonts`). */
  FontList,
  Font,
  FontName,
  FontProgram,
  FontProgramInfo,
  FontResolution,
  FontResolveRequest,
  FontRestriction,
  FontSource,
  DocumentEvent,
  /** Who the user is: the author of what they make, and whom `:self` and `:group` permissions are checked against. */
  Identity,
  /**
   * Where a confirmed document change came from, on every fact event a plugin
   * emits: `kind` (`'local'` for this engine instance, `'remote'` for another
   * session), `sessionId`, `subject` (the signed-in user on the cloud, null
   * locally), `at`, `serverSequence` and `transaction`. Always the engine event's own
   * `origin`, passed on as it is, never built by hand.
   */
  EventOrigin,
};
// Re-exported straight from engine-core, where `allows()` reads it, so a plugin's
// `declare module '@embedpdf/core' { interface PluginPermissions { … } }` merges into it.
export type { PluginPermissions } from '@embedpdf/engine-core/runtime';

export type Unsubscribe = () => void;

/** The last parameter of every method that does work: cooperative cancellation. */
export interface OperationOptions {
  readonly signal?: AbortSignal;
}

/**
 * For a write that is one step to undo unless its caller says it isn't:
 * `history: false` keeps it out of undo and redo, as for what an app loads by
 * itself when a document opens.
 */
export interface HistoryOptions {
  readonly history?: false;
}

/** Load state of a resource a plugin hydrates from the engine. `forbidden` is a permission refusal, not an empty value. */
export type ResourceStatus = 'idle' | 'loading' | 'ready' | 'forbidden' | 'error';

/**
 * The outcome of a best-effort batch (`renderPages`, `createMany`, …): what
 * was applied, what was skipped with a reason, and what failed with its
 * error summary. `R` is the input's identity (a `PageRef`, an `AnnotationRef`).
 */
export interface BatchResult<T, R = unknown> {
  readonly applied: readonly T[];
  readonly skipped: readonly { readonly ref: R; readonly reason: string }[];
  readonly failed: readonly { readonly ref: R; readonly error: PluginErrorInfo }[];
}

/**
 * A permission a verb can need, named as the engine names it: a document
 * capability (`'doc.forms.fill'`), `'annotations:create'`, or a plugin's own
 * permission, declared in `PluginPermissions` (`'protected-display.view'`).
 * Creating is the one annotation action that needs no target: whether the
 * session may change or delete an annotation depends on whose it is, so the
 * annotation plugin asks that per annotation (`doc.security.allowsAnnotation`).
 */
export type Permission = DocCapability | 'annotations:create' | PluginPermission;

/** Anything `ctx.listen` can subscribe to: an EventHook, or an object with `subscribe`. */
export type Subscribable<T> =
  | ((listener: (event: T) => void) => Unsubscribe)
  | { subscribe(listener: (event: T) => void): Unsubscribe };

/**
 * The public name of a page-registry entry: `ref` is the durable identity,
 * `index` the display order, plus label, size, rotation, userUnit and boxes.
 * Structurally the engine's `PageLayout`; named for what it is to a developer.
 */
export type PageInfo = PageLayout;

/** A typed handle to a capability — typed resolution, no string casts. */
export interface CapabilityToken<T> {
  readonly name: string;
  /**
   * Authored remedy shown when a plugin `requires` this capability and no
   * plugin provides it — the missing-dependency error should contain its own
   * fix (e.g. "add interactionPlugin() from '@embedpdf/plugin-interaction' to
   * your plugins list").
   */
  readonly hint?: string;
  /**
   * The members of the capability that return a promise, by path (`setValue`,
   * `comments.reply`). Without a document, a framework adapter's stand-in
   * rejects these with `not-ready`, as the capability would, instead of
   * throwing (see `standInFor`).
   */
  readonly promises?: Readonly<Record<string, true>>;
  /** phantom — never present at runtime */
  readonly __type?: T;
}

/** The members of an object that return a promise, by name. */
type PromiseMethodOf<Owner> = {
  [Key in keyof Owner & string]-?: Owner[Key] extends (...args: never[]) => infer Result
    ? [Result] extends [PromiseLike<unknown>]
      ? Key
      : never
    : never;
}[keyof Owner & string];

/**
 * The path of every member of `Capability` that returns a promise: its own methods
 * (`'setValue'`) and those of its namespaces (`'comments.reply'`).
 */
export type PromiseMemberOf<Capability> =
  | PromiseMethodOf<Capability>
  | {
      [Key in keyof Capability & string]-?: Capability[Key] extends (...args: never[]) => unknown
        ? never
        : Capability[Key] extends object
          ? `${Key}.${PromiseMethodOf<Capability[Key]>}`
          : never;
    }[keyof Capability & string];

/**
 * A token's `promises`: one entry for each member of `Capability` that returns a promise. The
 * type asks for every one of them, and only them, so the list can't fall behind the contract.
 */
export type PromiseMembers<Capability> = { readonly [Path in PromiseMemberOf<Capability>]: true };

/**
 * Where a page the engine doesn't have yet gets its look until the engine has
 * it: a blank insert is a white page of its size (`blank`); a deleted page an
 * undo brings back has the pictures it had (`own`); a copy draws as the page
 * it copies (`copy`).
 */
export type PendingPage =
  | { readonly kind: 'blank' }
  | { readonly kind: 'own' }
  | { readonly kind: 'copy'; readonly of: PageRef };

/**
 * What the kernel knows about an open document: its pages as the user sees
 * them (`PageLayout`: index, ref, size, rotation, label, boxes). `ref` (the
 * page's `PageRef`) is the durable per-page identity; the array index is only
 * display order.
 */
export interface DocumentMeta {
  readonly id: string;
  /**
   * Unique per open of this id: closing and reopening the same document id
   * yields a new instanceId. Events, refs and leases are checked against it,
   * so nothing produced by a closed instance can be mistaken for the new one.
   */
  readonly instanceId: string;
  readonly name?: string;
  readonly pageCount: number;
  /**
   * The pages as the user sees them: the engine's, with this session's page
   * changes that are on their way on top (a rotate, a move, a delete, a blank
   * insert, an undo of one), so an edit shows before the engine answers. An
   * index a verb takes names a page of this list.
   */
  readonly pages: readonly PageLayout[];
  /**
   * The page label sections of `pages` (`PageListSnapshot.labels`), as they
   * move with the changes on their way: each page's `label` is read from
   * them. Empty when the document has none.
   */
  readonly pageLabels: readonly PageLabelSection[];
  /**
   * The pages of `pages` the engine doesn't have yet, by object number: a
   * change on its way makes them. Code that asks the engine about a page
   * (render, page mirrors) waits for these; everything else reads `pages`.
   */
  readonly pendingPages: ReadonlyMap<PageObjectNumber, PendingPage>;
  /**
   * Moves every time `pages` does: an edit shown, or the engine's pages
   * changing other than shown. Anything caching a derivation of `pages` (the
   * Stage's laid-out scene) keys on it, so a change that keeps the page count
   * (a rotation) still invalidates.
   */
  readonly pagesSequence: number;
  /**
   * The deployment render policy the document's engine advertises — a
   * document fact like `pages`, materialized by the kernel at open (before
   * publish), not plugin state. One lifecycle (here), one interpretation
   * (engine-core's pure `snap*` helpers); any plugin reads it. Engines
   * without a render service — and failed policy reads — resolve to
   * `continuous`, so consumers never branch on absence. Naming rule: the
   * domain appears exactly once — bare `policy()` on the render service,
   * `renderPolicy` on flat envelopes like this one and `/v1/access`.
   */
  readonly renderPolicy: EngineRenderPolicy;
  /**
   * Whether the document changed since it was opened, or last downloaded or saved. Only an
   * engine whose changes live in this tab sets it (the local engine); the cloud engine stores
   * every change as it's made.
   */
  readonly hasUnsavedChanges: boolean;
  /**
   * A change waits for the visitor's answers to what the grant asks before the first
   * change: answer with `documents.identify()`, or `declineIdentity()`.
   */
  readonly identityRequest?: VisitorIdentityRequest;
  /**
   * The grant asks before the document goes on (a passphrase, or questions on open, it got
   * after the document opened): give it with `documents.retry()`.
   */
  readonly openRequest?: GrantOpenRequest;
}

/**
 * A tab slot whose document is not (yet) real: still opening, waiting for a
 * password, or failed. Lives beside `documents`, never inside it — plugins
 * only ever see ready documents; pending slots are pure registry/UI state.
 * Request-time lifecycle: `open()` reserves the slot (id, order position,
 * activation) synchronously; only the content arrives at completion time.
 */
export interface PendingMeta {
  readonly id: string;
  readonly name?: string;
  readonly status: 'loading' | 'locked' | 'error';
  /** `locked` only: a password was supplied at open and rejected — the
   *  prompt should show its "incorrect password" copy, not "required". */
  readonly passwordProvided?: boolean;
  /** `error` only: what the open rejected with. Never carries a password. */
  readonly error?: unknown;
  /** `error` only: the grant's passphrase or questions the open waits for. */
  readonly openRequest?: GrantOpenRequest;
}

/** The document registry — what document scope is built on. */
export interface CoreState {
  readonly documents: Readonly<Record<string, DocumentMeta>>;
  readonly pending: Readonly<Record<string, PendingMeta>>;
  /** The tab strip: spans ready docs and pending slots, in request order. */
  readonly order: readonly string[];
  /** May point at a pending slot (a loading or locked tab can be selected). */
  readonly activeId: string | null;
}

export interface GlobalState {
  readonly core: CoreState;
  readonly plugins: Readonly<Record<string, unknown>>;
}

export type PluginScope = 'workspace' | 'document';

/**
 * A form field as a permission check reads it, the members the engine's `allowsField` takes: who
 * it is for (`assignment`), else its `groupId` (a group's id, or `null` for none), and its
 * `name`, by which a signed signature's lock covers it (`FormField.lockedBy`). A `FormField`
 * has all three, so pass the field itself: without a `name` the answer is the permission alone,
 * and a field a signature locked reads as open.
 */
export interface AssignedField {
  readonly groupId: string | null;
  readonly assignment?: FieldAssignment;
  readonly name?: string;
}

/**
 * The context a plugin's `create()` receives. Document-scoped plugins get a
 * context bound to one document; workspace plugins reach documents through
 * `forDocument`. Everything here is bound to the instance's lifetime, so a
 * controller written as plain async code is lifetime-safe by construction.
 * `S` is the plugin's session state and `T` its settings, `NoSettings` for a
 * plugin that declares none.
 */
export interface PluginContext<State = unknown, PluginSettings extends object = NoSettings> {
  // ── identity ──
  readonly id: string;
  /** Unique per open of this document (workspace plugins: `workspace:<id>`). */
  readonly instanceId: string;
  /** The bound document (document-scoped plugins only; undefined for workspace). */
  readonly documentId?: string;

  // ── the document ──
  readonly engine: Engine;
  /**
   * The guarded document handle: every call rejects `instance-closed` once the
   * instance closed, is aborted at close, and throws `PluginError` instead of
   * raw engine errors. Workspace plugins have no bound document and must use
   * `forDocument()`; reading `doc` there throws.
   */
  readonly doc: DocumentHandle;
  /** Resolve a live engine handle by document id; omitted follows this context's normal active/bound rule. */
  documentHandle(documentId?: string): DocumentHandle | null;
  /** The bound document's metadata; for workspace plugins, the active document's, or null. */
  document(): DocumentMeta | null;
  /**
   * The page a `PageRef` or a zero-based index names, or null when it names
   * no page of this document. What reads use: they run while rendering, and a
   * page deleted mid-render reads as no page instead of breaking a layer.
   */
  getPage(page: PageRef | number): PageInfo | null;
  /**
   * A page argument as every verb takes it: a `PageRef`, or a zero-based
   * index into the document's page list. Throws `not-found` when neither
   * names a page of this document: a verb refuses a page that isn't there.
   */
  pageOf(page: PageRef | number): PageInfo;
  /** Throw `not-found` unless the ref names a page of this document. */
  assertPageRef(ref: PageRef): void;

  // ── permissions ──
  /**
   * Whether the bound document's session holds `permission`: the same answer
   * the engine enforces with. What every `can<Verb>()` reads.
   * Document-scoped plugins only: a workspace context has no bound document,
   * so this throws as reading `doc` does. A workspace plugin asks the `can<Verb>()` of the
   * document plugin it acts through (`ctx.forDocument(token, documentId)`).
   */
  allows(permission: Permission): boolean;
  /**
   * Refuse a verb the session may not run, before any engine call: throws
   * `permission-denied` ("`operation` requires `permission`") with
   * `error.permission` set. Document-scoped plugins only, like `allows`.
   */
  assertAllowed(permission: Permission, operation: string): void;
  /**
   * Whether the session may fill in (`fill`) or sign (`sign`) this form
   * field: a `fields:<action>` permission for its group, or `doc.forms.fill`
   * (`doc.sign`) for every field. A field anyone fills in (its `assignment`
   * is `{ kind: 'anyone' }`) takes any of them. Without an `assignment`, the
   * field's `groupId` says who it is for. A field a signed signature locked
   * (`FormField.lockedBy`) takes neither, whatever the permissions: the engine
   * finds the lock by the field's `name`, so pass the whole field. The same
   * answer the engine enforces with. Document-scoped plugins only, like
   * `allows`.
   */
  allowsField(action: 'fill' | 'sign', field: AssignedField): boolean;
  /**
   * Refuse a write to a field the session may not fill in or sign: throws
   * `permission-denied` naming what it would take (`fields:fill:group=buyer`).
   * A field a signature locked is refused too, when it is passed whole.
   */
  assertAllowedField(action: 'fill' | 'sign', field: AssignedField, operation: string): void;

  // ── capabilities ──
  get<T>(token: CapabilityToken<T>): T;
  tryGet<T>(token: CapabilityToken<T>): T | null;
  forDocument<T>(token: CapabilityToken<T>, documentId: string): T;
  /** `forDocument` for an optional dependency: null when the plugin is not
   *  installed or that document is not ready, never a throw. */
  tryForDocument<T>(token: CapabilityToken<T>, documentId: string): T | null;

  // ── state ──
  /** This instance's session state, changed only through pure transitions. */
  readonly state: StateCell<State>;

  // ── settings ──
  /**
   * The plugin's settings, as its definition declares them (`definePlugin({ settings })`):
   * what the app registered over the defaults. They belong to the plugin as registered, not to
   * this instance: the kernel builds them when it plans the plugin list, before any document
   * opens, and `updateSettings()` reaches every open document and the ones opened later. Spread
   * `api` into the capability and read `get()` in the controller; the instance's
   * `onSettingsChanged` listeners go when it closes. The merge rules are in `settings.ts`.
   * A plugin whose definition declares no settings has none to read: calling it throws.
   */
  readonly settings: () => Settings<PluginSettings>;

  // ── reactivity ──
  /**
   * Wake every reader: something this capability reads outside its state
   * (a registry, a cache, a resource) changed. A no-op once the instance closed.
   */
  notify(): void;
  /**
   * How many times the store changed (a state write anywhere, a `notify()`), counted when the
   * change happens, also while the change stream is held. The input of a read whose answer
   * comes from functions it can't name the inputs of, such as a command's `enabled`: it asks
   * them again only after this moved.
   */
  storeChangeCount(): number;
  /**
   * Run `handler` whenever `select()` answers differently. For reacting to
   * state this plugin does not own (the page registry, a sibling's getter);
   * this plugin's own changes are observed with `state.onChange`.
   * Unsubscribed when the instance closes.
   */
  watch<R>(
    select: () => R,
    handler: (value: R, previous: R) => void,
    isEqual?: (left: R, right: R) => boolean,
  ): Unsubscribe;
  /** Resolve when the predicate holds (checked on every store change); rejects on cancel or close. */
  waitFor(predicate: () => boolean, options?: OperationOptions): Promise<void>;

  // ── engine truth ──
  /**
   * A local copy of document data the engine owns, kept current from confirmed
   * document events (every origin) and reloads. Document-scoped plugins only;
   * loading starts once the plugin is connected.
   */
  mirror<V>(spec: MirrorSpec<V>): Mirror<V>;
  /** Like `mirror`, for data loaded page by page on demand. */
  pageMirror<V>(spec: PageMirrorSpec<V>): PageMirror<V>;
  /**
   * The document's change queue, shared by its plugins: a user action is one change, staged
   * here, shown by every mirror's `view()` at once, and sent after everything staged before it.
   * Document-scoped plugins only. The rules are in `docs/conventions/state-and-sync.md`.
   */
  readonly changes: ChangeQueue;

  // ── events ──
  /** Mint a capability event; disposed with the instance. Expose only `.on`. */
  readonly events: {
    source<T>(): EventHookSource<T>;
  };
  /** Subscribe for the instance lifetime; the unsubscribe is owned by the kernel. */
  listen<T>(source: Subscribable<T>, listener: (event: T) => void): void;

  // ── lifetime and async ──
  /**
   * Whether this instance is still open: false from the moment its document starts closing
   * (for a workspace plugin, the kernel being destroyed), also inside the store subscribers the
   * close's own steps call. From then on a state write is dropped and reported. A verb asks it
   * right before it writes state or fires an event where the close can have come since its last
   * check: a store subscriber can close the document while a state write runs, before the event
   * that follows it.
   */
  isOpen(): boolean;
  /**
   * Wait for `task` while the instance is open: when it closes, the task is aborted (if it can
   * be) and the returned promise rejects `instance-closed` at once. For work a verb waits for that
   * isn't the engine's, such as an app's callback or a network check: an engine call through
   * `ctx.doc` ends at the close already. An instance already closed rejects straight away. In
   * `ctx.cancellable(signal, ctx.whileOpen(task))`, the caller's cancel reaches the task too.
   */
  whileOpen<T>(task: Promise<T>): Promise<T>;
  /**
   * Register a resource teardown owned by this plugin instance. Document-
   * scoped callbacks run when that document closes; workspace callbacks run
   * when the kernel is destroyed. Asynchronous teardowns are awaited.
   * Registering after the owner is already disposed runs the teardown
   * immediately instead of dropping it, so a late registration cannot leak.
   */
  cleanup(fn: () => void | Promise<void>): void;
  /**
   * Time, from the host: `after(ms, run)` and `nextFrame(run)`, each returning
   * its cancel, and `hasFrames`. What the instance schedules is cancelled when
   * it closes. Plugins never read timers or frames from the environment.
   */
  readonly clock: PluginClock;
  /**
   * Text measuring, from the host: how wide text is in a font program, as the
   * browser that draws it shapes it. `null` on a host that gives none (a
   * kernel in Node, a test): measure nothing then.
   */
  readonly measurer: HostTextMeasurer | null;
  /**
   * Register what this plugin holds back from the engine, such as text typed a moment ago or
   * the writes in its write queue (`() => queue.idle()`). Before anything reads the whole
   * document (`documents.download()`, `downloadLayer()`), and before a document that tracks
   * annotation records closes, the kernel calls every plugin's `flush` and waits for it: send
   * what's held back, and resolve once the engine has it. Document-scoped plugins only;
   * unregistered when the instance closes. The rules are in
   * `docs/conventions/state-and-sync.md`.
   */
  onSettle(flush: (signal: AbortSignal) => Promise<void> | void): void;
  /**
   * Run something of the document's own around every read of its file
   * (`documents.download()`, `downloadLayer()`, `save()`): `wrap` gets the read and returns its
   * bytes, doing what comes before and after it. The actions plugin runs the document's save
   * actions this way. `saving` is true for a save, where the file still has to be saved once it
   * is read: what belongs after that goes in {@link afterSave}. The document has settled before
   * `wrap` is called; the first registered wraps the others. Document-scoped plugins only;
   * unregistered when the instance closes.
   */
  aroundDownload(
    wrap: (
      read: () => Promise<Uint8Array>,
      call: { readonly saving: boolean },
    ) => Promise<Uint8Array>,
  ): void;
  /**
   * Run something of the document's own after a save that worked (`documents.save()`): the app
   * has stored the file, or the browser has it. `save()` waits for it, and `hasUnsavedChanges`
   * stays true when it changes the document. The first registered runs last, as
   * {@link aroundDownload}'s wraps end. Not called when the save failed or was cancelled, or once
   * the document closed. Document-scoped plugins only; unregistered when the instance closes.
   */
  afterSave(run: () => Promise<void> | void): void;
  /**
   * Run something of the document's own around every print of it (`documents.print()`, a
   * prepared print's `print()`): `wrap` gets the print and resolves when it did, doing what
   * comes before and after it. The actions plugin runs the document's print actions this way.
   * The first registered wraps the others. Document-scoped plugins only; unregistered when the
   * instance closes.
   */
  aroundPrint(wrap: (print: () => Promise<void>) => Promise<void>): void;
  /** Acquire a resource whose disposal the instance owns; a late arrival after close is disposed, not returned. */
  acquire<R>(
    get: (lifetime: AbortSignal) => Promise<R>,
    release: (resource: R) => void | Promise<void>,
  ): Promise<R>;
  /**
   * Run an engine call the caller can cancel: when `signal` fires, the call is
   * aborted (if the engine can abort it) and the returned promise rejects
   * `operation-cancelled` at once. A signal that already fired rejects
   * straight away; without a signal, `task` is returned as it is.
   */
  cancellable<T>(signal: AbortSignal | undefined, task: Promise<T>): Promise<T>;
  /** Newest-wins lane for reads a newer call should cancel (visible search, validation). */
  latest(key: string): import('./lanes').LatestLane;
  /**
   * Per-key submission-order queue for multi-step writes; failures do not
   * poison later work. An operation queued with `{ signal }` whose signal
   * fired while it waited is skipped and rejects `operation-cancelled`.
   */
  serialQueue(key?: string): SerialQueue;
}

/**
 * A plugin instance's session state. The value is replaced, never mutated:
 * `update` applies a pure transition, and a transition that returns the
 * current value changes nothing.
 */
export interface StateCell<State> {
  get(): State;
  update<Args extends unknown[]>(
    transition: (state: State, ...args: Args) => State,
    ...args: Args
  ): void;
  /** Fires synchronously after every committed change of this instance's state. */
  readonly onChange: EventHook<StateChange<State>>;
}

/** One committed state change: the value before and after. */
export interface StateChange<S> {
  readonly next: S;
  readonly previous: S;
}

/**
 * A plugin definition. `scope` decides multiplexing:
 *   'workspace' (default) — one instance; can see every document.
 *   'document'            — one instance per open document; authored single-document.
 *
 * Its types come from its own fields: the state `S` from `state`, the capability
 * `C` from `token`, the settings `T` from `settings.defaults`. `create` and
 * `inScope` are checked against them and never name them (`NoInfer`), so a
 * controller that returns less than the capability is a type error, not a
 * narrower capability.
 */
export interface PluginDefinition<
  State = unknown,
  Capability = unknown,
  PluginSettings extends object = NoSettings,
> {
  readonly id: string;
  readonly token?: CapabilityToken<Capability>;
  readonly scope?: PluginScope;
  readonly requires?: ReadonlyArray<CapabilityToken<unknown>>;
  readonly optional?: ReadonlyArray<CapabilityToken<unknown>>;
  /**
   * The plugin resolves capabilities for code the host supplies (the commands
   * plugin runs command definitions that act on any capability), so it cannot
   * declare them. Resolving an undeclared token is then allowed; the kernel
   * neither orders nor validates those dependencies.
   */
  readonly resolvesAnyCapability?: true;
  /** Initial session state, built fresh for every instance. Omit for stateless plugins. */
  readonly state?: () => State;
  /**
   * The plugin's settings: its defaults, and what the app registered (the factory's config).
   * The kernel builds one store per registration from it when it plans the plugin list, so the
   * settings can be read and changed before any document opens (`kernel.settingsOf(token)`).
   * The plugin reads them with `ctx.settings()`. Omit for a plugin without settings.
   */
  readonly settings?: SettingsDeclaration<PluginSettings>;
  /**
   * Build the instance's API and, optionally, the connections (subscriptions
   * to engine events and sibling capabilities) that start once every
   * dependency is constructed. Runs once per instance.
   */
  readonly create: NoInfer<
    (ctx: PluginContext<State, PluginSettings>) => { api: Capability; connect?: () => void }
  >;
  /**
   * This capability as seen from inside a document's scope: calls that leave out the document
   * use `documentId` instead of the active one. Workspace plugins only. The kernel hands out
   * the view whenever that document is named, open or not (`kernel.capability(token, documentId)`,
   * `ctx.forDocument`, a `<DocumentScope>`): the same one while anyone holds it, so it keeps no
   * state of its own.
   */
  readonly inScope?: NoInfer<(api: Capability, documentId: string) => Capability>;
}

export type AnyPlugin = PluginDefinition<any, any, any>;

// ── Built-in: the document registry, exposed as a capability ─────────────────

/** Where a document is: opening, waiting for its password, open, or failed to open. */
export type DocumentStatus = 'loading' | 'locked' | 'ready' | 'error';

/**
 * An open document, as its tab shows it. The same object until one of its fields changes, so a
 * reader that compares by reference re-renders only for its own document.
 */
export interface DocumentInfo {
  /** The document's id, for `close(id)`, `unlock(id, …)` and a document scope. */
  readonly id: string;
  /** The name its tab shows, from `open()` or `rename()`. */
  readonly name?: string;
  readonly status: DocumentStatus;
  /** How many pages it has; 0 until it's `ready`. */
  readonly pageCount: number;
  /**
   * Whether it has changes that weren't downloaded or saved yet. Always false on an engine that stores
   * every change as it's made (the cloud engine).
   */
  readonly hasUnsavedChanges: boolean;
  /** `locked` only: a password was tried and was wrong. */
  readonly passwordProvided?: boolean;
  /** `error` only: why it couldn't be opened, in the plugin error vocabulary. */
  readonly error?: PluginErrorInfo;
  /**
   * The grant's passphrase or questions the document waits for (`retry` with them): `error`,
   * before it opens; `ready`, when the grant got them after it opened.
   */
  readonly openRequest?: GrantOpenRequest;
  /**
   * `ready` only: a change waits for the visitor's answers to what the grant asks before
   * the first change. Show the questions, then `identify()` or `declineIdentity()`.
   */
  readonly identityRequest?: VisitorIdentityRequest;
}

/** A document waiting for its password. */
export interface LockedDocumentInfo extends DocumentInfo {
  readonly status: 'locked';
  readonly passwordProvided: boolean;
}

/** A document that couldn't be opened, and why. */
export interface FailedDocumentInfo extends DocumentInfo {
  readonly status: 'error';
  readonly error: PluginErrorInfo;
}

/**
 * A file the viewer downloads itself, with its `fetch` (`createKernel({ fetch })`) and the
 * document's cancel signal: relative to the page, or absolute.
 */
export interface UrlSource {
  readonly kind: 'url';
  readonly url: string;
  /** A stable id of your own for the document, as `{ kind: 'bytes' }` takes one. Generated when omitted. */
  readonly id?: string;
}

/**
 * How the viewer downloads a URL: `fetch`'s own shape, so the browser's `fetch` is one. `init`
 * carries the document's cancel `signal`, to pass on. Yours adds headers or cookies, or answers
 * from somewhere else (`new Response(blob)`).
 */
export type HostFetch = (
  url: string,
  init: { readonly signal: AbortSignal },
) => Promise<{
  readonly ok: boolean;
  readonly status: number;
  arrayBuffer(): Promise<ArrayBuffer>;
}>;

/**
 * Options for opening a document: the tab (`name`, `activate`), the engine's `OpenOptions`, and
 * a `signal`. `sync` also takes a connection (`clientSync()`, `serverSync()`): the engine gets
 * its order, and the viewer connects the document as it opens.
 */
export type OpenDocumentOptions = Omit<OpenOptions, 'sync'> & {
  /**
   * Track annotation changes as records, to exchange with other devices or a server: the
   * engine's order alone (`'client'`, `'server'`), or the order with how the app connects each
   * open document (`clientSync()`, `serverSync()`). Left out, the document takes the viewer's
   * `sync` (`kernel.getSettings().sync`); `null` for none, even when the viewer has one. The
   * local engine only. A document opened with it finishes the edits already made before it
   * closes.
   */
  readonly sync?: ViewerSync;
  /** Make it the active document; true unless given. */
  readonly activate?: boolean;
  /** The name its tab shows. */
  readonly name?: string;
  /** Cancels the open: the document closes, and `open()` rejects `operation-cancelled`. */
  readonly signal?: AbortSignal;
};

/**
 * What `open()` accepts: an engine `OpenInput`, a URL the viewer downloads, or a function that
 * returns one of them. A function runs under the document's loading state, so the tab exists
 * while it fetches; the `signal` it receives fires when the document is closed first, so pass it
 * to `fetch()`.
 */
export type OpenSource =
  | OpenInput
  | UrlSource
  | ((signal: AbortSignal) => OpenInput | UrlSource | Promise<OpenInput | UrlSource>);

/** What `open()` and `retry()` resolve: the document, ready or locked. */
export interface OpenDocumentResult {
  readonly document: DocumentInfo;
}

/** Options for `unlock()`: the password, and a `signal` that stops trying it. */
export interface UnlockOptions extends OperationOptions {
  readonly password: string;
}

/** Options for `retry()`: what a document from a grant waited for (`openRequest`). */
export interface RetryOptions extends OperationOptions {
  /** The grant's passphrase. */
  readonly passphrase?: string;
  /**
   * The visitor's answers to what the grant asks, added to who the page said the user is
   * (`identity`); ones given before stay.
   */
  readonly visitorIdentity?: VisitorAnswers;
}

/** Options for `download()`. */
export interface DownloadOptions extends OperationOptions {
  /**
   * `'incremental'` (the default) appends the changes to the original file, so existing
   * signatures stay valid; `'rewrite'` writes a fresh file without earlier revisions.
   */
  readonly mode?: PdfSaveMode;
}

/** Options for `save()`. */
export interface SaveOptions extends DownloadOptions {
  /**
   * Who saves the file this once, in place of the viewer's `saveFile`: for a dialog the user
   * answered before the file was made, or a place only this save knows.
   */
  readonly saveFile?: SaveFile;
}

/**
 * How a print comes out.
 *
 * - `'pdf'`: the printer prints a copy of the pages as they print (`pages.extract()` with
 *   `flatten: { usage: 'print' }`): sharp text and lines. It takes `doc.print.high`, a right to
 *   keep the copy (`doc.download` or `doc.download.flattened`: every print dialog can save it as
 *   a file), and a printer that prints a PDF (`HostPrinter.stagePdf`).
 * - `'images'` otherwise: pictures of the pages, drawn by the print rules, at 150 DPI with
 *   `doc.print` or 300 DPI with `doc.print.high` (Acrobat's low and high resolution printing).
 */
export type PrintQuality =
  | { readonly kind: 'pdf' }
  | { readonly kind: 'images'; readonly dpi: PrintDpi };

/** How far preparing a print got. */
export interface PrintProgress {
  /** Pages that are ready: one at a time as pictures, all at once as a PDF. */
  readonly pagesRendered: number;
  /** Pages the print has. */
  readonly pageCount: number;
}

export interface PrintOptions extends OperationOptions {
  /** The pages to print, in this order. Default: every page. */
  readonly pages?: readonly PageRef[];
  /**
   * Print the annotations that print. Default: when the user may read them. Form fields print
   * when the user may read the form, whatever this says.
   */
  readonly includeAnnotations?: boolean;
  /** Called each time pages are ready, and once before the first. */
  readonly onProgress?: (progress: PrintProgress) => void;
}

/**
 * A print got ready by `documents.preparePrint()`. Everything slow already happened, so
 * `print()` opens the print dialog at once.
 */
export interface PreparedPrint {
  readonly quality: PrintQuality;
  /** How many pages it prints. */
  readonly pageCount: number;
  /**
   * Whether `print()` must run inside the user's tap or click: the printer's `needsTap`. Safari
   * doesn't print what waited for its pages (iOS refuses the dialog, the Mac prints blank pages),
   * so a dialog that prepared on a tap asks for another once the print is ready. When `false`,
   * print as soon as it is ready.
   */
  readonly needsTap: boolean;
  /**
   * Open the print dialog. The document's own print actions run around it, when the actions
   * plugin is installed; when they, or anyone, change the document after it was prepared, it is
   * prepared again first. Resolves when the printer has the job, or the user closed its dialog.
   * When the printer refuses a PDF, the same pages print as pictures. Rejects `invalid-input` once disposed,
   * `operation-cancelled` when `signal` fires before the dialog opens.
   */
  print(options?: OperationOptions): Promise<void>;
  /** Free what preparing took. Closing the document does too. */
  destroy(): void;
}

/** One printed sheet: a picture of a page, and the page's size on paper. */
export interface PrintSheet {
  /** A PNG of the page, drawn by the print rules. */
  readonly image: Blob;
  /** The page's width in points (1/72 inch), as it prints. */
  readonly widthPt: number;
  /** The page's height in points. */
  readonly heightPt: number;
}

/** What a printer got ready: `print()` opens the print dialog with it. */
export interface StagedPrint {
  /**
   * Open the print dialog. Resolves once the printer has the job. Reject with an `AbortError` when
   * the user closed the dialog: the print ends there. Any other rejection is a print that failed,
   * and for a PDF the same pages are then staged again as pictures.
   */
  print(): Promise<void>;
  /** Free what staging took. */
  destroy(): void;
}

/**
 * Where prints go: the host's print dialog. A browser passes `browserPrinter()` from
 * `@embedpdf/web`; an app with its own print path (a desktop shell, a native app) passes its
 * own.
 */
export interface HostPrinter {
  /**
   * `true` when this printer prints only while the user's tap or click is being handled (Safari),
   * so a print that waited for its pages needs another tap. Default `false`.
   */
  readonly needsTap?: boolean;
  /**
   * Get the sheets ready to print, so `print()` on what it returns opens the dialog at once.
   * `name` names the print job. Rejects when `signal` fires.
   */
  stage(
    sheets: readonly PrintSheet[],
    options: { readonly name: string; readonly signal?: AbortSignal },
  ): Promise<StagedPrint>;
  /**
   * Present when this printer prints a PDF file on this device: a browser whose own PDF viewer
   * prints it, a desktop shell, a native print API. Gets `pdf`, a copy of the pages as they
   * print, ready as `stage()` gets sheets ready. A printer without it prints pictures.
   */
  stagePdf?(
    pdf: Uint8Array,
    options: { readonly name: string; readonly signal?: AbortSignal },
  ): Promise<StagedPrint>;
}

/**
 * One boot document for `documents.openAll()` — the shared shape every
 * framework adapter's `initialDocuments` input uses (adapters re-export it,
 * never redefine it). `active` picks the selected tab (default: the first);
 * all other open options (name, password, scope, identity, …) pass straight
 * through to `open()`, so the declarative and imperative paths cannot drift.
 */
export type InitialDocument = { source: OpenSource; active?: boolean } & Omit<
  OpenDocumentOptions,
  'activate' | 'signal'
>;

// ── document lifecycle events ─────────────────────────────────────────────
export interface DocumentOpenedEvent {
  readonly documentId: string;
  readonly info: DocumentInfo;
}
export interface DocumentOpenFailedEvent {
  readonly documentId: string;
  readonly error: PluginErrorInfo;
}
export interface DocumentLockedEvent {
  readonly documentId: string;
  readonly passwordProvided: boolean;
}
export interface DocumentClosedEvent {
  readonly documentId: string;
}
export interface DocumentIdChangedEvent {
  readonly documentId: string;
  readonly previousDocumentId: string;
}
export interface DocumentActiveChangedEvent {
  readonly documentId: string | null;
  readonly previousDocumentId: string | null;
}
export interface DocumentPagesChangedEvent {
  readonly documentId: string;
  readonly pagesSequence: number;
  readonly pages: readonly PageInfo[];
}
export interface DocumentUnsavedChangesChangedEvent {
  readonly documentId: string;
  readonly hasUnsavedChanges: boolean;
}

/**
 * The document registry. A call that leaves out the document uses the document in scope when
 * the capability was resolved for one (`kernel.capability(DocumentsToken, documentId)`, a
 * `<DocumentScope>`), and the active document otherwise. Its verbs reject with `PluginError`.
 */
export interface DocumentsCapability {
  /**
   * Open a document and make it the active one (unless `activate: false`). Its tab exists at
   * once; the promise resolves `{ document }` once it's ready, or locked with a password.
   * The document's own `scope` and `identity` replace the viewer's. Rejects with the reason it
   * couldn't be opened (the tab then shows `error`), `conflict` when a document with its id is
   * open, or `operation-cancelled` when it was closed or `signal` fired first. While a document
   * with its id is still closing, it's `loading` until that close has finished.
   */
  open(source: OpenSource, options?: OpenDocumentOptions): Promise<OpenDocumentResult>;
  /**
   * Whether `open()` can open a file from the user's computer (its bytes, or a URL the viewer
   * downloads): the engine's `canOpenFiles`. True with the local engine; false with the cloud
   * engine, whose documents come from your server.
   */
  canOpenFiles(): boolean;
  /**
   * Open a failed document (`status: 'error'`) again, with the same source and options, in its
   * own tab: it keeps its place, and its id unless that was temporary (`onIdChanged`), and the
   * active document stays the active one. A document from a grant that waited for its
   * passphrase or the visitor's answers (`openRequest`) opens with `passphrase` or `identity`; a
   * ready one the grant asks again (`openRequest`) goes on with them, as the same visitor.
   * Resolves like `open()`. Rejects `invalid-input` for a document that didn't fail and isn't
   * asked, or answers for one not from a grant; `permission-denied` while the grant still asks,
   * and `openRequest` says what.
   */
  retry(id: string, options?: RetryOptions): Promise<OpenDocumentResult>;
  /**
   * Answer what the document's grant asks before the first change (`identityRequest`):
   * the changes waiting go out. An answer once given stays. Rejects `permission-denied` while
   * something required is missing or an answer can't be taken (its details say which), and the
   * changes keep waiting.
   */
  identify(id: string, answers: VisitorAnswers): Promise<void>;
  /** Not now: the changes waiting for the visitor's answers fail, and the next change asks again. */
  declineIdentity(id: string): void;
  /** Change the name its tab shows; the file doesn't change. */
  rename(id: string, name: string): void;
  /**
   * Open several documents, as `initialDocuments` does: every tab appears at once, in array
   * order, and the one marked `active` (else the first) becomes the active one, decided now, so
   * a slow document never steals the focus. A failure shows in that document's `status`
   * instead of rejecting. Returns the tabs' ids; `onIdChanged` says when one changes.
   */
  openAll(documents: readonly InitialDocument[]): readonly string[];
  /**
   * Unlock a `locked` document with its password; it opens as it would have. Rejects
   * `permission-denied` on a wrong password, and the document stays locked so you can ask
   * again; `invalid-input` for a document that isn't locked.
   */
  unlock(id: string, options: UnlockOptions): Promise<void>;
  /**
   * Close a document and free its memory; the next one becomes active. Closing one still
   * opening cancels it. Its id can be opened again at once.
   */
  close(id: string): Promise<void>;
  /** Close every document. */
  closeAll(): Promise<void>;
  /** Make a document the active one: the one every component talks to outside a document scope. */
  setActive(id: string): void;
  /** The active document's id, or null with none open. */
  getActiveId(): string | null;
  /** The active document's fields, or null with none open. */
  getActive(): DocumentInfo | null;
  /** Every open document in tab order, loading, locked and failed ones included; the same array until one changes. */
  list(): readonly DocumentInfo[];
  /** A document's fields (the one in scope without an id), or null when it isn't open. */
  get(id?: string): DocumentInfo | null;
  /** Whether a document is open. */
  has(id: string): boolean;
  /** How many documents are open. */
  getCount(): number;
  /** The open documents' ids, in tab order. */
  getOrder(): readonly string[];
  /** Put every document in a new order at once; `ids` holds the id of every open document. */
  setOrder(ids: readonly string[]): void;
  /** Move a document to another place in the tab order. */
  move(id: string, toIndex: number): void;
  /** Swap two documents in the tab order. */
  swap(id: string, otherId: string): void;
  /**
   * The PDF with every change, as bytes. It first waits for changes still on their way (text
   * typed a moment ago, writes queued), and runs the document's own save actions around the
   * read when the actions plugin is installed. Afterwards `hasUnsavedChanges` is false, unless
   * something changed meanwhile. During a `save()` of the document that waits for its end, as the
   * read is part of it. Rejects `permission-denied` without `doc.download`, `not-ready` with no
   * open document, `operation-cancelled` when `signal` fires.
   */
  download(id?: string, options?: DownloadOptions): Promise<Uint8Array>;
  /**
   * Only the changes, as a layer artifact you open again over the original
   * (`{ kind: 'layerBytes', baseBytes, layer: { kind: 'artifact', bytes } }`). Waits and runs the
   * save actions like `download()`. Rejects `unsupported` when the document wasn't opened with a
   * layer or the engine keeps layers itself (the cloud engine), and as `download()` does.
   */
  downloadLayer(id?: string, options?: OperationOptions): Promise<Uint8Array>;
  /**
   * Save the document: make the PDF with every change, as `download()` does, and give it to the
   * viewer's `saveFile`, or to the browser as a download. This is what the `document:download`
   * command does.
   *
   * Resolves `'saved'` once the file is stored: a browser's download can't say, so there it means
   * that the browser has it. Then the document's own did-save action runs, and
   * `hasUnsavedChanges` is false, unless something changed since the file was made. Resolves
   * `'cancelled'` when `saveFile` rejects with an `AbortError`, and rejects when it fails: the
   * changes are still unsaved then.
   *
   * One save of a document runs at a time, also when it closed and opened again meanwhile with the
   * same id: a second one waits, and then saves the newest changes. So a `saveFile` never waits
   * for a `save()` of the same document. It may read the document again (`download()`,
   * `downloadLayer()`): a read during a save is part of it, wherever it's called, and what it
   * read counts as saved once this save worked. `signal` stops a save until `saveFile` has the
   * file; from then on it goes on, also when the document closes. Rejects as `download()` does,
   * and `unsupported` when nobody saves files.
   */
  save(id?: string, options?: SaveOptions): Promise<SaveFileResult>;
  /** Whether the document (the one in scope without an id) may be downloaded or saved: `doc.download`. */
  canDownload(id?: string): boolean;
  /**
   * Get a print of the document ready (the one in scope without an id): wait for changes still
   * on their way, make the pages as they print (a PDF copy or pictures, as `getPrintQuality()`
   * says), and hand them to the host's printer. `onProgress` follows the pages. Rejects
   * `permission-denied` without `doc.print`, `unsupported` when the host gave no printer,
   * `not-found` for a page the document doesn't have, `invalid-input` for an empty `pages` or a
   * page named twice, `not-ready` with no open document, `operation-cancelled` when `signal`
   * fires.
   */
  preparePrint(id?: string, options?: PrintOptions): Promise<PreparedPrint>;
  /**
   * Prepare a print and print it: `preparePrint()`, then its `print()`. The document's own
   * print actions run around the dialog when the actions plugin is installed. Rejects as
   * `preparePrint()` does. A printer that `needsTap` may refuse the dialog once preparing took a
   * while: there, prepare first and print from a tap.
   */
  print(id?: string, options?: PrintOptions): Promise<void>;
  /** How a print of the document comes out for this user, or null when they can't print it. */
  getPrintQuality(id?: string): PrintQuality | null;
  /** Whether the document (the one in scope without an id) may be printed: `doc.print`, and the host gave a printer. */
  canPrint(id?: string): boolean;
  /**
   * The document's pages, in order (the one in scope without an id). The same array until a
   * page is added, removed, moved or rotated.
   */
  listPages(id?: string): readonly PageInfo[];
  /** One page, by its `PageRef` or its zero-based index, or null when the document doesn't have it. */
  getPage(page: PageRef | number, id?: string): PageInfo | null;
  /** A page's position, from 0, or `-1` when the document doesn't have it. */
  getPageIndex(ref: PageRef, id?: string): number;
  /** A number that goes up each time pages are added, removed, moved or rotated; `-1` with no document. */
  getRevision(id?: string): number;

  /** A document is open and ready. */
  readonly onOpened: EventHook<DocumentOpenedEvent>;
  /** A document couldn't be opened; its tab shows `error`. */
  readonly onOpenFailed: EventHook<DocumentOpenFailedEvent>;
  /** A document needs its password. */
  readonly onLocked: EventHook<DocumentLockedEvent>;
  /** A document was closed, after its resources were released. */
  readonly onClosed: EventHook<DocumentClosedEvent>;
  /**
   * A document got its own id while it opens, in place of the temporary one its tab started
   * with: its source is a function, or names no id. A retry of a failed document can do this
   * too. Every method answers to the new id already, and the event comes before anything reads
   * the documents again.
   */
  readonly onIdChanged: EventHook<DocumentIdChangedEvent>;
  /** Another document became the active one. */
  readonly onActiveChanged: EventHook<DocumentActiveChangedEvent>;
  /** Pages were added, removed, moved or rotated. */
  readonly onPagesChanged: EventHook<DocumentPagesChangedEvent>;
  /** A document got its first unsaved change, or was downloaded or saved. */
  readonly onUnsavedChangesChanged: EventHook<DocumentUnsavedChangesChangedEvent>;
}

/** Built-in token for the document registry capability (provided by the kernel). */
export const DocumentsToken: CapabilityToken<DocumentsCapability> = { name: 'documents' };
