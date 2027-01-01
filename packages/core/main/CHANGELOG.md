# @embedpdf/core

## 3.12.0

### Minor Changes

- [#1335](https://github.com/embedpdf/embed-pdf-viewer/pull/1335) by [@moyangmu](https://github.com/moyangmu) – Add optional `MirrorSpec.predictAll(value, ops)` for single-pass pending-change prediction, and avoid replaying pending changes again when a mirror already shows their result.

## 3.11.0

### Minor Changes

- [#1317](https://github.com/embedpdf/embed-pdf-viewer/pull/1317) by [@bobsingor](https://github.com/bobsingor) – The viewer has a setting for the messages of a document, `alert`: a function that gets the message and `{ documentId, title }` in place of the browser's alert. `kernel.updateSettings({ alert })` changes it while the viewer runs, and `null` is the viewer's own way again.

  `PlatformToken` has `alert(message, { title })`, for a plugin that shows a message of the document's. A kernel you create yourself shows messages with `platform: browserPlatform()` from `@embedpdf/web`: without a `platform` and without an `alert`, none shows. An event has `hasListeners()`, for a plugin that does something only when someone listens.

- [#1326](https://github.com/embedpdf/embed-pdf-viewer/pull/1326) by [@bobsingor](https://github.com/bobsingor) – Add `documents.onIdChanged`, which says when a document gets its own id in place of a temporary one, with `documentId` and `previousDocumentId`. A tab starts with a temporary id when its source is a function or names no id, and gets its own while it opens, or when `retry()` opens it. The event fires before anything reads the documents again, so code that keeps an id is never behind.

- [#1307](https://github.com/embedpdf/embed-pdf-viewer/pull/1307) by [@bobsingor](https://github.com/bobsingor) – The viewer has a setting for how links open, `openUri`: a function that gets the address and `{ documentId }` in place of opening a new tab. `fetch` is a setting beside it, so `kernel.updateSettings()` can change both while the viewer runs, and `null` is the viewer's own way again.

  `PlatformToken` is there in every kernel, for plugins, commands and components of your own: `openUri(uri)` checks an address and opens it the app's way or the browser's, and `addressOf(uri)` says what would open. If you create a kernel yourself, pass `platform: browserPlatform()` from `@embedpdf/web`: without a `platform`, no address opens through it.

- [#1329](https://github.com/embedpdf/embed-pdf-viewer/pull/1329) by [@bobsingor](https://github.com/bobsingor) – The viewer has a setting for the files it needs, `pickFile`: a function that asks the user for one in place of the browser's file dialog. It gets `{ kind, accept, documentId, tool }`, and returns a `File`, or `null` when the user picks none. `kernel.updateSettings({ pickFile })` changes it while the viewer runs, and `null` is the viewer's own way again.

  `PlatformToken` has `pickFile({ kind, accept, tool })`, for a plugin or a component of your own that needs a file. A kernel you create yourself asks for files with `platform: browserPlatform()` from `@embedpdf/web`: without a `platform` and without a `pickFile`, it rejects with `unsupported`.

- [#1309](https://github.com/embedpdf/embed-pdf-viewer/pull/1309) by [@bobsingor](https://github.com/bobsingor) – `documents.save()` saves the document: the PDF with every change goes to the viewer's new `saveFile`, or to the browser as a download. It resolves `{ status: 'saved' }`, or `'cancelled'` when `saveFile` rejects with an `AbortError`. The changes stay unsaved until the file is stored, so a failed upload loses nothing, and people can go on working meanwhile.
  - `saveFile` and `printer` are settings of the viewer, beside `openUri` and `fetch`: `kernel.updateSettings()` changes them while it runs, and `null` is the viewer's own way again. `createKernel({ printer })` still sets the printer they stand in for.
  - `PlatformToken` has `saveFile(file, { kind })`, to save a file of a plugin or component of your own with the app's `saveFile`.
  - `createDocumentCommands()` needs no `saveFile` any more: `document:download` runs `documents.save()`.
  - One save of a document runs at a time, also when it closed and opened again meanwhile with the same id, so a slow upload never replaces a newer file.
  - A settings change takes an object with a function of its own whole, such as a printer or a signing key: half of one no longer passes type checking.
  - For plugins, `ctx.afterSave(run)` runs once a save worked, and `ctx.aroundDownload()` says whether the file is read for a save (`saving`).

  If you create a kernel yourself, pass `platform: browserPlatform()` from `@embedpdf/web`: without a `platform`, and without a `saveFile` of your own, nobody saves files, and the `document:download` and `snapshot:save` commands reject with `unsupported`.

- [#1331](https://github.com/embedpdf/embed-pdf-viewer/pull/1331) by [@bobsingor](https://github.com/bobsingor) – New `sharedByKey(create)`, next to `memo` and `memoByKey`: one object per key for as long as anyone holds it, then it's freed, and its key with it. Keys are primitives, such as a document's id. A workspace plugin can use it for what it caches by document, so a closed document doesn't stay in memory.

### Patch Changes

- [#1328](https://github.com/embedpdf/embed-pdf-viewer/pull/1328) by [@bobsingor](https://github.com/bobsingor) – `documents.onActiveChanged` fires once for a change, after every subscriber has read it, with the document that is active in the end. When a subscriber switched tabs during the change, it fired twice.

- [#1327](https://github.com/embedpdf/embed-pdf-viewer/pull/1327) by [@bobsingor](https://github.com/bobsingor) – A document scope keeps to its document when that document closes or hasn't opened yet. The workspace services in it (documents, commands, stamps) acted on the active document then, so a Stage left empty by `documents.close()` could download, save or print another tab's file without an error. Its reads are empty now, and its calls refuse, as they do for any document that isn't open: `documents.download()` rejects with `not-ready`. `kernel.capability(token, documentId)`, `kernel.tryCapability()` and the viewer's `forDocument(documentId)` do the same for an id that isn't open. Without a scope or an id, calls still use the active document.

  The Download and Print commands are enabled only while their document is open. They were enabled for one that was loading, locked or closed, and failed with `not-ready` when run.

- [#1312](https://github.com/embedpdf/embed-pdf-viewer/pull/1312) by [@bobsingor](https://github.com/bobsingor) – Open a document again right after closing it, without waiting for `close()`. `documents.open()` refused an id with `conflict` while its previous document was still closing, `openAll()` opened nothing for it, and a source function that gave that id left a failed tab. Now the new document has its tab at once, as `loading`, and opens when the old one has closed. An Angular `<epdf-stage [document]>` whose source changes to a new one with the same id, such as one with a fresh token, shows the document again instead of nothing. An id whose document is open still refuses with `conflict`.

  Answers that arrive after a document closed no longer reach another document that has its id by then: a late passphrase request of a grant, or a download that clears `hasUnsavedChanges`. A `documents.retry()` whose signal was already aborted leaves the failed document as it was; its tab could no longer be closed or retried.

## 3.10.0

## 3.9.0

### Minor Changes

- [#1261](https://github.com/embedpdf/embed-pdf-viewer/pull/1261) by [@bobsingor](https://github.com/bobsingor) – The viewer now waits for promises returned by `clientSync` and `serverSync` before opening a document, and a thrown or rejected setup error fails the open with the option to retry.

  Each callback receives a `signal` that aborts on setup failure or cancellation. On normal close, the viewer waits for outstanding sends up to the shared close deadline, then aborts the signal and runs any returned cleanup. A cleanup that arrives after cancellation still runs once.

## 3.8.0

### Minor Changes

- [#1254](https://github.com/embedpdf/embed-pdf-viewer/pull/1254) by [@bobsingor](https://github.com/bobsingor) – Connect annotation sync when a document opens: `sync` on `documents.open()` also takes `clientSync(connect)` or `serverSync(connect)`. `connect` is called once per open document with its id and its `doc.sync`, and may return a cleanup that runs as the document closes.

  The viewer's settings gain `sync` and `annotationNamePrefix`, beside `identity` and `scope`: every document opens with them unless it gives its own, and a document's `sync: null` opens it without sync. A change reaches the documents opened after it. `createSyncFollower()` is for a viewer whose `sync` is a prop: it answers with one connection per order, whose `connect` is the latest one given, so a connection written again at every render is no change of the setting. A document keeps the `connect` it reads as it starts to open, as it keeps its `identity` and `scope`.

  Closing a document opened with `sync` removes its tab immediately. The viewer gives pending edits and the connection's handlers up to 10 seconds in all to finish before it closes the engine document. A handler that fails is reported to the kernel's `report` with the document's id.

## 3.7.0

## 3.6.0

### Minor Changes

- [#1211](https://github.com/embedpdf/embed-pdf-viewer/pull/1211) by [@bobsingor](https://github.com/bobsingor) – `PluginContext` has `isOpen()` and `whileOpen(task)`, for a verb whose work its document can close under it.
  - **`isOpen()`** says whether the plugin instance is still open. It turns false the moment its document starts closing, or for a workspace plugin the moment the kernel starts being destroyed, and it already says false inside the store subscribers the close's own steps call. That is also when a state write starts being dropped and reported. A verb asks it right before it writes state or fires an event where the close can have come since its last check: a store subscriber can close the document while a state write runs, before the event that follows it.
  - **`whileOpen(task)`** waits for `task` while the instance is open. When it closes, the task is aborted if it can be, and the returned promise rejects `instance-closed` at once. It is for work a verb waits for that isn't the engine's, such as an app's callback or a network check; an engine call through `ctx.doc` ends at the close already. In `ctx.cancellable(signal, ctx.whileOpen(task))`, the caller's cancel reaches the task too: the promises both return carry `abort()`, as a call through `ctx.doc` does.

  The context from `createTestContext()` in `@embedpdf/core/testing` has both: closed once `destroy()` has started.

## 3.5.0

### Minor Changes

- [#1180](https://github.com/embedpdf/embed-pdf-viewer/pull/1180) by [@bobsingor](https://github.com/bobsingor) – `AssignedField`, what `ctx.allowsField()` and `ctx.assertAllowedField()` take, has the field's `name`. The engine finds a signed signature's lock on a field by that name, so a plugin passes the whole field: a field a signature locked is then refused, whatever the session's permissions. A caller that passes `{ groupId }` or `{ groupId, assignment }` alone is answered by the permissions, as before.

- [#1167](https://github.com/embedpdf/embed-pdf-viewer/pull/1167) by [@bobsingor](https://github.com/bobsingor) – A plugin's clock says what day it is: `ctx.clock.today()` gives the host's calendar day (`CalendarDay`: `year`, `month` from 1, `day`), the device's own in its time zone unless the host clock passes `today()`. `manualClock({ today })` fixes the day for a test.

  `ctx.allowsField()` and `ctx.assertAllowedField()` take a field's `assignment` beside its `groupId` (`AssignedField`), and pass both to the session's own check, which reads the assignment first: a field anyone fills in is every signer's, as the engine has it, and a refusal for one names `doc.forms.fill` (`doc.sign`), as the engine's does. A caller that passes `{ groupId }` alone is answered as before.

### Patch Changes

- [#1179](https://github.com/embedpdf/embed-pdf-viewer/pull/1179) by [@bobsingor](https://github.com/bobsingor) – A mirror's page reload no longer undoes a change that was confirmed while it ran: an annotation deleted, restored by an undo and deleted again by a quick redo stays deleted on screen. A page reload (`reload({ pages })`, read through `loadPages`) wrote the pages as the engine held them when it made the read, over events that had been folded since. Now those events, still folded as they arrive, are folded again over what the read brought: the pages are merged into the value from before them, so each holds once, and one that asks for a reload there gets it. A change that waits for its page reload is drawn in `view()` in the place of its event, with every event confirmed since folded over what it shows, so what the engine confirmed later shows later, whoever made it: a redo shows over the undo at every moment, and so does another session's change. A mirror also runs one read at a time, a full load or a page reload, so a read never lands after one that started later: the pages requested while a read runs are read after it, together, and a change that made several page reloads stays in `view()` until the last one lands. An event sent the moment the mirror tells of a change keeps its place behind the one being told, also while a load lands. A failed page reload is reported and followed by a full load, instead of leaving the mirror in `error` with the change it kept drawn over everything that came after; the status is `error` only when that full load fails too.

## 3.4.0

## 3.3.0

### Minor Changes

- [#1091](https://github.com/embedpdf/embed-pdf-viewer/pull/1091) by [@bobsingor](https://github.com/bobsingor) – `CommandDefinition`, `CommandFamily`, `CommandContext` and `IconAccent` are core types now, so a plugin can ship commands without depending on the commands plugin, which still exports them. `@embedpdf/core/commands` has `createDocumentCommands()`: download and print, which take the browser's file download as an argument. `@embedpdf/core/testing` gains `createTestCommandContext()`, a command context over stand-in capabilities for testing a plugin's commands.

## 3.2.0

### Minor Changes

- [#1054](https://github.com/embedpdf/embed-pdf-viewer/pull/1054) by [@bobsingor](https://github.com/bobsingor) – A plugin can stage a change that one of the engine's own verbs makes, such as an import: `ctx.changes.stage({ label, send })`. The queue calls `send(doc, { opId })` when it sends the change, so the verb keeps its place among the other changes, and the history records it as one step. `opId` names the change when the caller of the verb chose an id, and `history: false` keeps it out of the history. The new `HistoryOptions` type is the `history?: false` option a verb takes from its caller.

### Patch Changes

- [#1056](https://github.com/embedpdf/embed-pdf-viewer/pull/1056) by [@bobsingor](https://github.com/bobsingor) – The page list is read again when the event stream skipped events (`stream.desynced`). A page inserted or deleted by someone else while a viewer was too far behind used to show only after the document was opened again.

## 3.1.0

### Minor Changes

- [#1029](https://github.com/embedpdf/embed-pdf-viewer/pull/1029) by [@bobsingor](https://github.com/bobsingor) – `ctx.storeChangeCount()` says how many times the store changed: a state or mirror write anywhere, or a
  `ctx.notify()`, counted when the change happens, also while the change stream is held. Give it to
  `memo` or `memoByKey` as the input of a read whose answer comes from functions you can't name the
  inputs of, so the read asks them once per store change, however many readers ask. Test contexts
  from `@embedpdf/core/testing` have it too.

  `memo` and `memoByKey` compare their inputs with a plain loop, which makes every cached read a
  little cheaper.

### Patch Changes

- [#1030](https://github.com/embedpdf/embed-pdf-viewer/pull/1030) by [@bobsingor](https://github.com/bobsingor) – The page list takes a page scale change's new layout from its event, and shows a pending one at once. The test context's pages can carry viewports, and a document event that moves them wakes the store's readers, as in the kernel.

- [#1028](https://github.com/embedpdf/embed-pdf-viewer/pull/1028) by [@bobsingor](https://github.com/bobsingor) – A page mirror's write costs the same however many pages it holds. Each page load copied every
  loaded page's entry, so loading every page of a 1,000-page document took about 2,000 writes and
  1.5 million copies.

## 3.0.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt framework-independent EmbedPDF kernel. It owns serializable state, typed plugin capabilities, effects, scopes, and plugin lifecycle without depending on the DOM or a rendering engine.

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Adds `createEventHook` (the one capability-event primitive: subscribe-only `EventHook<T>` face, snapshot fan-out, listener error isolation, inert after dispose) and `createSerialQueue` (promise-tail serialization) to the core toolkit.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Remove the `refFromStableId` re-export and the `InvalidReference` and `WeakAnnotationSessionConflict` error mappings: an annotation's ref is its name for life.

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Export `PermissionDenied` and add `DocumentsCapability.allows()` so hosts can
  gate document-level print and download controls using the active document's
  security policy.

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/core/testing` gains `gate(engine)`, an engine whose documents hold every change until a test releases or refuses it, so a plugin's tests can see what the reads show while a change is on its way. A predicted `attachments.restore` op lets a view draw an undone attachment removal before the engine answers.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – One change per user action, shown at once:
  - **`ctx.changes`**, the document's change queue, shared by its plugins. `stage({ label, ops, undo? })` stages one change (the engine's ops) and sends it with `doc.apply` after everything staged before it; it returns the pending change, with its `opId` and the engine's answer (`result`). `hold(label)` gives a change that can be amended until it is sent (`open` says whether it still can, and `change` is the change it is once it has ops), `group(label, run)` makes everything staged inside `run` one change, `takeObjectNumber()` and `reserveObjectNumbers()` name new objects before the engine answers, and `pending()`, `hasPending()`, `whenSettled()`, `onStaged` and `onSettled` follow the queue. A refused create takes the changes that refer to what it would have created with it (`conflict`, `details.reason: 'dependency-refused'`). A download sends every open hold and waits for every answer first.
  - **Mirrors predict:** a mirror's or page mirror's spec takes `predict(value, op)`, and `view()` / `view(page)` show the confirmed value with this session's pending changes on top. A change leaves a view once that mirror holds its answer: when it folded the change's last event, even before the answer arrives, or after a read it asked for.
  - **One store update per change:** the events of one change land at once, whoever made it.
  - **What history reads:** a pending change says which change it undoes (`undoOf`, `null` for a change of ops) and its `merge` key: `hold(label, { merge })` makes consecutive holds with the same key one step of the history (the pauses of one typing session). `sendHolds()` sends every open hold now, as an undo does first.
  - The test context (`@embedpdf/core/testing`) has the same queue, sending through the test document's `apply`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A plugin has one context and one way to hold each kind of state.
  - `PluginDef` is `{ id, token?, scope?, requires?, optional?, state?, create }`; `create(ctx)` returns `{ api, connect? }`. The `initialState`, `reduce`, `capability`, `init` and `effects` fields are removed, and so are `Action`, `dispatch`, `getState`, `onAction`, `EffectContext` and the `CORE_*` action constants. `definePlugin<State, Capability>` takes two type parameters.
  - `ControllerContext` is merged into `PluginContext`: `ctx.state` (`get`, `update(transition, ...args)`, `onChange`) replaces `getState`/`dispatch`, `ctx.notify()` wakes readers of a resource, `ctx.watch(select, handler)` reacts to state the plugin does not own, and `ctx.core()`/the raw `ctx.subscribe` are gone (read the registry through `DocumentsToken`).
  - New `ctx.mirror(spec)` and `ctx.pageMirror(spec)` keep a local copy of engine data current from confirmed document events of every origin, with loads, replay past a cursor, resyncs on `stream.desynced` and `document.versioned`, statuses and `settled()`; `reload()` / `reload({ pages })` let a fold ask for a re-read. A failed load or page re-read reports `error` (the value is stale) until a full load succeeds.
  - New `memo` and `memoByKey` for identity-stable reads, and `createHostToken` for a plugin's host lens.
  - `resolvesAnyCapability: true` lets a plugin that runs host-supplied code (the commands plugin) resolve undeclared tokens without the development-mode dependency error.
  - `ChangeOrigin` is `{ locality, sessionId, actorId }`; `trigger` is removed.
  - `@embedpdf/core/testing`: `createTestContext` takes `state` (not `initialState`/`reduce`), accepts a real engine document as `doc`, provides a `DocumentsToken` registry for its one document, and `connect(instance)` starts mirrors like the kernel does.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `documents` follows the contract dictionary: `getActiveId`/`getActive` (was `activeId`/`active`), `list()` returns a readonly array, new `getCount`, `getOrder`/`setOrder`, `retry(id)` for a failed open, `rename`, and `save`/`saveLayer` (was `download`/`downloadLayer`) taking `OperationOptions`. Lifecycle is observable through kernel event hooks: `onOpened`, `onOpenFailed`, `onLocked`, `onClosed`, `onActiveChanged`, `onPagesChanged`. `DocInfo.error` is a `PluginErrorInfo`. `isDev()` no longer needs Node's ambient types. New `BatchResult<T, R>` — the outcome shape of every best-effort batch (`applied`, `skipped`, `failed`).

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `composeApi(id, slices)` builds a capability from area slices and refuses a member two slices define; `ctx.geometry.tryForPage(ref)` answers null for a page not in the document (beside the throwing `forPage`); the new `@embedpdf/core/testing` entry ships `createTestContext`, a kernel-shaped `ControllerContext` for plugin unit tests.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Add `ctx.measurer`, the host's text measuring: how wide text is in a font program, as the browser that draws it shapes it, for a plugin that lays text out as the engine does. `createKernel({ measurer })` takes a `HostTextMeasurer` (`ready(program)`, which starts loading a program that isn't; `refused(program)`, for one the host can't use; `width(program, text, rtl)` in thousandths of an em; and `onChange(listener)`, called when a program is ready or refused); a browser passes `browserTextMeasurer()` from `@embedpdf/web`. Without one, `ctx.measurer` is `null`. An instance's `onChange` listeners go when it closes. `createTestContext({ measurer })` takes one too.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `PredictedOp` gains `outline.restore`: the items as they were, at their place, which is how an undo of an outline change is drawn before the engine answers.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The documents capability speaks the same language as the rest of the API. `open()` and `retry()` resolve `{ document }`, a `DocumentInfo` (`id`, `name`, `status`, `pageCount`, `hasUnsavedChanges`, and `passwordProvided` or `error` when it's locked or failed), and the same object is what `get(id)`, `getActive()` and `list()` return until one of its fields changes. `DocInfo` is now `DocumentInfo` and `DocStatus` is `DocumentStatus`; `LockedDocumentInfo` and `FailedDocumentInfo` name a locked and a failed document, and `onActiveChanged` carries a `DocumentActiveChangedEvent` (was `ActiveDocumentChangedEvent`). `docInfoEquals` and `docInfoListEquals` are gone: `list()` is the same array until one of its documents changes, so compare by reference.

  `save()` and `saveLayer()` are `download(id?, { mode, signal })` and `downloadLayer(id?, { signal })`. A download refuses with `permission-denied` (and `error.permission` set to `doc.download`) before anything runs; `canDownload(id?)` and `canPrint(id?)` replace `allows()`. A download first settles what plugins hold back, then reads the file inside every `ctx.aroundDownload()` wrap a plugin registered: the actions plugin runs the document's own save actions there. `downloadLayer()` refuses `unsupported` on an engine that keeps layers itself.

  New: `hasUnsavedChanges` and the `onUnsavedChangesChanged` event (`{ documentId, hasUnsavedChanges }`). A change to a local document sets it; a download that read every change clears it. It stays false on an engine that stores each change as it's made.

  New: a `{ kind: 'url', url }` source, which the viewer downloads under the document's loading tab and stops when the tab closes. `open()` takes a `signal`, which closes a document still opening; `unlock(id, { password, signal })` and `retry(id, { signal })` take one too. Every verb rejects with `PluginError`.

  `getPage(page, id?)` takes a `PageRef` or an index, and `getPageAt()` is gone. `get(id?)` reads the document in scope without an id.

  The kernel has settings of its own, the viewer's: `identity` and `scope`, which every document opens with unless it has its own (which replace them), and `accent` and `page { background, shadow }`, which painted parts fall back to. `createKernel({ settings })` registers them, and the kernel has `getSettings()`, `updateSettings()`, `resetSettings()` and `onSettingsChanged`; an identity is replaced whole. `VIEWER_DEFAULTS`, `ViewerSettings` and `ViewerPageSettings` are exported, and so is `Identity`.

  `documentState` and `documentsState` declare the documents' state (the document in scope; every document and the active one) for the framework adapters. A settings declaration may name `whole` settings, which a change replaces instead of merging into. The test context has `aroundDownload()` and `download(read)`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `documents.save()` and `documents.saveLayer()` wait for what plugins hold back before they read the file, so the bytes have everything the user sees: text typed a moment ago, a drawing waiting for its next stroke, the text being typed in a form field, and writes still on their way. A plugin registers what it holds back with the new `ctx.onSettle(flush)`, and the kernel runs every flush and waits for it before it reads the file. The caller's `signal`, or closing the document, cancels the wait with `operation-cancelled`. A flush that fails is reported, and the file is then written from what the engine has.

  `ctx.serialQueue()` returns a queue with `idle()`, which resolves once everything queued so far has finished; a plugin whose queue carries document writes registers `ctx.onSettle(() => queue.idle())`. The test context from `@embedpdf/core/testing` has `settle()`, which runs the flushes as a download does.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Plugins ask about form fields one at a time: `ctx.allowsField('fill' | 'sign', field)` and `ctx.assertAllowedField(action, field, operation)`, which refuses with `permission-denied` naming what it would take (`fields:fill:group=buyer`). `resolvePageLayers` and the `PageLayerRights`, `PageRenderLayers` and `AnnotationAppearanceImage` types come from `@embedpdf/core`.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Re-exports the document fonts types from the engine: `FontList`, `Font`, `FontName`, `FontProgram`, `FontProgramInfo`, `FontResolution`, `FontResolveRequest`, `FontRestriction` and `FontSource`.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `createTestContext()` pages take a `tabOrder`, the order their annotations take keyboard focus in, for testing plugins that follow it.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `PredictedOp`: `forms.restore` carries the field's widget rows, and `forms.restoreWidget` (a widget's row and its field) is new, so the undo of a form change shows the field and its widgets as they were, before the engine answers.

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Add optional hints to capability tokens so missing-dependency errors can tell integrators which plugin to register.

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – A document opened with a grant reports what it waits for as `grantRequest`, and
  `retry()` takes the grant's `passphrase`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Kernel guarantees for the v3 authoring pattern. `planPlugins` rejects duplicate plugin ids, duplicate capability providers, and workspace plugins that require document-scoped tokens, naming both sides. Contexts resolve only declared tokens in development. State slices are held by per-instance leases: closing a document revokes its lease synchronously, so a retained context can neither read nor write a reopened document (`DocumentMeta.instanceId`). `documents` gains `listPages`, `getPage`, `getPageAt`, `getPageIndex` and `getRevision`. New: `PluginError` with stable codes and `toPluginError`, `EventHook` subscriptions with `{ signal }`, and the `create()` controller hook on `definePlugin` whose `ControllerContext` provides a guarded `doc` handle, `events.source`, `geometry.forPage`, `listen`, `waitFor`, `serialQueue`, `latest`, `acquire`, `assertPageRef` and `getPage`.

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – A settings declaration's `whole` names a setting inside a group by its path (`'snapshot.box'`), and a whole setting's change takes its defaults for what it leaves out, never the value before. `mergeSettings(settings, changes, declaration?)` takes the declaration (`defaults` and `whole`) instead of the `whole` list. `MirrorSpec.load()` answers `cursor?: number`, no `null`.

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – The page list shows this session's page edits before the engine answers: `DocumentMeta.pages` (and `ctx.getPage`, `ctx.pageOf`, `documents.listPages`) are the engine's pages with the pending changes' page ops replayed on top: a rotate, a move, a delete, a blank insert or a copy that names its pages, and `pages.restore`, a new predicted op for an undo that brings deleted pages back. An index a verb takes names a page of this list. `revision` and `onPagesChanged` move when the list does; an answer the prediction got right leaves the same list and the same page objects. `DocumentMeta.pendingPages` names the pages the engine doesn't have yet, with where each one's look comes from (`PendingPage`: `blank`, `own`, or `copy` of another page), and a page mirror reads such a page once the engine has it. `reorderBackOf`, `restoredPagesOf` and `rotateBackOf` are re-exported for a change's `undo`.

  `DocumentMeta.pageLabels` holds the page label sections, moved with the pending page edits as the engine moves them, so each page's `label` is the one the engine will give it. `pages.relabel`, a new predicted op, puts sections back in an undo.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Re-export `PageRef`, `toPageRef`, `pageRefsEqual`, `encodePageKey` and `decodePageKey` from the kernel entry, and describe `DocumentMeta.pages[].ref` as the durable page identity.

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Export `PageInsertResult`, `PageInsertBlankSpec`, and `PdfSize` from the main
  package so applications and plugins can type page-creation operations.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Re-exports the `AnnotationRef` type.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `ResourceStatus`, `ChangeOrigin` and `originOf` join the kernel vocabulary; `PluginErrorInfo` / `toPluginErrorInfo` give events and state a serializable error summary; a lane cancellation carries `{ runId, reason }` in its details.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – A plugin's own permissions work like the core's: declare them with `declare module '@embedpdf/core' { interface PluginPermissions { 'my-plugin.view': true } }`, and `ctx.allows()` and a command's `requires` take them, typed. `Permission` now includes them, and `PluginPermissions` is re-exported from `@embedpdf/engine-core` so the declaration merges.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The documents capability prints. `print(id?, { pages, includeAnnotations, onProgress })` makes the pages as they print (layers, annotations and form fields by their print settings) and hands them to the host's print dialog. `preparePrint(id?, options)` does that ahead and resolves `{ quality, pageCount, needsTap, print(), dispose() }`, so a dialog prepares when the user presses Print and then prints; its `print()` prepares again when the document changed since. `needsTap` is the printer's: `true` where printing works only from a tap (Safari), so a dialog asks for another tap once the print is ready. `getPrintQuality(id?)` says how it prints: `{ kind: 'pdf' }` — a copy of the pages as they print (`pages.extract` with `flatten: { usage: 'print' }`), sharp text and lines — with `doc.print.high`, a right to keep the copy (`doc.download` or `doc.download.flattened`) and a printer that prints PDFs; else pictures, `{ kind: 'images', dpi: 300 }` with `doc.print.high` or 150 DPI with `doc.print` only; `null` when it can't. When the printer turns the PDF down, preparing or printing, the same pages print as 300 DPI pictures. Form fields print whenever the user may read the form, with or without the annotations. Printing waits for changes still on their way, as a download does. The host hands the kernel its printer, `createKernel({ printer })` (`HostPrinter`, with `stagePdf` when it prints PDFs and `needsTap` when it prints only from a tap), and `canPrint()` is `doc.print` and a printer. A plugin runs the document's own around the print dialog with `ctx.aroundPrint(wrap)`; the test context's `print(run)` runs those wraps.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A refused call names what was missing. `PluginError` has `permission`: on `permission-denied`, the permission the session lacks, as the engine names it (`'doc.forms.fill'`, `'annotations:update'`), and null otherwise. `toPluginError` fills it from the engine's refusal, whether it arrives as a `PermissionDenied` or, from a worker or the server, as an `EngineError` with `details.required`; when any of several permissions would have done, it is the first, and `details` keeps the rest. `PluginErrorInfo` carries it too. Plugins check with two context helpers: `ctx.allows(permission)`, the same answer the engine enforces with, and `ctx.assertAllowed(permission, operation)`, which throws `permission-denied` ("`operation` requires `permission`") with `permission` set. A `Permission` is a document capability or `'annotations:create'`. Both read the bound document, so in a workspace plugin, which has none, they throw as reading `ctx.doc` does.

  Events carry the engine's origin as it is. `ChangeOrigin` and `originOf()` are gone: a plugin event's `origin` is the engine event's `EventOrigin`, now exported from `@embedpdf/core`, so `locality` is `kind` and `actorId` is `sub`, and `ts`, `serverId` and `tx` come along.

  `ctx.pageOf(page)` resolves a page argument as verbs take it, a `PageRef` or a zero-based index, and throws `not-found` for a page the document doesn't have. `ctx.getPage(page)` takes the same argument for reads, and returns `null` for a page the document doesn't have, so a read made while a page is deleted doesn't throw. `ctx.cancellable(signal, task)` runs an engine call the caller can cancel: when the signal fires, the call is aborted and the promise rejects `operation-cancelled` at once. The serial queue takes `{ signal }` as its second argument and skips an operation whose signal fired while it waited; `createSerialQueue(capability)` takes the plugin id for that error. The test context from `@embedpdf/core/testing` has the same four helpers, and its default document may create annotations.

  `ObjectNumberUnavailable` and `LayerFull` refusals map to `conflict`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Re-exports `PageReorderResult` and `PagePosition` in place of `PageMoveResult`; the page registry follows `pages.reordered`.

- [#933](https://github.com/embedpdf/embed-pdf-viewer/pull/933) by [@bobsingor](https://github.com/bobsingor) – Add `SettingLock`, who holds a locked setting and why: `by` (a plugin's id, or `'app'`) and `reasonKey`, the translation key of the sentence its disabled controls show. A plugin that lets others lock its settings answers `getLock(key)` with it, as the Stage does.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Plugins declare their settings once, in their definition: `definePlugin({ settings: { defaults, registered: config } })`. The kernel builds one store per plugin registration when it plans the plugin list, so the settings exist before any document opens: `kernel.settingsOf(token)` reads and changes them with no document, and an app may set them before opening one. Inside `create`, `ctx.settings()` returns `get()` for the plugin's own code and `api`, the four settings calls to spread into the capability: `getSettings()`, `updateSettings(changes)`, `resetSettings()` and `onSettingsChanged`, which carries `{ settings, changed }`, `changed` naming the top-level settings whose value changed. The settings belong to the plugin as the app registered it, not to one document: `updateSettings()` changes every open document and the ones opened later, and wakes every reader. Changes merge the same way everywhere: plain objects merge key by key, arrays and other values replace, and `undefined` leaves a setting as it is. `resetSettings()` goes back to what the app registered, not to the plugin's defaults, and `onSettingsChanged` fires once for each call that changed a setting. The test context from `@embedpdf/core/testing` takes the same `settings` declaration. The types are exported as `Settings`, `SettingsApi`, `SettingsChangedEvent`, `SettingsDeclaration`, `SettingsOf` and `DeepPartial`.

  `definePlugin` takes no type arguments: it reads the capability type from `token`, the state type from `state` and the settings type from `settings.defaults`. `create` is checked against those types, never a source of them, so a controller that returns less than the capability is a type error, and so is a controller that reads settings in a plugin whose definition declares none. A plugin without `state` is stateless (`void`); a plugin without `settings` has `NoSettings`, the default of `PluginContext`'s and `PluginDef`'s settings parameter, and `ctx.settings()` throws there. `NoSettings` is a type of its own so that one plugin list can hold plugins with and without settings.

  Workspace plugins follow the document in scope. A plugin declares `inScope(api, documentId)`, the capability as seen from inside a document's scope, and resolving its token for a document (`kernel.capability(token, documentId)`, `kernel.tryCapability`, `ctx.forDocument`, or a document-scoped plugin's `ctx.get`) returns that view: the same object on every call while the document is open. Without a document, the capability itself is returned, as before. The documents capability does the same: resolved for a document, `save()`, `saveLayer()`, `listPages()`, `getPage()`, `getPageAt()`, `getPageIndex()`, `getRevision()` and `allows()` default to that document instead of the active one.

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – A ready document whose share link asks for a passphrase or answers it got after the document opened shows them as `shareRequest`, as a document waiting to open does, and `documents.retry(id, { sharePassword })` or `retry(id, { visitor })` lets it go on as the same visitor instead of opening it again.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Plugins declare their state once with `defineState(token, { read, empty })`: `read(capability)` returns the plugin's state object from its getters, and `empty` is that object while no document is open. The types check `empty` against what `read` returns, so a missing field or a value of the wrong type is a type error, and so is an extra field written inline. The declaration names no framework, so every framework adapter builds its state hook from the same declaration. `empty` is frozen, because every reader shares it. `shallowEqual(left, right)` compares two objects or arrays field by field by identity, which is how adapters decide whether declared state changed. The type is exported as `StateDeclaration`.

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – `PluginContext.tryForDocument(token, documentId)` — `forDocument` for an OPTIONAL dependency: null when the plugin is not installed or that document is not ready, never a throw (a workspace plugin reaching a sibling's document-scoped lens without requiring it).

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `PluginDefinition<State, Capability, PluginSettings>` replaces `PluginDef<S, C, T>`, and the generics of `PluginContext<State, PluginSettings>` and `StateCell<State>` are named.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `createKernel({ fetch })` takes your own `fetch` for `{ kind: 'url' }` documents, to add headers or cookies; it gets the URL and an `init` with the document's cancel signal, and `retry()` calls it again. A `{ kind: 'url' }` source takes an `id` of its own. A download the server refuses with 401 or 403 fails as `permission-denied`, and one that isn't a PDF (a sign-in page, say) as `invalid-input`. New exports: the `HostFetch` type and `isPdf(bytes)`.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `destroy()` is the one verb that ends an object's life, never `dispose()`: prepared and staged prints, `Scope` (with `destroyed`), event hook sources, the settings store and the test kernel. `acquire(get, release)` names its second argument for what it does. `Kernel.getStatus()` replaces `status()`. A document's page-list counter is `pagesSequence` (on `DocumentMeta` and `DocumentPagesChangedEvent`), not `revision`, which in a PDF means a saved file revision. `PendingPage` is tagged `kind`. Settings events carry `changedKeys`, as metadata's do. Mirror specs take `onChanged`. A document's grant question is `openRequest`, as the engine names it, and `retry()` takes `visitorIdentity`. `changes.listPending()` and the page view's `getPending(page)` start with a verb.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The documents capability has `canOpenFiles()`: whether `open()` can open a file from the user's computer (its bytes, or a URL the viewer downloads). It is the engine's `canOpenFiles`, so it's `true` with the local engine and `false` with the cloud engine. The test context's documents answer `false`, since they open nothing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A mirror can load on demand: with `onDemand: true` in its spec it stays `idle`, folding confirmed events, until `ensureLoaded()` or `refresh()` asks for its first load, and a resync or a fold's `reload()` before then reads nothing. `Mirror.ensureLoaded()` loads unless loaded or loading: it shares a load in flight, resolves at once when loaded, and tries again after a failed load. `defineState` takes an optional `ensure(capability)`, the verb that loads on-demand state, which each framework's state hook calls for the document it reads.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Documents from share links that wait for something. A failed open says what its share link waits for in `DocumentInfo.shareRequest` (the passphrase, with whether one was tried, or the visitor's answers), and `documents.retry(id, { sharePassword })` or `retry(id, { visitor })` opens it with them; answers add to the ones given before. Once open, a change waiting for the visitor's answers shows as `DocumentInfo.identityRequest` until `documents.identify(id, answers)` sends it or `documents.declineIdentity(id)` lets it fail.

### Patch Changes

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Re-export `annotationKey` and `refFromStableId` from the kernel package.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add what every framework adapter's plugin API shares. `standInFor(kernel, token)` is what a document plugin's API reaches while there is no ready document: reading a member never throws, a call refuses with `not-ready`, and the settings calls work. `isReadMember(name)` says whether a member is a read (`get*`, `list*`, `is*`, `has*`, `can*`), which every adapter tracks in templates and derived values.

  `createCapabilityToken` takes `promises`, the members that return a promise (`setValue`, `comments.reply`); the type asks for every one of them. Without a document, the stand-in returns a rejected promise with `not-ready` from those members, so `.catch()` sees the refusal, and throws from the others; `returnsPromise(token, path)` answers from the token.

  Add `viewerSettingsOf({ identity, scope, accent, page })`, the viewer's settings as a framework's viewer takes them (a setting left out is its default), `VIEWER_WHOLE_SETTINGS`, and `mergeSettings(settings, changes, whole)`, the merge every settings store applies.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – While a document's plugins are built, the store holds its notifications, and listeners hear of the whole bring-up once every plugin is there. A plugin's `create()` that wrote state used to wake listeners at once, and one reading a plugin not built yet had it built out of order, before the plugins it looks for as it's created: the form plugin then found no annotation plugin, and design mode never lent its widgets.

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – A `LayerDeleted` refusal from the engine reaches plugins as `not-found`.

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – The page list follows `pages.restored`: pages an undo brings back show again.

- [#909](https://github.com/embedpdf/embed-pdf-viewer/pull/909) by [@bobsingor](https://github.com/bobsingor) – `documents.retry(id, { identity })` takes the visitor's answers to what a share link asks (was `{ visitor }`). They join who the page said the user is, the document's `identity` or else the viewer's, and the document opens again with that identity.

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – The `StaleBase` engine error is gone, and with it its `conflict` mapping: a signature moves only its own layer, so every layer can sign.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A document plugin asked for while it is being created (a listener reading it during a store notification its own `create` caused) is no longer built a second time: the read finds no capability yet. A second instance took the first one's state and mirror cells, so a mirror such as the annotation records never loaded.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `documents.retry(id)` opens a failed document again in its own tab: the tab keeps its id and its place, it shows `loading` at once, and the active document stays the active one. The tab no longer closes and comes back at the end, so `onClosed` and `onActiveChanged` don't fire for a retry.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – An engine error saying the engine got an answer it doesn't understand (`WireFormat`, as from a server of another version) is `operation-failed`, not `invalid-input`: a document that fails to open that way no longer says its file isn't a PDF or is damaged.

## 3.0.0-next.23

### Minor Changes

- [#999](https://github.com/embedpdf/embed-pdf-viewer/pull/999) by [@bobsingor](https://github.com/bobsingor) – A settings declaration's `whole` names a setting inside a group by its path (`'snapshot.box'`), and a whole setting's change takes its defaults for what it leaves out, never the value before. `mergeSettings(settings, changes, declaration?)` takes the declaration (`defaults` and `whole`) instead of the `whole` list. `MirrorSpec.load()` answers `cursor?: number`, no `null`.

- [#1003](https://github.com/embedpdf/embed-pdf-viewer/pull/1003) by [@bobsingor](https://github.com/bobsingor) – `PluginDefinition<State, Capability, PluginSettings>` replaces `PluginDef<S, C, T>`, and the generics of `PluginContext<State, PluginSettings>` and `StateCell<State>` are named.

- [#1000](https://github.com/embedpdf/embed-pdf-viewer/pull/1000) by [@bobsingor](https://github.com/bobsingor) – `destroy()` is the one verb that ends an object's life, never `dispose()`: prepared and staged prints, `Scope` (with `destroyed`), event hook sources, the settings store and the test kernel. `acquire(get, release)` names its second argument for what it does. `Kernel.getStatus()` replaces `status()`. A document's page-list counter is `pagesSequence` (on `DocumentMeta` and `DocumentPagesChangedEvent`), not `revision`, which in a PDF means a saved file revision. `PendingPage` is tagged `kind`. Settings events carry `changedKeys`, as metadata's do. Mirror specs take `onChanged`. A document's grant question is `openRequest`, as the engine names it, and `retry()` takes `visitorIdentity`. `changes.listPending()` and the page view's `getPending(page)` start with a verb.

## 3.0.0-next.22

## 3.0.0-next.21

## 3.0.0-next.20

### Minor Changes

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Add `ctx.measurer`, the host's text measuring: how wide text is in a font program, as the browser that draws it shapes it, for a plugin that lays text out as the engine does. `createKernel({ measurer })` takes a `HostTextMeasurer` (`ready(program)`, which starts loading a program that isn't; `refused(program)`, for one the host can't use; `width(program, text, rtl)` in thousandths of an em; and `onChange(listener)`, called when a program is ready or refused); a browser passes `browserTextMeasurer()` from `@embedpdf/web`. Without one, `ctx.measurer` is `null`. An instance's `onChange` listeners go when it closes. `createTestContext({ measurer })` takes one too.

- [#941](https://github.com/embedpdf/embed-pdf-viewer/pull/941) by [@bobsingor](https://github.com/bobsingor) – Re-exports the document fonts types from the engine: `FontList`, `Font`, `FontName`, `FontProgram`, `FontProgramInfo`, `FontResolution`, `FontResolveRequest`, `FontRestriction` and `FontSource`.

- [#942](https://github.com/embedpdf/embed-pdf-viewer/pull/942) by [@bobsingor](https://github.com/bobsingor) – `createTestContext()` pages take a `tabOrder`, the order their annotations take keyboard focus in, for testing plugins that follow it.

- [#940](https://github.com/embedpdf/embed-pdf-viewer/pull/940) by [@bobsingor](https://github.com/bobsingor) – The page list shows this session's page edits before the engine answers: `DocumentMeta.pages` (and `ctx.getPage`, `ctx.pageOf`, `documents.listPages`) are the engine's pages with the pending changes' page ops replayed on top: a rotate, a move, a delete, a blank insert or a copy that names its pages, and `pages.restore`, a new predicted op for an undo that brings deleted pages back. An index a verb takes names a page of this list. `revision` and `onPagesChanged` move when the list does; an answer the prediction got right leaves the same list and the same page objects. `DocumentMeta.pendingPages` names the pages the engine doesn't have yet, with where each one's look comes from (`PendingPage`: `blank`, `own`, or `copy` of another page), and a page mirror reads such a page once the engine has it. `reorderBackOf`, `restoredPagesOf` and `rotateBackOf` are re-exported for a change's `undo`.

  `DocumentMeta.pageLabels` holds the page label sections, moved with the pending page edits as the engine moves them, so each page's `label` is the one the engine will give it. `pages.relabel`, a new predicted op, puts sections back in an undo.

- [#936](https://github.com/embedpdf/embed-pdf-viewer/pull/936) by [@bobsingor](https://github.com/bobsingor) – A plugin's own permissions work like the core's: declare them with `declare module '@embedpdf/core' { interface PluginPermissions { 'my-plugin.view': true } }`, and `ctx.allows()` and a command's `requires` take them, typed. `Permission` now includes them, and `PluginPermissions` is re-exported from `@embedpdf/engine-core` so the declaration merges.

- [#933](https://github.com/embedpdf/embed-pdf-viewer/pull/933) by [@bobsingor](https://github.com/bobsingor) – Add `SettingLock`, who holds a locked setting and why: `by` (a plugin's id, or `'app'`) and `reasonKey`, the translation key of the sentence its disabled controls show. A plugin that lets others lock its settings answers `getLock(key)` with it, as the Stage does.

## 3.0.0-next.19

### Minor Changes

- [#918](https://github.com/embedpdf/embed-pdf-viewer/pull/918) by [@bobsingor](https://github.com/bobsingor) – A document opened with a grant reports what it waits for as `grantRequest`, and
  `retry()` takes the grant's `passphrase`.

- [#923](https://github.com/embedpdf/embed-pdf-viewer/pull/923) by [@bobsingor](https://github.com/bobsingor) – `createKernel({ fetch })` takes your own `fetch` for `{ kind: 'url' }` documents, to add headers or cookies; it gets the URL and an `init` with the document's cancel signal, and `retry()` calls it again. A `{ kind: 'url' }` source takes an `id` of its own. A download the server refuses with 401 or 403 fails as `permission-denied`, and one that isn't a PDF (a sign-in page, say) as `invalid-input`. New exports: the `HostFetch` type and `isPdf(bytes)`.

## 3.0.0-next.18

### Minor Changes

- [#907](https://github.com/embedpdf/embed-pdf-viewer/pull/907) by [@bobsingor](https://github.com/bobsingor) – A ready document whose share link asks for a passphrase or answers it got after the document opened shows them as `shareRequest`, as a document waiting to open does, and `documents.retry(id, { sharePassword })` or `retry(id, { visitor })` lets it go on as the same visitor instead of opening it again.

### Patch Changes

- [#909](https://github.com/embedpdf/embed-pdf-viewer/pull/909) by [@bobsingor](https://github.com/bobsingor) – `documents.retry(id, { identity })` takes the visitor's answers to what a share link asks (was `{ visitor }`). They join who the page said the user is, the document's `identity` or else the viewer's, and the document opens again with that identity.

- [#910](https://github.com/embedpdf/embed-pdf-viewer/pull/910) by [@bobsingor](https://github.com/bobsingor) – The `StaleBase` engine error is gone, and with it its `conflict` mapping: a signature moves only its own layer, so every layer can sign.

## 3.0.0-next.17

### Minor Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – Documents from share links that wait for something. A failed open says what its share link waits for in `DocumentInfo.shareRequest` (the passphrase, with whether one was tried, or the visitor's answers), and `documents.retry(id, { sharePassword })` or `retry(id, { visitor })` opens it with them; answers add to the ones given before. Once open, a change waiting for the visitor's answers shows as `DocumentInfo.identityRequest` until `documents.identify(id, answers)` sends it or `documents.declineIdentity(id)` lets it fail.

### Patch Changes

- [#902](https://github.com/embedpdf/embed-pdf-viewer/pull/902) by [@bobsingor](https://github.com/bobsingor) – A `LayerDeleted` refusal from the engine reaches plugins as `not-found`.

## 3.0.0-next.16

### Minor Changes

- [#891](https://github.com/embedpdf/embed-pdf-viewer/pull/891) by [@bobsingor](https://github.com/bobsingor) – `@embedpdf/core/testing` gains `gate(engine)`, an engine whose documents hold every change until a test releases or refuses it, so a plugin's tests can see what the reads show while a change is on its way. A predicted `attachments.restore` op lets a view draw an undone attachment removal before the engine answers.

- [#885](https://github.com/embedpdf/embed-pdf-viewer/pull/885) by [@bobsingor](https://github.com/bobsingor) – `PredictedOp` gains `outline.restore`: the items as they were, at their place, which is how an undo of an outline change is drawn before the engine answers.

- [#883](https://github.com/embedpdf/embed-pdf-viewer/pull/883) by [@bobsingor](https://github.com/bobsingor) – The documents capability prints. `print(id?, { pages, includeAnnotations, onProgress })` makes the pages as they print (layers, annotations and form fields by their print settings) and hands them to the host's print dialog. `preparePrint(id?, options)` does that ahead and resolves `{ quality, pageCount, needsTap, print(), dispose() }`, so a dialog prepares when the user presses Print and then prints; its `print()` prepares again when the document changed since. `needsTap` is the printer's: `true` where printing works only from a tap (Safari), so a dialog asks for another tap once the print is ready. `getPrintQuality(id?)` says how it prints: `{ kind: 'pdf' }` — a copy of the pages as they print (`pages.extract` with `flatten: { usage: 'print' }`), sharp text and lines — with `doc.print.high`, a right to keep the copy (`doc.download` or `doc.download.flattened`) and a printer that prints PDFs; else pictures, `{ kind: 'images', dpi: 300 }` with `doc.print.high` or 150 DPI with `doc.print` only; `null` when it can't. When the printer turns the PDF down, preparing or printing, the same pages print as 300 DPI pictures. Form fields print whenever the user may read the form, with or without the annotations. Printing waits for changes still on their way, as a download does. The host hands the kernel its printer, `createKernel({ printer })` (`HostPrinter`, with `stagePdf` when it prints PDFs and `needsTap` when it prints only from a tap), and `canPrint()` is `doc.print` and a printer. A plugin runs the document's own around the print dialog with `ctx.aroundPrint(wrap)`; the test context's `print(run)` runs those wraps.

### Patch Changes

- [#890](https://github.com/embedpdf/embed-pdf-viewer/pull/890) by [@bobsingor](https://github.com/bobsingor) – The page list follows `pages.restored`: pages an undo brings back show again.

## 3.0.0-next.15

### Minor Changes

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Remove the `refFromStableId` re-export and the `InvalidReference` and `WeakAnnotationSessionConflict` error mappings: an annotation's ref is its name for life.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – One change per user action, shown at once:
  - **`ctx.changes`**, the document's change queue, shared by its plugins. `stage({ label, ops, undo? })` stages one change (the engine's ops) and sends it with `doc.apply` after everything staged before it; it returns the pending change, with its `opId` and the engine's answer (`result`). `hold(label)` gives a change that can be amended until it is sent (`open` says whether it still can, and `change` is the change it is once it has ops), `group(label, run)` makes everything staged inside `run` one change, `takeObjectNumber()` and `reserveObjectNumbers()` name new objects before the engine answers, and `pending()`, `hasPending()`, `whenSettled()`, `onStaged` and `onSettled` follow the queue. A refused create takes the changes that refer to what it would have created with it (`conflict`, `details.reason: 'dependency-refused'`). A download sends every open hold and waits for every answer first.
  - **Mirrors predict:** a mirror's or page mirror's spec takes `predict(value, op)`, and `view()` / `view(page)` show the confirmed value with this session's pending changes on top. A change leaves a view once that mirror holds its answer: when it folded the change's last event, even before the answer arrives, or after a read it asked for.
  - **One store update per change:** the events of one change land at once, whoever made it.
  - **What history reads:** a pending change says which change it undoes (`undoOf`, `null` for a change of ops) and its `merge` key: `hold(label, { merge })` makes consecutive holds with the same key one step of the history (the pauses of one typing session). `sendHolds()` sends every open hold now, as an undo does first.
  - The test context (`@embedpdf/core/testing`) has the same queue, sending through the test document's `apply`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A plugin has one context and one way to hold each kind of state.
  - `PluginDef` is `{ id, token?, scope?, requires?, optional?, state?, create }`; `create(ctx)` returns `{ api, connect? }`. The `initialState`, `reduce`, `capability`, `init` and `effects` fields are removed, and so are `Action`, `dispatch`, `getState`, `onAction`, `EffectContext` and the `CORE_*` action constants. `definePlugin<State, Capability>` takes two type parameters.
  - `ControllerContext` is merged into `PluginContext`: `ctx.state` (`get`, `update(transition, ...args)`, `onChange`) replaces `getState`/`dispatch`, `ctx.notify()` wakes readers of a resource, `ctx.watch(select, handler)` reacts to state the plugin does not own, and `ctx.core()`/the raw `ctx.subscribe` are gone (read the registry through `DocumentsToken`).
  - New `ctx.mirror(spec)` and `ctx.pageMirror(spec)` keep a local copy of engine data current from confirmed document events of every origin, with loads, replay past a cursor, resyncs on `stream.desynced` and `document.versioned`, statuses and `settled()`; `reload()` / `reload({ pages })` let a fold ask for a re-read. A failed load or page re-read reports `error` (the value is stale) until a full load succeeds.
  - New `memo` and `memoByKey` for identity-stable reads, and `createHostToken` for a plugin's host lens.
  - `resolvesAnyCapability: true` lets a plugin that runs host-supplied code (the commands plugin) resolve undeclared tokens without the development-mode dependency error.
  - `ChangeOrigin` is `{ locality, sessionId, actorId }`; `trigger` is removed.
  - `@embedpdf/core/testing`: `createTestContext` takes `state` (not `initialState`/`reduce`), accepts a real engine document as `doc`, provides a `DocumentsToken` registry for its one document, and `connect(instance)` starts mirrors like the kernel does.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `documents` follows the contract dictionary: `getActiveId`/`getActive` (was `activeId`/`active`), `list()` returns a readonly array, new `getCount`, `getOrder`/`setOrder`, `retry(id)` for a failed open, `rename`, and `save`/`saveLayer` (was `download`/`downloadLayer`) taking `OperationOptions`. Lifecycle is observable through kernel event hooks: `onOpened`, `onOpenFailed`, `onLocked`, `onClosed`, `onActiveChanged`, `onPagesChanged`. `DocInfo.error` is a `PluginErrorInfo`. `isDev()` no longer needs Node's ambient types. New `BatchResult<T, R>` — the outcome shape of every best-effort batch (`applied`, `skipped`, `failed`).

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `composeApi(id, slices)` builds a capability from area slices and refuses a member two slices define; `ctx.geometry.tryForPage(ref)` answers null for a page not in the document (beside the throwing `forPage`); the new `@embedpdf/core/testing` entry ships `createTestContext`, a kernel-shaped `ControllerContext` for plugin unit tests.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – The documents capability speaks the same language as the rest of the API. `open()` and `retry()` resolve `{ document }`, a `DocumentInfo` (`id`, `name`, `status`, `pageCount`, `hasUnsavedChanges`, and `passwordProvided` or `error` when it's locked or failed), and the same object is what `get(id)`, `getActive()` and `list()` return until one of its fields changes. `DocInfo` is now `DocumentInfo` and `DocStatus` is `DocumentStatus`; `LockedDocumentInfo` and `FailedDocumentInfo` name a locked and a failed document, and `onActiveChanged` carries a `DocumentActiveChangedEvent` (was `ActiveDocumentChangedEvent`). `docInfoEquals` and `docInfoListEquals` are gone: `list()` is the same array until one of its documents changes, so compare by reference.

  `save()` and `saveLayer()` are `download(id?, { mode, signal })` and `downloadLayer(id?, { signal })`. A download refuses with `permission-denied` (and `error.permission` set to `doc.download`) before anything runs; `canDownload(id?)` and `canPrint(id?)` replace `allows()`. A download first settles what plugins hold back, then reads the file inside every `ctx.aroundDownload()` wrap a plugin registered: the actions plugin runs the document's own save actions there. `downloadLayer()` refuses `unsupported` on an engine that keeps layers itself.

  New: `hasUnsavedChanges` and the `onUnsavedChangesChanged` event (`{ documentId, hasUnsavedChanges }`). A change to a local document sets it; a download that read every change clears it. It stays false on an engine that stores each change as it's made.

  New: a `{ kind: 'url', url }` source, which the viewer downloads under the document's loading tab and stops when the tab closes. `open()` takes a `signal`, which closes a document still opening; `unlock(id, { password, signal })` and `retry(id, { signal })` take one too. Every verb rejects with `PluginError`.

  `getPage(page, id?)` takes a `PageRef` or an index, and `getPageAt()` is gone. `get(id?)` reads the document in scope without an id.

  The kernel has settings of its own, the viewer's: `identity` and `scope`, which every document opens with unless it has its own (which replace them), and `accent` and `page { background, shadow }`, which painted parts fall back to. `createKernel({ settings })` registers them, and the kernel has `getSettings()`, `updateSettings()`, `resetSettings()` and `onSettingsChanged`; an identity is replaced whole. `VIEWER_DEFAULTS`, `ViewerSettings` and `ViewerPageSettings` are exported, and so is `Identity`.

  `documentState` and `documentsState` declare the documents' state (the document in scope; every document and the active one) for the framework adapters. A settings declaration may name `whole` settings, which a change replaces instead of merging into. The test context has `aroundDownload()` and `download(read)`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – `documents.save()` and `documents.saveLayer()` wait for what plugins hold back before they read the file, so the bytes have everything the user sees: text typed a moment ago, a drawing waiting for its next stroke, the text being typed in a form field, and writes still on their way. A plugin registers what it holds back with the new `ctx.onSettle(flush)`, and the kernel runs every flush and waits for it before it reads the file. The caller's `signal`, or closing the document, cancels the wait with `operation-cancelled`. A flush that fails is reported, and the file is then written from what the engine has.

  `ctx.serialQueue()` returns a queue with `idle()`, which resolves once everything queued so far has finished; a plugin whose queue carries document writes registers `ctx.onSettle(() => queue.idle())`. The test context from `@embedpdf/core/testing` has `settle()`, which runs the flushes as a download does.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Plugins ask about form fields one at a time: `ctx.allowsField('fill' | 'sign', field)` and `ctx.assertAllowedField(action, field, operation)`, which refuses with `permission-denied` naming what it would take (`fields:fill:group=buyer`). `resolvePageLayers` and the `PageLayerRights`, `PageRenderLayers` and `AnnotationAppearanceImage` types come from `@embedpdf/core`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) –
  - `PredictedOp`: `forms.restore` carries the field's widget rows, and `forms.restoreWidget` (a widget's row and its field) is new, so the undo of a form change shows the field and its widgets as they were, before the engine answers.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Kernel guarantees for the v3 authoring pattern. `planPlugins` rejects duplicate plugin ids, duplicate capability providers, and workspace plugins that require document-scoped tokens, naming both sides. Contexts resolve only declared tokens in development. State slices are held by per-instance leases: closing a document revokes its lease synchronously, so a retained context can neither read nor write a reopened document (`DocumentMeta.instanceId`). `documents` gains `listPages`, `getPage`, `getPageAt`, `getPageIndex` and `getRevision`. New: `PluginError` with stable codes and `toPluginError`, `EventHook` subscriptions with `{ signal }`, and the `create()` controller hook on `definePlugin` whose `ControllerContext` provides a guarded `doc` handle, `events.source`, `geometry.forPage`, `listen`, `waitFor`, `serialQueue`, `latest`, `acquire`, `assertPageRef` and `getPage`.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Re-export `PageRef`, `toPageRef`, `pageRefsEqual`, `encodePageKey` and `decodePageKey` from the kernel entry, and describe `DocumentMeta.pages[].ref` as the durable page identity.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Re-exports the `AnnotationRef` type.

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – `ResourceStatus`, `ChangeOrigin` and `originOf` join the kernel vocabulary; `PluginErrorInfo` / `toPluginErrorInfo` give events and state a serializable error summary; a lane cancellation carries `{ runId, reason }` in its details.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – A refused call names what was missing. `PluginError` has `permission`: on `permission-denied`, the permission the session lacks, as the engine names it (`'doc.forms.fill'`, `'annotations:update'`), and null otherwise. `toPluginError` fills it from the engine's refusal, whether it arrives as a `PermissionDenied` or, from a worker or the server, as an `EngineError` with `details.required`; when any of several permissions would have done, it is the first, and `details` keeps the rest. `PluginErrorInfo` carries it too. Plugins check with two context helpers: `ctx.allows(permission)`, the same answer the engine enforces with, and `ctx.assertAllowed(permission, operation)`, which throws `permission-denied` ("`operation` requires `permission`") with `permission` set. A `Permission` is a document capability or `'annotations:create'`. Both read the bound document, so in a workspace plugin, which has none, they throw as reading `ctx.doc` does.

  Events carry the engine's origin as it is. `ChangeOrigin` and `originOf()` are gone: a plugin event's `origin` is the engine event's `EventOrigin`, now exported from `@embedpdf/core`, so `locality` is `kind` and `actorId` is `sub`, and `ts`, `serverId` and `tx` come along.

  `ctx.pageOf(page)` resolves a page argument as verbs take it, a `PageRef` or a zero-based index, and throws `not-found` for a page the document doesn't have. `ctx.getPage(page)` takes the same argument for reads, and returns `null` for a page the document doesn't have, so a read made while a page is deleted doesn't throw. `ctx.cancellable(signal, task)` runs an engine call the caller can cancel: when the signal fires, the call is aborted and the promise rejects `operation-cancelled` at once. The serial queue takes `{ signal }` as its second argument and skips an operation whose signal fired while it waited; `createSerialQueue(capability)` takes the plugin id for that error. The test context from `@embedpdf/core/testing` has the same four helpers, and its default document may create annotations.

  `ObjectNumberUnavailable` and `LayerFull` refusals map to `conflict`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Re-exports `PageReorderResult` and `PagePosition` in place of `PageMoveResult`; the page registry follows `pages.reordered`.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Plugins declare their settings once, in their definition: `definePlugin({ settings: { defaults, registered: config } })`. The kernel builds one store per plugin registration when it plans the plugin list, so the settings exist before any document opens: `kernel.settingsOf(token)` reads and changes them with no document, and an app may set them before opening one. Inside `create`, `ctx.settings()` returns `get()` for the plugin's own code and `api`, the four settings calls to spread into the capability: `getSettings()`, `updateSettings(changes)`, `resetSettings()` and `onSettingsChanged`, which carries `{ settings, changed }`, `changed` naming the top-level settings whose value changed. The settings belong to the plugin as the app registered it, not to one document: `updateSettings()` changes every open document and the ones opened later, and wakes every reader. Changes merge the same way everywhere: plain objects merge key by key, arrays and other values replace, and `undefined` leaves a setting as it is. `resetSettings()` goes back to what the app registered, not to the plugin's defaults, and `onSettingsChanged` fires once for each call that changed a setting. The test context from `@embedpdf/core/testing` takes the same `settings` declaration. The types are exported as `Settings`, `SettingsApi`, `SettingsChangedEvent`, `SettingsDeclaration`, `SettingsOf` and `DeepPartial`.

  `definePlugin` takes no type arguments: it reads the capability type from `token`, the state type from `state` and the settings type from `settings.defaults`. `create` is checked against those types, never a source of them, so a controller that returns less than the capability is a type error, and so is a controller that reads settings in a plugin whose definition declares none. A plugin without `state` is stateless (`void`); a plugin without `settings` has `NoSettings`, the default of `PluginContext`'s and `PluginDef`'s settings parameter, and `ctx.settings()` throws there. `NoSettings` is a type of its own so that one plugin list can hold plugins with and without settings.

  Workspace plugins follow the document in scope. A plugin declares `inScope(api, documentId)`, the capability as seen from inside a document's scope, and resolving its token for a document (`kernel.capability(token, documentId)`, `kernel.tryCapability`, `ctx.forDocument`, or a document-scoped plugin's `ctx.get`) returns that view: the same object on every call while the document is open. Without a document, the capability itself is returned, as before. The documents capability does the same: resolved for a document, `save()`, `saveLayer()`, `listPages()`, `getPage()`, `getPageAt()`, `getPageIndex()`, `getRevision()` and `allows()` default to that document instead of the active one.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Plugins declare their state once with `defineState(token, { read, empty })`: `read(capability)` returns the plugin's state object from its getters, and `empty` is that object while no document is open. The types check `empty` against what `read` returns, so a missing field or a value of the wrong type is a type error, and so is an extra field written inline. The declaration names no framework, so every framework adapter builds its state hook from the same declaration. `empty` is frozen, because every reader shares it. `shallowEqual(left, right)` compares two objects or arrays field by field by identity, which is how adapters decide whether declared state changed. The type is exported as `StateDeclaration`.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – The documents capability has `canOpenFiles()`: whether `open()` can open a file from the user's computer (its bytes, or a URL the viewer downloads). It is the engine's `canOpenFiles`, so it's `true` with the local engine and `false` with the cloud engine. The test context's documents answer `false`, since they open nothing.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A mirror can load on demand: with `onDemand: true` in its spec it stays `idle`, folding confirmed events, until `ensureLoaded()` or `refresh()` asks for its first load, and a resync or a fold's `reload()` before then reads nothing. `Mirror.ensureLoaded()` loads unless loaded or loading: it shares a load in flight, resolves at once when loaded, and tries again after a failed load. `defineState` takes an optional `ensure(capability)`, the verb that loads on-demand state, which each framework's state hook calls for the document it reads.

### Patch Changes

- [#830](https://github.com/embedpdf/embed-pdf-viewer/pull/830) by [@bobsingor](https://github.com/bobsingor) – Re-export `annotationKey` and `refFromStableId` from the kernel package.

- [#841](https://github.com/embedpdf/embed-pdf-viewer/pull/841) by [@bobsingor](https://github.com/bobsingor) – Add what every framework adapter's plugin API shares. `standInFor(kernel, token)` is what a document plugin's API reaches while there is no ready document: reading a member never throws, a call refuses with `not-ready`, and the settings calls work. `isReadMember(name)` says whether a member is a read (`get*`, `list*`, `is*`, `has*`, `can*`), which every adapter tracks in templates and derived values.

  `createCapabilityToken` takes `promises`, the members that return a promise (`setValue`, `comments.reply`); the type asks for every one of them. Without a document, the stand-in returns a rejected promise with `not-ready` from those members, so `.catch()` sees the refusal, and throws from the others; `returnsPromise(token, path)` answers from the token.

  Add `viewerSettingsOf({ identity, scope, accent, page })`, the viewer's settings as a framework's viewer takes them (a setting left out is its default), `VIEWER_WHOLE_SETTINGS`, and `mergeSettings(settings, changes, whole)`, the merge every settings store applies.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – While a document's plugins are built, the store holds its notifications, and listeners hear of the whole bring-up once every plugin is there. A plugin's `create()` that wrote state used to wake listeners at once, and one reading a plugin not built yet had it built out of order, before the plugins it looks for as it's created: the form plugin then found no annotation plugin, and design mode never lent its widgets.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – A document plugin asked for while it is being created (a listener reading it during a store notification its own `create` caused) is no longer built a second time: the read finds no capability yet. A second instance took the first one's state and mirror cells, so a mirror such as the annotation records never loaded.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – `documents.retry(id)` opens a failed document again in its own tab: the tab keeps its id and its place, it shows `loading` at once, and the active document stays the active one. The tab no longer closes and comes back at the end, so `onClosed` and `onActiveChanged` don't fire for a retry.

- [#869](https://github.com/embedpdf/embed-pdf-viewer/pull/869) by [@bobsingor](https://github.com/bobsingor) – An engine error saying the engine got an answer it doesn't understand (`WireFormat`, as from a server of another version) is `operation-failed`, not `invalid-input`: a document that fails to open that way no longer says its file isn't a PDF or is damaged.

## 3.0.0-next.14

## 3.0.0-next.13

## 3.0.0-next.12

### Minor Changes

- [#803](https://github.com/embedpdf/embed-pdf-viewer/pull/803) by [@bobsingor](https://github.com/bobsingor) – `PluginContext.tryForDocument(token, documentId)` — `forDocument` for an OPTIONAL dependency: null when the plugin is not installed or that document is not ready, never a throw (a workspace plugin reaching a sibling's document-scoped lens without requiring it).

## 3.0.0-next.11

### Minor Changes

- [#793](https://github.com/embedpdf/embed-pdf-viewer/pull/793) by [@bobsingor](https://github.com/bobsingor) – Adds `createEventHook` (the one capability-event primitive: subscribe-only `EventHook<T>` face, snapshot fan-out, listener error isolation, inert after dispose) and `createSerialQueue` (promise-tail serialization) to the core toolkit.

## 3.0.0-next.10

### Minor Changes

- [#788](https://github.com/embedpdf/embed-pdf-viewer/pull/788) by [@bobsingor](https://github.com/bobsingor) – Export `PermissionDenied` and add `DocumentsCapability.allows()` so hosts can
  gate document-level print and download controls using the active document's
  security policy.

## 3.0.0-next.9

### Minor Changes

- [#772](https://github.com/embedpdf/embed-pdf-viewer/pull/772) by [@bobsingor](https://github.com/bobsingor) – Export `PageInsertResult`, `PageInsertBlankSpec`, and `PdfSize` from the main
  package so applications and plugins can type page-creation operations.

## 3.0.0-next.8

## 3.0.0-next.7

### Minor Changes

- [#775](https://github.com/embedpdf/embed-pdf-viewer/pull/775) by [@bobsingor](https://github.com/bobsingor) – Add optional hints to capability tokens so missing-dependency errors can tell integrators which plugin to register.

## 3.0.0-next.6

## 3.0.0-next.5

## 3.0.0-next.4

## 3.0.0-next.3

## 3.0.0-next.2

## 3.0.0-next.1

## 3.0.0-next.0

### Major Changes

- [#711](https://github.com/embedpdf/embed-pdf-viewer/pull/711) by [@bobsingor](https://github.com/bobsingor) – Introduces the rebuilt framework-independent EmbedPDF kernel. It owns serializable state, typed plugin capabilities, effects, scopes, and plugin lifecycle without depending on the DOM or a rendering engine.
