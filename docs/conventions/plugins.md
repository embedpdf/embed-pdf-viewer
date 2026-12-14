# Plugins

How to write a plugin: its files, its manifest, its controller and
contracts, how it declares and reaches its dependencies, how it owns what it
acquires, and how it fails. Where a plugin fits in the system:
[`architecture.md`](./architecture.md). Its state and events:
[`state-and-sync.md`](./state-and-sync.md) and [`events.md`](./events.md). How
it answers "may this session do that?": [`permissions.md`](./permissions.md).

## Anatomy

Every plugin has the same layout, so any file can be found without searching. A CloudPDF
plugin is laid out the same in `cloudpdf/plugin/<name>/` ([`packages.md`](./packages.md)):

```
packages/plugin/<name>/
  src/
    <name>.plugin.ts   the manifest
    token.ts           the capability token
    contract.ts        the public lens
    host-contract.ts   optional: the host lens
    internal.ts        optional: framework-only helpers
    index.ts           the implementation entry
    model.ts           state, transitions, projections, folds
    controller.ts      create(ctx) → { api, connect? }
    connect.ts         optional: wiring to sibling plugins
    services/          optional: plugin-private helpers shared by areas
    read/ write/ sync/ tools/   optional: one area per file
  test/                mirrors src/
```

| File               | Holds                                                                                            | Never holds                         |
| ------------------ | ------------------------------------------------------------------------------------------------ | ----------------------------------- |
| `<name>.plugin.ts` | `definePlugin(...)` inside the plugin factory                                                    | logic, subscriptions, registrations |
| `token.ts`         | the one `createCapabilityToken` call                                                             | anything else                       |
| `contract.ts`      | the capability interface, its public types, the token re-exported                                | implementation                      |
| `host-contract.ts` | the wider interface for siblings and adapters, and the same token widened with `createHostToken` | implementation                      |
| `internal.ts`      | helpers the framework adapters need and applications must not use                                | public API                          |
| `index.ts`         | the plugin factory and `export * from './contract'`                                              | anything else                       |
| `model.ts`         | the state type, `initial<Name>State()`, pure transitions, pure projections, folds                | I/O, engine calls, the context      |
| `controller.ts`    | `create<Name>Controller(ctx, config)`: builds the capability                                     | sibling registrations               |
| `connect.ts`       | `connect<Name>(ctx, api)`: registrations with siblings                                           | verbs, reads                        |

## The manifest

```ts
// packages/plugin/metadata/src/metadata.plugin.ts
export const metadataPlugin = () =>
  definePlugin({
    id: 'metadata',
    token: MetadataToken,
    scope: 'document',
    create: createMetadataController,
  });
```

`definePlugin(definition)` returns its argument, and reads the plugin's types
from it: the capability from `token`, the state from `state`, the settings from
`settings.defaults`. A manifest passes no type arguments. `create` receives a
`PluginContext<State, Settings>` and must return the capability; it is checked
against those types and never names them, so a controller that returns less
than the capability is a type error, not a narrower capability. A plugin
without `state` is stateless (`void`), and one without `settings` has
`NoSettings`: `ctx.settings()` throws there.

| Field      | Meaning                                                                                                                                                                                                                              |
| ---------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| `id`       | Unique in the plugin list. Names the state slice and appears in errors.                                                                                                                                                              |
| `token`    | The capability token this plugin provides. Omit for a plugin without a capability.                                                                                                                                                   |
| `scope`    | `'workspace'` (the default: one instance) or `'document'` (one instance per open document).                                                                                                                                          |
| `requires` | Tokens that must be installed. Validated when the kernel is created.                                                                                                                                                                 |
| `optional` | Tokens this plugin uses when they are installed.                                                                                                                                                                                     |
| `state`    | `() => State`: the initial session state, built for every instance. Omit for a stateless plugin.                                                                                                                                     |
| `settings` | `{ defaults, registered }`: the plugin's settings, what the app registered over the defaults. The kernel builds their store when it plans the plugin list; `ctx.settings()` reads it. See [Settings and state](#settings-and-state). |
| `create`   | `(ctx) => { api, connect? }`: builds one instance.                                                                                                                                                                                   |
| `inScope`  | Workspace plugins that take a document: `(api, documentId) => api`, the capability as seen from inside that document's scope, where calls that leave out the document use it. The kernel builds it once per document.                |

Configuration is an argument of the factory: its settings go into the
definition (see [Settings and state](#settings-and-state)), and anything else
is passed on to the controller through `create`:

```ts
// packages/plugin/form/src/form.plugin.ts
export const formPlugin = (config?: FormConfig) =>
  definePlugin({
    id: 'form',
    token: FormToken,
    scope: 'document',
    requires: [InteractionToken],
    optional: [AnnotationToken, ActionsToken],
    state: initialFormModel,
    settings: { defaults: FORM_DEFAULTS, registered: config },
    create: createFormController,
  });
```

A definition is an immutable recipe that two kernels may share. Nothing that
belongs to an instance (registries, caches, timers) lives in the manifest or
in module scope; it lives in the controller.

## Tokens and contracts

**The token.** `token.ts` calls `createCapabilityToken` once for the package.
The `hint` is appended to the error a user sees when a plugin requires this
token and it is not installed, so the error carries its own fix.

```ts
// packages/plugin/form/src/token.ts
export const FormToken = createCapabilityToken<FormCapability>('form', {
  hint: `add formPlugin() from '@embedpdf/plugin-form' to your plugins list`,
});
```

**The public lens.** `contract.ts` declares the capability interface
(`<Name>Capability`) and every type it mentions, and re-exports the token.
Application code, other plugins and adapters depend on this file. Every member
gets TSDoc as described in [`comments.md`](./comments.md): a one-sentence
summary, the `PluginError` codes it rejects with, and the events it fires.

**The host lens.** Some members exist only for sibling plugins and framework
adapters: registration seams, render feeds, sinks. They go into
`<Name>HostCapability extends <Name>Capability` in `host-contract.ts`, typed
over the same runtime token:

```ts
// packages/plugin/form/src/host-contract.ts
export interface FormHostCapability extends FormCapability {
  ensureLoaded(page: PageRef): Promise<void>;
  notifyWidgetEvent(
    field: FormFieldRef,
    widget: AnnotationRef,
    event: PdfAnnotationEventKind,
  ): void;
  // …
}

export const FormToken = createHostToken<FormHostCapability>(PublicFormToken);
```

`createHostToken` returns the same object typed wider, so both lenses resolve
the same instance. A plugin with a host lens registers the host token in its
manifest, so `definePlugin` reads the host capability from it.

**Framework-only helpers.** `internal.ts` holds what adapters need and
applications must not use. It is a visibility boundary, not a bundle
boundary.

## Package entries and bundle boundaries

Every plugin package publishes deliberate dependency doors:

- `@embedpdf/plugin-<name>` is the implementation opt-in: import it for
  `<name>Plugin()`, or from the framework feature entry that installs and
  re-exports that plugin. The root re-exports the public contract.
- `@embedpdf/plugin-<name>/contract` is the public capability protocol: the
  one runtime token, the types, and small protocol helpers. Its runtime
  import graph must not reach the implementation (the manifest or the
  controller).
- `@embedpdf/plugin-<name>/contract/host` is optional. It exposes the host
  lens over the same token object.
- Named entries such as `/destination`, `/authoring` or `/scripting` expose a
  deliberate pure helper feature that is neither a contract nor the full
  implementation.
- `@embedpdf/plugin-<name>/commands` is optional. It holds the plugin's
  commands. See [Commands](#commands).

The source rules are mechanical:

1. Plugin source never imports another plugin's bare package root, not even
   for types. Use `/contract`, `/contract/host`, or a named helper entry.
2. Framework source follows the same rule for sibling plugins. A framework
   feature may import its own plugin's root only when that feature entry
   re-exports the root and therefore opts users into the implementation.
3. Application and composition source may import a bare plugin root in a
   module that imports that plugin's factory. Elsewhere, even type-only and
   token imports use the contract entry.
4. `requires` and `optional` describe kernel relationships. They do not
   create a JavaScript module boundary and do not replace contract imports.
5. The token is defined once. The root, `/contract`, `/contract/host` and
   `/internal` re-export or widen the same token; `createCapabilityToken` is
   never called twice.

`pnpm check:plugin-boundaries` checks these rules locally and in CI.

## Commands

A plugin ships the commands for what it does. The commands plugin runs
commands and knows no plugin; only the shell and i18n, which it needs itself.

- The list lives in `src/commands.ts`, exported as `./commands`. That entry
  is its one door: the package root does not re-export it.
- It is typed with core's `CommandDefinition` and `CommandFamily`, and reads
  capabilities with `context.tryGet(Token)` from `./contract`. Its runtime
  import graph must not reach the implementation, as for a contract.
  `pnpm check:plugin-boundaries` checks it.
- A plugin exports a function that makes its list, named after the plugin:
  `createStageCommands()`. Always a function, so a list can gain an argument
  later without breaking anyone. It takes one only when the list reaches the
  browser, and then only its own part of it:
  `createSelectionCommands({ copySelection })`. Plugins never touch the DOM.
- Each framework's feature entry exports the list ready to spread, always as
  a constant, made once: `stageCommands` from `/stage`, `selectionCommands`
  from `/selection`. That is what an app imports.
- `standardCommands` is a join the framework packages make, of the lists of
  the owners every viewer has: Stage, interaction, selection, annotation,
  history, render and the documents (`@embedpdf/core/commands`). A plugin
  that is not in every viewer never joins it. Its app spreads its list next
  to `standardCommands`.
- A command another plugin's state decides asks that plugin through its
  contract, never by name of a third: a tool says whether it may be used
  (`Tool.canUse()`), so the tool commands ask the interaction plugin, not the
  plugin that owns the tool.
- Tests sit beside the list, in `test/commands.test.ts`, on
  `createTestCommandContext()` from `@embedpdf/core/testing`.
- `@embedpdf/plugin-commands/standard` is the list as it was at 3.2, kept for
  code written against it. Nothing new joins it.

## The controller

`controller.ts` exports `create<Name>Controller(ctx, config?)`, the manifest's
`create`. It returns `{ api, connect? }`:

- `api` is the capability. It is built once and never replaced.
- `connect` runs once, after this plugin and its dependencies are created (see
  [`architecture.md`](./architecture.md#scopes-and-bring-up)). The first loads
  of the plugin's mirrors start right after it.

Inside `create` a controller creates its event sources, its mirrors and its
`ctx.state.onChange` listener, and assembles the reads and verbs. It may
resolve siblings it needs for its reads and verbs. It does not register
anything with a sibling, and does not subscribe to sibling events or to
document events (a mirror subscribes by itself); that is `connect`'s job.

A controller that grows past a few hundred lines splits into areas, one per
file under `read/`, `write/`, `sync/` and `tools/`. Each area is a function
that receives the context and the services it needs, and returns its slice of
the capability with `satisfies Partial<Capability>`. `composeApi` joins the
slices and throws if two slices define the same member:

```ts
// packages/plugin/form/src/controller.ts
export function createFormController(ctx: FormContext) {
  const services = createServices(ctx);
  const { events } = services;

  const fields = createFieldReads(ctx, services);
  const widgets = createWidgetReads(ctx, services);
  const values = createValueWrites(ctx, services);
  // …

  const api = composeApi('form', [
    ctx.settings().api,
    fields.api,
    widgets.api,
    values.api,
    // …
    {
      canFill: () => ctx.allows('doc.forms.fill'),
      onValueChanged: events.valueChanged.on,
      // …
    },
  ]) satisfies FormHostCapability;

  return {
    api,
    connect: () => connectForm(ctx, api),
  };
}
```

`services/` holds what several areas share, built once by
`createServices(ctx)`: the mirrors, the event sources, resolved siblings,
queues. A plugin that uses the context in many files names its type once:
`export type FormContext = PluginContext<FormModel, FormSettings>` in
`services/context.ts`.

## `connect.ts`

Everything that registers with a sibling runs in `connect`: tools and
handlers on the interaction hub, behaviors on the annotation plugin, executors
and sinks on the actions plugin, subscriptions to sibling events, reactions
to document events, `ctx.watch` on state the plugin does not own. Every
registration's `Unsubscribe` goes to `ctx.cleanup`, even when both sides
close together.

```ts
// packages/plugin/link/src/connect.ts
export function connectLink(ctx: PluginContext<void>): void {
  const annotation = ctx.tryGet(AnnotationToken);
  if (!annotation) return;
  const interaction = ctx.get(InteractionToken);
  ctx.cleanup(
    annotation.registerBehavior({
      id: 'link-nav',
      matches: (target) => target.subtype === 'link',
      engaged: () => interaction.activeToolEnables('link-nav'),
    }),
  );
}
```

## Dependencies

| Member                                  | Behavior                                                                                                 |
| --------------------------------------- | -------------------------------------------------------------------------------------------------------- |
| `ctx.get(token)`                        | The capability for this plugin's scope (this document, or the workspace). Throws when it cannot resolve. |
| `ctx.tryGet(token)`                     | The same, or `null` when the plugin is not installed or not available.                                   |
| `ctx.forDocument(token, documentId)`    | The capability for another document. For workspace plugins.                                              |
| `ctx.tryForDocument(token, documentId)` | The same, or `null`.                                                                                     |

- A plugin declares every token it resolves: required ones in `requires`,
  optional ones in `optional`. Its own token and `DocumentsToken` need no
  declaration. The host token of a plugin is the same object as its public
  token, so declaring either covers both.
- In development (`NODE_ENV` is not `production`), resolving an undeclared
  token throws:

  ```
  [kernel] plugin "x" resolved capability "y" without declaring it; add the token to its `requires` or `optional` list.
  ```

- The one exception is a plugin that resolves capabilities for code the host
  supplies, such as the commands plugin running command definitions. It sets
  `resolvesAnyCapability: true` in its manifest; the kernel then allows any
  token and neither orders nor validates those dependencies.

- `createKernel` validates the plugin list before building anything, and
  rejects: the same plugin installed twice, two plugins with one id, two
  plugins providing one token, a required token no plugin provides (with the
  token's `hint`), a workspace plugin that requires a document-scoped token,
  and dependency cycles.
- Plugins are created and connected in dependency order, so a required
  sibling exists when `create` runs.
- A workspace plugin reaches document plugins with `ctx.forDocument` and
  declares their tokens as `optional`.
- A workspace capability resolved for a document (`ctx.get` in a document
  plugin, `useCommands()` inside a `<DocumentScope>`) is its `inScope` view:
  `commands.execute(id)` runs for that document, `documents.download()`
  downloads it.

## The document

- `ctx.doc` is the guarded engine handle of the plugin's document. Every call
  through it rejects `instance-closed` once the instance closed, is aborted
  when the instance closes, and rejects with `PluginError` instead of raw
  engine errors. It is never null in a document plugin, so it is never
  null-checked. Reading it in a workspace plugin throws.
- `ctx.document()` is the page registry (`DocumentMeta`: pages, revision,
  render policy). A page argument is a `PageRef` or an index, looked up two
  ways. Reads use `ctx.getPage(page)`, which returns the page or `null`; verbs
  use `ctx.pageOf(page)`, which returns the page or throws `not-found`.
  `ctx.assertPageRef(ref)` throws `not-found` for a foreign page.
- A read given a page that no longer exists returns empty (`[]`, `0` or
  `null`); a verb refuses it. Reads run while rendering, and a page deleted
  mid-render must not break a layer: Search's `listHits({ page })` and
  `getHitCount(page)` answer `[]` and `0` for it, and `search({ from })`
  rejects `not-found`.
- `ctx.allows(permission)` is what every `can*` twin reads, and
  `ctx.assertAllowed(permission, operation)` is how the verb refuses: it
  throws `permission-denied` with `error.permission` set. Both read the bound
  document, so a workspace plugin asks the `can*` twin of the document plugin
  it acts through (`ctx.forDocument(token, documentId)`).
- Engine values are in page space, the space plugins work in, so nothing
  converts them.

### Inputs to engine calls

A caller can change its draft as soon as the verb returns a promise. Use
`ctx.changes.stage()` or a hold's `set()` directly when the operation is
ready. They capture the data for the engine and for pending views. Pass
plain or reactive data through the same path in every framework.

If you wait, retain data or queue a callback before that point, capture the
values you will use later with `snapshotInput` from `@embedpdf/core`. Name
the plugin and operation. Keep the captured value for checks, the write
and any event reporting the result. For example, a signature's destination
must stay the same while its image loads.

```ts
const target = snapshotInput(field, 'signature', 'signature.fillField');
const bytes = await markBytes(mark);
await setAppearance(target, bytes, options);
```

For a serial queue, use `queue.withInput(operation, data, run, options)`.
Read the data from the argument to `run`. A closure over the caller's object
would still see later edits. If the operation needs only keys, derive them
before queueing. Resolve the keys against the current document and check
permissions when the operation runs.

```ts
return queue.withInput(
  'actions.execute',
  { tree, context },
  async (input) => run(input.tree, input.context, signal),
  { signal },
);
```

A `stage({ send })` callback closes over its own arguments. Capture its
data before scheduling the callback. Keep signals, signing keys, ports and
callbacks separate so cancellation and live resources still work. Follow
the [binary ownership rules](./architecture.md#data-sent-to-a-worker).

## Lifetime and async

Everything a plugin acquires is owned by its instance and released when the
instance closes (a document plugin) or the kernel is destroyed (a workspace
plugin).

| Member                          | Behavior                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| ------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `ctx.isOpen()`                  | Whether the instance is still open: false from the moment its document starts closing (for a workspace plugin, the kernel being destroyed), also inside the store subscribers the close's own steps call. From then on a state write is dropped and reported. A verb asks it right before it writes state or fires an event where the close can have come since its last check: a store subscriber can close the document while a state write runs, before the event that follows it. |
| `ctx.whileOpen(task)`           | Wait for `task` while the instance is open: the close aborts it if it can be, and rejects `instance-closed` at once. For work a verb waits for that isn't the engine's, such as an app's callback or a network check; an engine call through `ctx.doc` ends at the close already. In `ctx.cancellable(signal, ctx.whileOpen(task))`, the caller's cancel reaches the task too.                                                                                                        |
| `ctx.cleanup(teardown)`         | Run `teardown` at close. Asynchronous teardowns are awaited. Registering after the owner closed runs the teardown immediately.                                                                                                                                                                                                                                                                                                                                                        |
| `ctx.listen(source, listener)`  | Subscribe to an `EventHook` or anything with `subscribe` for the instance's lifetime. The kernel owns the unsubscribe.                                                                                                                                                                                                                                                                                                                                                                |
| `ctx.acquire(get, dispose)`     | `get(lifetime)` a resource and register `dispose`. A resource that arrives after close is disposed and the call rejects `instance-closed`.                                                                                                                                                                                                                                                                                                                                            |
| `ctx.latest(key)`               | A newest-wins lane: `lane.run(async (run) => …, options)`. Starting a run aborts the previous one; a superseded run cannot publish (`run.commit(fn)` returns false) and rejects `operation-cancelled`.                                                                                                                                                                                                                                                                                |
| `ctx.serialQueue(key?)`         | A per-key queue: operations run one at a time, in submission order, and a failure does not affect later operations. `queue.idle()` resolves once everything queued so far has finished. `queue(operation, { signal })` skips an operation whose signal fired before it started.                                                                                                                                                                                                       |
| `ctx.onSettle(flush)`           | Run `flush` before the document's file is read, and wait for it: send what the plugin holds back from the engine. Document plugins only. See [`state-and-sync.md`](./state-and-sync.md#held-back-writes).                                                                                                                                                                                                                                                                             |
| `ctx.aroundDownload(wrap)`      | Run something of the document's own around every read of its file: `wrap(read)` returns the bytes `read()` gives, doing what comes before and after (the actions plugin's save actions). Document plugins only; the first registered is outermost.                                                                                                                                                                                                                                    |
| `ctx.aroundPrint(wrap)`         | Run something of the document's own around every print dialog: `wrap(print)` calls `print()`, doing what comes before and after (the actions plugin's print actions). A print that starts inside the wrap (a document script's `print()`) is started, never awaited: awaiting it would wait for itself. Document plugins only; the first registered is outermost.                                                                                                                     |
| `ctx.cancellable(signal, task)` | Run an engine call the caller can cancel: it is aborted when `signal` fires, and rejects `operation-cancelled`. Every async verb passes its `options.signal` through it.                                                                                                                                                                                                                                                                                                              |
| `ctx.events.source<T>()`        | An event source, disposed at close.                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| `ctx.clock`                     | Time, from the host: `after(ms, run)` and `nextFrame(run)` return their cancel; `hasFrames` is false where nothing paints (Node, most tests). What the instance scheduled is cancelled at close.                                                                                                                                                                                                                                                                                      |

- Queues come from `ctx.serialQueue(key)`, never from a local
  `createSerialQueue()`.
- Time comes from `ctx.clock`, never from the environment: no `setTimeout`,
  `setInterval` or `requestAnimationFrame` in a plugin or a `*-core` package
  (lint enforces it). The host decides what a timer and a frame are when it
  builds the kernel (`createKernel({ clock })`): the framework viewers pass
  `browserClock()` from `@embedpdf/web`, and without one the kernel uses
  `timerClock`, timers and no frames. A helper an app calls with no context,
  such as `persistStampLibraries`, coalesces with promise steps instead of a
  timer.
- An operation on queue A may enqueue into queue B and await it, but never
  the other way round on the same pair: that deadlocks.
- The search plugin runs every search on `ctx.latest('session')`, so a new
  query cancels the previous scan and a stale scan can never write its hits.

## Settings and state

Every plugin with settings declares them in its definition, and declares the
state a UI shows once, next to its contract.

```ts
// search.plugin.ts: the settings, what the app registered over the defaults.
// SearchConfig is DeepPartial<SearchSettings>. No type arguments: the settings
// type comes from SEARCH_DEFAULTS, the state from initialSearchModel, the
// capability from SearchToken.
export const searchPlugin = (config?: SearchConfig) =>
  definePlugin({
    id: 'search',
    token: SearchToken,
    // …
    state: initialSearchModel,
    settings: { defaults: SEARCH_DEFAULTS, registered: config },
    create: createSearchController,
  });

// controller.ts: the context type is the controller's parameter, and the
// definition is checked against it. The capability spreads the settings calls;
// the controller reads get() where it uses a setting, so a change is live.
export function createSearchController(
  ctx: PluginContext<SearchModel, SearchSettings>,
) {
  const settings = ctx.settings();
  // …
  const arrival = { ...settings.get().reveal, ...options };
  // …
  return {
    api: {
      ...settings.api /* getSettings, updateSettings, resetSettings, onSettingsChanged */,
      search,
    },
  };
}

// state.ts: the page's State table, as code
export interface SearchState {
  /** How many matches the search found so far. */
  readonly hitCount: number;
  /** Where the search is: `idle`, `searching`, `complete`, `cancelled` or `error`. */
  readonly status: SearchStatus;
}

export const searchState = defineState(SearchToken, {
  read: (search): SearchState => ({
    hitCount: search.getHitCount(),
    status: search.getStatus(),
  }),
  empty: { hitCount: 0, status: 'idle' }, // with no document
});
```

- There is one settings store per plugin registration. The kernel builds it
  when it plans the plugin list, so the settings exist before any document
  opens: `kernel.settingsOf(token)` reads and changes them with no document,
  and an app may set them before opening one. Every open document shares the
  store, so `updateSettings()` reaches them all, and the ones opened later.
- Nested objects merge, arrays and values replace, `undefined` is ignored, and
  `resetSettings()` goes back to what the app registered. `onSettingsChanged`
  carries `{ settings, changed }`, `changed` naming the top-level settings
  whose value changed.
- The settings store owns changed arrays and the data in them. Callbacks
  and live services keep their identity. A plugin that retains app data
  outside the store uses `snapshotInput` before storing it. Test that
  changing the original selection or draft leaves readers and event
  payloads unchanged until the next explicit update.
- A controller reads `settings.get()` where it uses a setting, never a copy
  made in `create`, so a change applies at once. The Stage keeps its own
  per-view settings.
- A controller names its context type in its parameter,
  `PluginContext<State, Settings>`, and the definition must match it: a
  definition that forgets `settings` while the controller reads them is a
  type error, and so is `ctx.settings()` in a plugin that declares none.
- Every value in the State table is state, and its event is a state-change
  event derived in the plugin's one `ctx.state.onChange` listener, even when
  it reads like progress: Search's `onProgressChanged` fires when `progress`
  changes, including its reset when a new search starts
  ([`events.md`](./events.md#state-change-events)).
- The State table has a named interface, `XState`, exported with its
  declaration, and `read` returns it. The plugin's model, the state its
  controller keeps in `model.ts`, is `XModel` (`initialXModel()`). The name is
  what the adapters' published types print (`StateHook<SearchState>`): with an
  inferred object TypeScript writes out every field instead, and may name a
  field's type through the engine package, which an adapter doesn't depend on,
  so the build copies the engine's types in and fails
  ([`tooling/build`](../../tooling/build/README.md), law 6).
- An adapter turns a state declaration into its framework's form with one
  generic function, and a plugin's settings with another (React:
  `export const useSearchState = stateHook(searchState)` and
  `export const useSearchSettings = settingsHook(SearchToken)`). Getters in
  `read` return the same value while nothing changed, so readers re-render
  only when a field does. The settings hook reads through the kernel, so it
  works without a document, and so do the settings calls of `useSearch()`'s
  stand-in.
- A color setting whose default follows the accent defaults to `null` in the
  plugin's defaults (selection's `color`, `handles.color`): the adapter paints
  it with `paint()` and, for a translucent one, `mixAccent()` from
  `@embedpdf/web`, so `--epdf-accent` and the viewer's `accent` reach it. A
  color with its own default (Search's `highlight.color`) is a plain value.
- The docs' Settings and State tables are checked against these declarations.

### Locking a setting

A setting another part of the viewer must hold for one document, whatever the user or the app
asks (a plugin that shows one page at a time), is locked by the plugin that owns the setting, never
by hiding its controls. The convention, with the Stage as its first owner:

- The owner offers `lockSettings(lock)`, which returns the function that lets go, and
  `getLock(key)`, which gives the holder or `null`. A lock is `{ settings, by, reasonKey? }`:
  the values it holds, who holds them (a plugin's id, or `'app'`), and the translation key of the
  sentence its controls show. `SettingLock` (`by`, `reasonKey`) is in `@embedpdf/core`.
- A lock is the last layer of the owner's resolution, over every writer: the Stage's effective
  settings are its base (registration and `updateSettings()`), then the matching responsive
  rules, then the locks. Writes still land underneath, so nothing throws and the user's own choice
  is back when the lock goes. A setting that something writes outside that resolution (the
  Stage's `zoom`, which gestures set) isn't lockable until it is held against that writer too.
- Two locks on one setting with the same value both hold; one with another value is refused
  (`conflict`), naming the holder. Nothing replaces anything implicitly.
- Locks are kept in state, so a lock that changes no value still re-resolves the controls.
- A command that changes a setting declares it with `locked: (context) => owner.getLock(key)`. The
  commands plugin turns a lock into the third refusal reason, `'locked'`, beside `'turned-off'`
  and `'not-allowed'`: disabled whatever `notAllowed` says, still `active` for its own value, with
  the lock's sentence as `disabledReason`.
- A plugin locks synchronously in `connect()`. Every document plugin connects before the document
  is `ready` and no view mounts before `ready`, so the first layout is already locked.
- A lock lasts as long as its document. Letting go is for a lock that ends while the document stays
  open; a plugin holding one for the document's whole life registers no cleanup for it (state
  writes after close are dropped). `getViewState()` saves what's under the locks.
- The kernel's own settings stores are shared by every open document, so a lock there would hold
  for all of them: they get the same names when a plugin first needs one.

## Errors

A capability rejects (or throws) with `PluginError` only:

```ts
new PluginError(code, capability, message, { cause?, details?, permission? });
```

| Code                  | Meaning                                                                       |
| --------------------- | ----------------------------------------------------------------------------- |
| `permission-denied`   | The session may not do this. `error.permission` names the missing permission. |
| `unsupported`         | The engine or document cannot do this.                                        |
| `not-found`           | A ref names nothing in this document.                                         |
| `not-ready`           | The resource is not loaded or the document not open yet.                      |
| `invalid-input`       | The arguments are wrong.                                                      |
| `conflict`            | A concurrent change or a version conflict.                                    |
| `instance-closed`     | The instance closed before the call finished.                                 |
| `operation-cancelled` | The caller cancelled, or a newer call superseded this one.                    |
| `operation-failed`    | Anything else.                                                                |

- Calls through `ctx.doc` already reject with `PluginError`: the guarded
  handle maps engine errors with `toPluginError(capability, error)`.
  Cancellation becomes `operation-cancelled`, never `operation-failed`.
- Code that catches something else converts it with `toPluginError`.
- State and event payloads carry the serializable summary
  `toPluginErrorInfo(error)`, never the error object.
- Callers match on `code` (`isPluginError(error, 'conflict')`), never on the
  message.
- A verb that can refuse has a `can*` twin reading `ctx.allows(permission)`,
  and refuses with `ctx.assertAllowed(permission, operation)`, never a
  hand-built `PluginError` ([`permissions.md`](./permissions.md)).
- A refusal before anything started only rejects: no state changes and no
  event fires, not even the verb's failure event. Search refuses a search
  without `doc.text.search`, or from a page that isn't there, before its
  session is touched, so `getStatus()` is what it was and `onFailed` stays
  quiet. `onFailed` is for work that started and then failed.
- A best-effort batch verb resolves with `BatchResult<T, R>`
  (`applied`, `skipped`, `failed`) instead of rejecting on the first failure.

## A minimal complete plugin

A document-scoped plugin that mirrors the document title and remembers
whether a title editor is open. It shows a mirror with a fold, fact events
with their origin, `onResynced`, session state with transitions and a derived
state-change event, a verb with a permission gate, and the manifest.

```ts
// token.ts
import { createCapabilityToken } from '@embedpdf/core';

import type { TitleCapability } from './contract';

export const TitleToken = createCapabilityToken<TitleCapability>('title', {
  hint: "add titlePlugin() from '@embedpdf/plugin-title' to your plugins list",
});
```

```ts
// contract.ts
import type {
  EventHook,
  EventOrigin,
  OperationOptions,
  ResourceStatus,
} from '@embedpdf/core';

export { TitleToken } from './token';

/** A confirmed change of the title, whoever made it. */
export interface TitleChangedEvent {
  readonly title: string | null;
  readonly previous: string | null;
  readonly origin: EventOrigin;
}

/** The title was loaded or reloaded from the engine. */
export interface TitleResyncedEvent {
  readonly title: string | null;
}

/** The title editor opened or closed. */
export interface TitleEditorChangedEvent {
  readonly open: boolean;
}

export interface TitleCapability {
  /** The confirmed title; null before the first load lands or when the document has none. */
  getTitle(): string | null;
  /** Load state of the title. */
  getStatus(): ResourceStatus;
  /** Whether this session may change the title. */
  canEdit(): boolean;
  /**
   * Set the title. When it resolves, `getTitle()` returns the new title and
   * `onTitleChanged` has fired. Rejects with `permission-denied`,
   * `operation-cancelled` or `instance-closed`.
   */
  setTitle(title: string | null, options?: OperationOptions): Promise<void>;
  /** Whether the title editor is open. */
  isEditorOpen(): boolean;
  /** Open the title editor. Fires `onEditorChanged`. */
  openEditor(): void;
  /** Close the title editor. Fires `onEditorChanged`. */
  closeEditor(): void;
  /** Read the title from the engine again. */
  refresh(): Promise<void>;
  /** A confirmed title change, from this session or another. */
  readonly onTitleChanged: EventHook<TitleChangedEvent>;
  /** The title was loaded or reloaded. */
  readonly onResynced: EventHook<TitleResyncedEvent>;
  /** The editor opened or closed. */
  readonly onEditorChanged: EventHook<TitleEditorChangedEvent>;
}
```

```ts
// model.ts
import type { DocumentEvent } from '@embedpdf/core';

/** The session state: whether the title editor is open. */
export interface TitleModel {
  readonly editorOpen: boolean;
}

export const initialTitleModel = (): TitleModel => ({ editorOpen: false });

export const openEditor = (state: TitleModel): TitleModel =>
  state.editorOpen ? state : { ...state, editorOpen: true };

export const closeEditor = (state: TitleModel): TitleModel =>
  state.editorOpen ? { ...state, editorOpen: false } : state;

/** Apply one confirmed event to the mirrored title. The same for every origin. */
export const foldTitle = (
  title: string | null,
  event: DocumentEvent,
): string | null =>
  event.type === 'metadata.updated' ? event.metadata.title : title;
```

```ts
// controller.ts
import type { DocCapability, PluginContext } from '@embedpdf/core';

import type {
  TitleCapability,
  TitleChangedEvent,
  TitleEditorChangedEvent,
  TitleResyncedEvent,
} from './contract';
import { closeEditor, foldTitle, openEditor, type TitleModel } from './model';

const EDIT_SCOPE: DocCapability = 'doc.metadata.modify';

export function createTitleController(ctx: PluginContext<TitleModel>) {
  const titleChanged = ctx.events.source<TitleChangedEvent>();
  const resynced = ctx.events.source<TitleResyncedEvent>();
  const editorChanged = ctx.events.source<TitleEditorChangedEvent>();

  // The confirmed title: changed only by loads and by folding confirmed events.
  const title = ctx.mirror<string | null>({
    name: 'title',
    initial: () => null,
    load: async (doc) => ({ value: (await doc.metadata.get()).title }),
    fold: foldTitle,
    changed: ({ cause, event, previous, next }) => {
      if (cause === 'load') resynced.emit({ title: next });
      else if (event?.type === 'metadata.updated') {
        titleChanged.emit({ title: next, previous, origin: event.origin });
      }
    },
  });

  // State-change events, derived from every committed change.
  ctx.state.onChange(({ previous, next }) => {
    if (previous.editorOpen !== next.editorOpen)
      editorChanged.emit({ open: next.editorOpen });
  });

  const canEdit = () => ctx.allows(EDIT_SCOPE);

  const api: TitleCapability = {
    getTitle: title.get,
    getStatus: title.getStatus,
    canEdit,
    async setTitle(next, options) {
      ctx.assertAllowed(EDIT_SCOPE, 'title.setTitle');
      // The engine publishes `metadata.updated` before this resolves, so the
      // mirror holds the new title when the await returns.
      await ctx.cancellable(
        options?.signal,
        ctx.doc.metadata.update({ title: next }),
      );
    },
    isEditorOpen: () => ctx.state.get().editorOpen,
    openEditor: () => ctx.state.update(openEditor),
    closeEditor: () => ctx.state.update(closeEditor),
    refresh: () => title.refresh(),
    onTitleChanged: titleChanged.on,
    onResynced: resynced.on,
    onEditorChanged: editorChanged.on,
  };

  return { api };
}
```

```ts
// title.plugin.ts
import { definePlugin } from '@embedpdf/core';

import { TitleToken } from './contract';
import { createTitleController } from './controller';
import { initialTitleModel } from './model';

/** The document title, mirrored from the engine, and whether its editor is open. */
export const titlePlugin = () =>
  definePlugin({
    id: 'title',
    token: TitleToken,
    scope: 'document',
    state: initialTitleModel,
    create: createTitleController,
  });
```

```ts
// index.ts
export { titlePlugin } from './title.plugin';
export * from './contract';
```

Its tests are in [`testing.md`](./testing.md#the-test-context).

## Checklist

- The manifest only calls `definePlugin`, with no type arguments; settings
  are declared in it (`settings: { defaults, registered: config }`), and other
  configuration reaches the controller through `create`.
- One `createCapabilityToken` call, in `token.ts`; a host lens uses
  `createHostToken`.
- Every token the plugin resolves is in `requires` or `optional`, and is
  imported from a `/contract` entry.
- Session state changes only through transitions in `model.ts`.
- Engine data lives in a mirror or page mirror; verbs never write it.
- [Inputs to engine calls](#inputs-to-engine-calls) are staged immediately
  or captured before the first wait or deferred callback. A test edits the
  caller's draft before the operation settles.
- Events come from `ctx.events.source()`; fact events from where the
  confirmed event is applied, state-change events from `ctx.state.onChange`.
  A value in the State table is announced only from there.
- A getter given a page that isn't in the document returns empty; a verb
  refuses it with `not-found` (`ctx.getPage` for reads, `ctx.pageOf` for
  verbs).
- A refusal before the work starts only rejects: no state change, no event.
- Sibling registrations and subscriptions are in `connect`, and every
  `Unsubscribe` goes to `ctx.cleanup`.
- Every rejection is a `PluginError`, and the contract's TSDoc lists its codes.
- Tests under `test/` mirror `src/` (see [`testing.md`](./testing.md)).
