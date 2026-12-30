# State and sync

Where a plugin keeps each piece of state, how that state changes, and how a
plugin's copy of engine data stays equal to what the engine confirmed. The
kinds of state are introduced in [`architecture.md`](./architecture.md); every
API below is a member of the `PluginContext` a plugin's `create(ctx)` receives
(`packages/core/main/src/types.ts`).

| Kind            | API                                                                         |
| --------------- | --------------------------------------------------------------------------- |
| Session         | `ctx.state` (`get`, `update`, `onChange`)                                   |
| Mirror          | `ctx.mirror(spec)`, `ctx.pageMirror(spec)`                                  |
| Pending changes | `ctx.changes` (`stage`, `hold`, `group`), a mirror's `predict` and `view()` |
| Resource        | closures, `ctx.notify()`, `ctx.cleanup`, `ctx.acquire`                      |
| Any of them     | `ctx.storeChangeCount()`, for a read that can't name its inputs             |

## Session state: `ctx.state`

```ts
interface StateCell<S> {
  get(): S;
  update<Args extends unknown[]>(
    transition: (state: S, ...args: Args) => S,
    ...args: Args
  ): void;
  readonly onChange: EventHook<StateChange<S>>; // { previous, next }
}
```

- The manifest's `state: () => S` builds the initial value, fresh for every
  instance. A plugin without session state omits it and its context is
  `PluginContext<void>`.
- The value is replaced, never mutated. It is plain data (see the rules in
  [`architecture.md`](./architecture.md#four-kinds-of-state)).
- It changes only through `update(transition, ...args)`. A transition is a
  named, exported, pure function in `model.ts`: `(state, ...args) => state`.
  Its name says what happens; there are no action objects or reducers.
- A transition that returns the same object is a no-op: no store
  notification and no `onChange`. Write transitions so they return `state`
  itself when nothing changes.
- `onChange` fires synchronously, before `update` returns, with the previous
  and next value. It is where a plugin derives its state-change events (see
  [`events.md`](./events.md)).
- After the instance closed, `update` drops the write and reports
  `instance-closed` once.

From `packages/plugin/shell`:

```ts
// model.ts
export function openMenu(state: ShellModel, id: string): ShellModel {
  if (state.openMenus.includes(id)) return state;
  return { ...state, openMenus: [...state.openMenus, id] };
}

export function closeMenu(state: ShellModel, id: string): ShellModel {
  if (!state.openMenus.includes(id)) return state;
  return { ...state, openMenus: state.openMenus.filter((menu) => menu !== id) };
}

// controller.ts
openMenu: (id) => ctx.state.update(openMenu, id),
closeMenu: (id) => ctx.state.update(closeMenu, id),
```

## `ctx.notify()`

Wakes every subscriber of the store's change stream without changing state.
Call it when a resource changed and reads through the capability now answer
differently: a registry gained an entry, a raster arrived, a policy changed.
It is a no-op once the instance closed.

```ts
// packages/plugin/commands/src/controller.ts: definitions hold functions,
// so the registry is a closure map; every change wakes the readers.
ctx.notify();
```

## `ctx.storeChangeCount()`

How many times the store changed: a state or mirror write anywhere, a
`ctx.notify()`. It moves when the change happens, also while the change stream
is held. It is the input of a read whose answer comes from functions it can't
name the inputs of, so the read asks them once per store change, however many
readers ask. Every other read names its inputs instead.

```ts
// packages/plugin/commands/src/controller.ts: a command's `enabled` and
// `visible` are the app's functions, asked again only after the store changed.
const answersById = memoByKey(
  (_id: string) => [ctx.storeChangeCount()],
  (id): Answers => {
    const entry = entryOf(id);
    return entry
      ? answersOf(entry, contextByDocument(documentKey))
      : NOT_REGISTERED;
  },
);
```

## `ctx.watch(select, handler, isEqual?)`

Runs `handler(value, previous)` whenever `select()` answers differently after a
store change (`Object.is` unless `isEqual` is given). It never runs for the
initial value. Use it to react to state this plugin does not own: the page
registry, a sibling's getter. A plugin observes its own state with
`ctx.state.onChange` instead. The subscription ends when the instance closes;
the returned `Unsubscribe` ends it earlier.

```ts
// packages/plugin/stage/src/connect.ts
ctx.watch(
  () => ctx.document()?.revision ?? 0,
  () => stage.refit(),
);
```

## `ctx.waitFor(predicate, options?)`

Resolves once `predicate()` holds, checked immediately and after every store
change. Rejects with `operation-cancelled` when `options.signal` aborts, with
`instance-closed` when the instance closes, and with the predicate's own error
if it throws. A verb never uses it to see its own engine write (see
[the rules](#rules)); a write a mirror reads again for waits for that read
([A write a mirror reads for](#a-write-a-mirror-reads-for)).

## Mirrors: `ctx.mirror(spec)`

A mirror is a local copy of document-wide data the engine owns. It changes in
two ways only: a load (the whole value, or some pages of it) and a fold (one
confirmed event applied by a pure function). Mirrors exist in
document-scoped plugins only.

| Spec member                      | Meaning                                                                                                                                                                               |
| -------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                           | Unique within the plugin; names the store cell and appears in errors.                                                                                                                 |
| `initial()`                      | The value before the first load lands.                                                                                                                                                |
| `readable?()`                    | Asked before every load. `false`: status `forbidden`, no engine read.                                                                                                                 |
| `load(doc, signal)`              | Read the whole value: `{ value, cursor? }`. `cursor` is the newest server event the snapshot already contains (cloud engines); omit it otherwise.                                     |
| `fold(value, event)`             | Apply one confirmed event. Pure, the same for every origin. Returns `value` itself when the event does not apply, or `reload(...)` when the event does not carry enough to apply.     |
| `predict?(value, op)`            | Apply one op of this session's pending changes, as the engine will. Pure and absolute (see [Pending changes](#pending-changes)). Returns `value` itself for an op it doesn't concern. |
| `predictAll?(value, ops)`        | Apply all visible ops in staging order in one pass. Takes precedence over `predict` and gives the same result as applying each op in turn.                                            |
| `loadPages?(doc, pages, signal)` | Read some pages and return `(value) => value` merging them in. Needed when `fold` returns `reload({ pages })`.                                                                        |
| `changed?(change)`               | Runs after every load (even one that changed nothing) and after every event that changed the value. The one place the plugin emits the events this data drives.                       |

The metadata plugin is a complete mirror plugin in one file
(`packages/plugin/metadata/src/controller.ts`):

```ts
const metadata = ctx.mirror<DocumentMetadata | null>({
  name: 'metadata',
  initial: () => null,
  load: async (doc) => ({ value: await doc.metadata.get() }),
  fold: (value, event) =>
    event.type === 'metadata.updated' ? event.metadata : value,
  changed: ({ cause, event, previous, next }) => {
    if (!next) return;
    if (cause === 'load') {
      resynced.emit({ metadata: next });
    } else if (event && 'origin' in event) {
      updated.emit({
        metadata: next,
        previous,
        changedKeys: changedKeys(previous, next),
        origin: event.origin,
      });
    }
  },
});
```

A fold with several cases lives in `model.ts` as a named function, so it can
be tested without a kernel (`packages/plugin/form/src/model.ts`):

```ts
export function foldFormEvent(
  index: FieldIndex,
  event: DocumentEvent,
): FieldIndex | MirrorReload {
  switch (event.type) {
    case 'forms.valueSet':
    case 'forms.updated':
    case 'forms.widgetAdded':
    case 'forms.widgetRemoved':
      return upsertFields(index, [event.field]);
    case 'forms.deleted':
      return removeField(index, event.deletedFieldObjectNumber);
    case 'forms.imported':
      return indexFields(event.snapshot);
    case 'forms.repaired':
      return reload();
    // …
    default:
      return index;
  }
}
```

### The mirror's life

1. **Subscribe first.** The mirror subscribes to `ctx.doc.events` when it is
   created, inside `create`.
2. **Load after connect.** The first load starts right after the plugin's
   `connect` has run, so capabilities that `readable` or `load` use exist.
   A spec with `onDemand: true` waits instead: the mirror stays `idle`,
   folding confirmed events, until `ensureLoaded()` or `refresh()` asks for
   its first load, for data nothing needs when a document opens. A resync or a
   fold's `reload()` before then reads nothing; the first load reads it all.
3. **Queue during a load.** Events that arrive while a full load runs are
   queued. When the load lands, the queued events are replayed in arrival
   order, skipping those the snapshot already contains
   (`origin.serverId <= cursor`). Replaying confirmed records in order is
   idempotent, so engines without a cursor replay everything. An event that
   arrives while they are replayed (whoever hears of a change may send one at
   once) waits behind them.
4. **Degrade on failure.** A failed load keeps the previous value, applies the
   queued events to it, and reports `forbidden` (a `permission-denied`
   rejection) or `error` through `getStatus()`. The mirror stays live. A
   failed page reload is reported and followed by a full load: what the page
   read couldn't read, the full load does, and only its failure sets the
   status.
5. **Resync.** `stream.desynced` and `document.versioned` start a full reload.
   `fold` never sees them.
6. **Throwing folds.** A `fold` that throws is reported and starts a full
   reload.
7. **One read at a time.** A full load or a page reload runs alone, so a
   read never lands after one that started later. What is requested while it
   runs is read after it: a full load once, or the requested pages together.
   A full load takes the place of the pages requested before it.
8. **Storage.** The value lives in a store cell of its own
   (`<plugin id>::<document id>/mirror/<name>`), revoked when the instance
   closes. It is reactive through the ordinary change stream, and a closed
   instance cannot write it.

The kernel tests each step in `packages/core/main/test/mirror.test.ts`.

### Partial reloads

`fold` returns `reload()` to read everything again, or `reload({ pages })` to
read only some pages through `loadPages`. Without `loadPages`, a page-scoped
request reloads everything.

Events that arrive while a page reload runs are folded at once, so a verb
that awaits its engine call still sees its own write in `get()`. The engine
may have made the read before such an event's write, and the read must not
undo it: when the reload lands, the pages it read are merged into the value
from before those events, and the events are folded over the result, in
arrival order. One that asks for a reload there, given what the read brought,
gets it next.

A change of this session whose event asked for the reload is answered, and
the value doesn't hold it until the read lands. Until then `view()` draws it
in the place of its event: what the change shows, with every event confirmed
since folded over that. So what the engine confirmed later shows later,
whoever made it: a redo confirmed while an undo's page reload runs shows over
the undo, and so does another session's change to the same record.

The annotation records mirror
(`packages/plugin/annotation/src/sync/records.ts`) re-reads only the pages a
redaction or a flatten touched:

```ts
case 'redaction.applied':
case 'pages.flattened': {
  const pages = event.results
    .filter((result) => result.status === 'applied')
    .map((result) => result.page);
  return pages.length ? reload({ pages }) : records;
}
```

### What `changed` receives

```ts
interface MirrorChange<V> {
  readonly cause: 'load' | 'event';
  readonly event: DocumentEvent | null; // null for loads
  readonly pages: 'all' | readonly PageRef[] | null; // loads only: what was read
  readonly previous: V;
  readonly next: V;
}
```

### Status and control

| Member           | Behavior                                                                                                                                                  |
| ---------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `get()`          | The value the engine confirmed.                                                                                                                           |
| `view()`         | What the user sees: `get()` with this session's pending changes replayed through `predict` or `predictAll`. With neither, it returns `get()`.             |
| `getStatus()`    | `idle` until the first load starts, `loading` while it runs, then `ready`. Stays `ready` while a reload runs. `forbidden` or `error` after a failed load. |
| `ensureLoaded()` | Load unless loaded or loading: shares a load in flight, resolves at once when loaded, tries again after a failed load. Rejects when the load fails.       |
| `refresh()`      | Reload everything. Joins a running load; rejects when the load fails.                                                                                     |
| `settled()`      | Resolves once no load or page reload runs, including reloads started while it waits. Never rejects.                                                       |

A capability usually passes these through: `getStatus: metadata.getStatus`,
`refresh: () => metadata.refresh()`.

### A write a mirror reads for

A fold has run by the time a verb's `await` on its engine call resumes. A read
has only started. A mirror answers two kinds of event with a read: a resync
(`document.versioned`, which only a signing publishes, and `stream.desynced`)
and an event its `fold` answers with `reload()`. The value holds that write
once the read lands, which with an engine in a worker or on a server is a
round trip after the verb resumed.

A verb whose own engine call has a mirror read again waits for that read
before it resolves. A settled read can have failed. In that case the confirmed
write still succeeds and the mirror retains its previous value. Check the
plugin's `getStatus()` for `'error'` and call `refresh()` to retry the read.

- its own mirror with `settled()`, a sibling's through the sibling's
  `whenSynced()` on its host lens (the annotation and the form plugin have one);
- it starts no read: the engine published the event before it answered, so the
  read is running, and `settled()` resolves at once when none is;
- the write is done by then, so the verb no longer rejects. The caller's cancel
  and the document's close only end the wait:
  `ctx.cancellable(signal, ctx.whileOpen(mirror.settled()))`, with its
  rejection dropped.

```ts
// packages/plugin/signature/src/sync/signatures.ts: after a seal.
whenVersionRead(signal: AbortSignal | undefined): Promise<void> {
  const read = Promise.all([mirror.settled(), form.whenSynced()]);
  return ctx.cancellable(signal, ctx.whileOpen(read)).then(
    () => undefined,
    () => undefined,
  );
},
```

The verbs that do: `signature.sign()`, `finish()`, `completeSignature()` and
`addValidationInfo()` (the signatures, and the form's fields, whose `lockedBy`
only a read shows), `form.repair()` (the engine answers with counts),
`annotation.import()` (its records) and `form.import()` (the annotation
plugin's records of the new widgets).

A change staged as ops needs none of this for a mirror that predicts it:
`view()` draws it until the read lands (see
[Partial reloads](#partial-reloads)). And a verb can only wait for the mirrors
it can reach: its own and those of the plugins it requires. A plugin that
depends on it and reads again for its events, as the signature plugin does
when the form plugin creates a field, shows the write once its own read lands.

## Page mirrors: `ctx.pageMirror(spec)`

A page mirror holds engine data that is read page by page, on demand. A page
is `idle` until something calls `ensureLoaded(page)`; once loaded, it stays
current.

| Spec member                 | Meaning                                                                                                                                                                      |
| --------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| `name`                      | Unique within the plugin.                                                                                                                                                    |
| `load(doc, page, signal)`   | Read one page's value.                                                                                                                                                       |
| `affected(event)`           | Which pages an event makes stale: a list, `'all'` (every loaded page), or `null`. Only loaded pages are touched.                                                             |
| `fold?(value, event, page)` | Apply an event to an affected page instead of re-reading it; return `'reload'` to re-read. Without `fold`, affected pages are re-read.                                       |
| `predict?(value, op, page)` | Apply one op of this session's pending changes to a loaded page's value, as a mirror's `predict` does.                                                                       |
| `changed?(change)`          | Runs after every load of a page (even one that changed nothing) and every applied change. `change` is `{ page, cause: 'load' \| 'event' \| 'drop', event, previous, next }`. |

| Member               | Behavior                                            |
| -------------------- | --------------------------------------------------- |
| `get(page)`          | The page's value, or `undefined` before it loaded.  |
| `view(page)`         | `get(page)` with the pending changes on top.        |
| `getStatus(page)`    | `idle`, `loading`, `ready`, `forbidden` or `error`. |
| `ensureLoaded(page)` | Load the page unless it is loaded or loading.       |
| `refresh(page?)`     | Re-read one page, or every loaded page.             |

Built in:

- a load for a page that is already loading shares the running read;
- every read and fold bumps a per-page epoch, so an older read never
  overwrites a newer value;
- `pages.deleted` drops the deleted pages (`cause: 'drop'`);
- `stream.desynced` and `document.versioned` re-read every loaded page;
- a failed read keeps the page's previous value and sets its status;
- a page the engine doesn't have yet ([the page list](#the-page-list)) is read
  once the engine has it, and not at all when it goes first.

From `packages/plugin/link/src/controller.ts`:

```ts
const pages = ctx.pageMirror<readonly Link[]>({
  name: 'links',
  load: async (doc, page) => {
    const layout = ctx.getPage(page);
    if (!layout) {
      throw new PluginError(
        'not-found',
        'link',
        `page ${page.objectNumber} is not in this document`,
      );
    }
    const snapshot = await doc.page(page).annotations.list();
    return linksOf(snapshot.annotations, page, layout.boxes.crop);
  },
  affected: pagesChangedBy,
  changed: ({ page, cause }) => {
    if (cause === 'load') loaded.emit({ page });
  },
});
```

## Pending changes

A user action is one change: a list of the engine's ops (`ChangeOp`),
applied all or nothing by `doc.apply`, sent as one request, undone as one
step. A plugin describes its writes as ops and stages them on the document's
change queue, `ctx.changes`, which every plugin of the document shares:

```ts
// Moving three selected annotations.
ctx.changes.stage({
  label: { key: 'annotation.move', count: 3 },
  ops: moved.map(({ ref, rect }) => ({
    type: 'annotations.update',
    ref,
    patch: { rect },
  })),
  undo: before.map(({ ref, rect }) => ({
    type: 'annotations.update',
    ref,
    patch: { rect },
  })),
});
```

- **Shown at once.** Before `stage` returns, every mirror's `view()` shows the
  change. The mirror replays the pending changes over its value through its
  spec's `predict` or `predictAll`.
- **Sent in order.** The queue sends a change after everything staged before
  it; the engine keeps that order. `stage` returns the `PendingChange`: its
  `opId` (what its events carry as `origin.tx.id`) and `result`, the engine's
  answer.
- **`label`** names it in history and refusals: an i18n key and its values.
  **`undo`** says what undoing it looks like, so a history can draw it; it is
  never sent. `history: false` keeps a change out of the history.

A change one of the engine's own verbs makes (an import) has no ops to stage.
It is staged with `send` in their place:

```ts
ctx.changes.stage({
  label: { key: 'annotation.import' },
  send: (doc, { opId }) =>
    doc.annotations.import(bundle, { ...options, opId }).then((result) => ({
      items: [{ type: 'annotations.import', ...result }],
      meta: result.meta,
    })),
});
```

- **Sent in its turn.** The queue calls `send` when it sends the change, with
  the `opId` the verb must run under, so the write keeps its place among the
  others: what was typed before it is sent first. `send` resolves the verb's
  result as a change's answer (`ChangeResult`).
- **Nothing shows until the engine answers.** It has no ops, so no `predict`
  runs. The views change when its events arrive, and so does undoing it.
- **A step like any other.** The history records it, `onSettled` reports it,
  and a refusal carries its label. It can't join a group.
- **`opId`** is the id the caller of the verb chose, when the verb takes one.
  The queue mints it otherwise.

### Predict

`predict` is the engine's own rule for an op, from the engine-core functions
the engine follows, next to the mirror's `fold` (the annotation plugin's
`predictRecords`, in `sync/records.ts`).

- **Pure and absolute.** Ops say what to set, never by how much, so replaying
  an op over a value that already holds its answer changes nothing. Both
  engines publish a change's events before they answer, so for a moment the
  mirror holds the answer and the change is still pending; with absolute ops
  that moment looks exactly like the answer.
- **Keep what an op doesn't touch.** Return the same object for every record
  an op leaves alone, so readers of the other records don't run again.
  `view()` is memoized on the value and the pending list.
- **Share work within a replay.** A document mirror can use `predictAll` to
  build an index once for many ops. Each op sees the result of the preceding
  ops. Only objects created for this replay may be mutated. The confirmed
  value and earlier views stay unchanged.
- **Reads show the view.** What a plugin's reads hand out (`list`, `get`, its
  render items) comes from `view()`. `get()` stays the confirmed truth, for
  code that must not see a prediction.

### When a change leaves the view

| The engine…         | The change leaves…                                                                                                                                                                                                                          |
| ------------------- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| applied it          | each mirror's view once that mirror holds the answer: once it folded the change's last event, even before the answer arrives; after the read a `fold` asked for, when it asked; and a mirror that couldn't read keeps it until a load lands |
| refused it          | every view, at once, together with its dependents                                                                                                                                                                                           |
| the document closed | nothing is shown any more; its `result` rejects `instance-closed`                                                                                                                                                                           |

**Dependents.** A create can name its object (`objectNumber`, from
`ctx.changes.takeObjectNumber()`), so later changes can refer to it before the
engine answers. When that create is refused, the changes that refer to what
only it would have created can't apply: the queue refuses them too (`conflict`,
`details.reason: 'dependency-refused'`) and aborts their engine calls.
`onSettled` reports every answer, refusals with their label.

### Holds and groups

- **A hold** is a change that can still be amended before it is sent: typing,
  or a form commit waiting for its scripts. `ctx.changes.hold(label)` returns it;
  `set(ops, undo?)` replaces its ops, and the views show the latest. Any later
  `stage` sends the open holds first, and `send()` sends the holds staged
  before it too, so send order is always staging order. `cancel()` drops it.
  `open` says whether it can still be amended: once sent, what comes after
  goes into a new hold. `change` is the change it is once it has ops (its
  `opId`, its answer). The plugin decides when it's done (a pause in typing,
  `ctx.clock.after`); the kernel sends every open hold before a download.
- **A group** makes everything staged while its `run` runs, by any plugin, one
  change: `ctx.changes.group(label, () => { … })`. Only what is staged before
  `run` returns joins; a verb that awaits first stages its own change. Nested
  groups join the outer one, a hold inside a group is refused, and when `run`
  throws nothing of it is sent.

### One change, one store update

Both engines publish a change's events in one burst that shares `origin.tx`.
The kernel holds the store's notifications while a burst arrives, so readers
see a change land in one update, whoever made it.

The kernel tests each rule in `packages/core/main/test/changes.test.ts`.

The annotation plugin is the reference: one change per message
(`services/store.ts`), its records mirror predicts (`sync/records.ts`), new
records are named by the object numbers they take, and typing is a hold
(`write/text-editing.ts`). Copies the engine makes (`annotations.copy`) are
predicted by the engine's own rule (`planAnnotationCopies`), each under the
object number the op gives it. That number names the copy whether the view
could show it before the engine answered or not, so what `duplicate()`
resolves and selects never depends on the prediction. A copied stamp has no
live drawing, so it shows its original's picture until the engine has drawn
the copy; a copy of a copy shows the picture of the first annotation behind
it that has one (`read/render.ts`). A replayed prediction can't remember what
a copy copied once the engine has written that copy, so the store notes each
staged copy's picture source (`services/copy-sources.ts`): a copy that is
still on its way keeps its picture when the engine writes the one it copies.
The form plugin predicts a `forms.copy` the same way as an `annotations.copy`,
by `planFormCopies`, each new field under the numbers the op gives it and its
widgets, and a copied radio button as the `forms.addWidget` it is
(`plugin/form/src/sync/predict.ts`).

### The page list

The document's pages (`ctx.document().pages`, `ctx.getPage`, `ctx.pageOf`,
`documents.listPages`) are a view as well: the engine's pages, from its layout
events, with the pending changes' page ops replayed on top through
engine-core's `pagesAfter` (a rotate, a move, a delete, a blank insert or a
copy that names its pages, an undo that restores pages). The Stage, the
thumbnails and every index a verb takes read it, so a page edit shows at once
and an index names the page the user sees. `revision` moves when the list
does; an answer the prediction got right leaves the same list and the same
page objects.

The page label sections move with the pages (`ctx.document().pageLabels`), by
the same rules the engine writes `/PageLabels` with (engine-core
`pages/labels`), so each page's `label` is the one the engine will give it. An
undo of a page edit ends with `pages.relabel`: the sections the edit found.

A page a pending change makes is in the list before the engine has it.
`ctx.document().pendingPages` names those pages, with where each one's look
comes from (`blank`, `own`, or `copy` of another page). Code that asks the
engine about a page waits for them: page mirrors do it for you, and the render
plugin asks for no picture until the page lands, except that a copy draws as
the page it copies.

### Undo and redo

The history (`@embedpdf/plugin-history`) is built on the queue and keeps no
copy of the document. Every change staged on the queue is a step, recorded
when it is staged (`onStaged`), so an undo right after an action undoes it
while it is still on its way. An undo is a change too:
`stage({ label, undoOf: opId, shows })`. The views show `shows` (the change's
`undo`) at once, and the engine applies the reverse it recorded. A redo is the
undo of that undo.

- **What a plugin gives the history:** `undo` on every change it stages, so an
  undo is drawn before the engine answers, and `history: false` on a change
  that isn't the user's action. Holds that make up one step pass the same
  `merge` key: `hold(label, { merge: 'annotation.text:<id>' })`. A verb the
  app may call by itself (an import that loads stored annotations) takes
  `history: false` from its caller (`HistoryOptions`) and passes it on.
- **What a plugin may do around it:** listen to `onStaged` for changes whose
  `undoOf` is set, as the annotation plugin does to put the selection back
  (`services/selection-history.ts`). It never stages undos itself.
- **What the engine decides:** a part someone changed since is left alone
  (`skipped`), a final change (redaction, flattening, signing, form repair)
  or a new version ends undo before it (`conflict` with the engine's
  `UndoUnavailable`), and an undo of a refused change applies nothing.

## Held-back writes

Some writes wait on purpose: the annotation plugin sends typed text once
typing pauses (a hold), the ink tool waits for the next stroke of a drawing, a
form field is written on blur. A hold (see [Pending changes](#pending-changes)) is
how a change waits, and the kernel sends every open hold before a download
itself. A write queue holds writes that are on their way.
Before anything reads the whole file (`documents.save()`, `download()`, `downloadLayer()`), or draws
its pages to print them (`documents.preparePrint()`, `print()`), the kernel settles the document (`packages/core/main/src/settle.ts`): it runs every
flush plugins registered with `ctx.onSettle(flush)` and waits for them, so the
file has everything the user sees.

- A flush sends what the plugin holds back and resolves once the engine has
  it: the ink draft finished between strokes (never a stroke still being
  drawn), the field being typed in committed (matches Acrobat: the field being
  edited is committed before a save). Holds need no flush: the kernel sends
  them.
- A plugin whose queue carries document writes registers it:
  `ctx.onSettle(() => queue.idle())`. A queue whose operations read the file
  themselves is never registered: the actions plugin reads every file
  inside its queue (`ctx.aroundDownload`, for the document's save actions,
  and `ctx.aroundPrint`, for its print actions), and waiting for that queue
  would wait for itself.
- A failed flush is reported and does not stop the read: the file is then what
  the engine has.
- The caller's `signal`, or the document closing, cancels the wait with
  `operation-cancelled`.
- A document that tracks annotation records (opened with `sync`) is settled
  once more before it closes, so what a plugin holds back still reaches the
  document's sync handlers. Start any holds or groups in the synchronous part
  of the flush. The tab leaves before the kernel waits, and new holds and
  groups then fail with `instance-closed`. A plugin's write queue can still
  stage the effects of earlier edits until its flush resolves. The kernel waits
  for those answers too. The whole close shares a 10-second deadline and
  reports a timeout. Any other document closes without settling.

## Resources

Anything that is not plain data is a resource: engine handles, rasters,
workers, script realms, registries of functions, caches. A resource lives in a
closure inside the controller.

- Acquire it with `ctx.acquire(get, dispose)` or pair it with
  `ctx.cleanup(dispose)` on the line after acquiring it (see
  [`plugins.md`](./plugins.md#lifetime-and-async)).
- When it changes in a way reads can see, call `ctx.notify()`.
- Never put it into `ctx.state` or a mirror.

## Reactions

A reaction responds to confirmed document events without keeping a copy of
the data. It subscribes in `connect`, ignores origin for what it does, and
touches only its own caches and operations. The render plugin maps each event
to the pixels it changes (`packages/plugin/render/src/invalidation.ts`) and
invalidates them:

```ts
connect() {
  ctx.listen(ctx.doc.events, (event) => {
    const change = pixelChangeOf(event, allPageObjectNumbers);
    if (!change) return;
    publishInvalidation(change.pages, change.scope, 'origin' in event ? event.origin : null);
  });
},
```

Other reactions: search re-runs its query after any confirmed mutation, the
signature plugin re-judges its verdicts after edits of the working copy, and
the actions plugin clears its per-page trigger cache.

## Rules

1. A mirror changes only by `fold` and by loads. Verbs never write it.
2. `fold` is pure and ignores origin. Origin may shape presentation, never
   data, and only outside the fold: the annotation plugin renders another
   session's change from the engine's baked appearance, and records this
   session edited or created from their description (a session preference,
   `vector` in its state).
3. `fold` applies the data the event carries. It asks for a reload only when
   the event does not carry enough (`forms.repaired`, or `redaction.applied`
   for annotations).
4. Verbs stage a change (or call the engine) and return. They do not
   refetch, do not wait for revisions, and do not emit fact events.
5. A verb's `await` sees its own write. Both engines publish the event for a
   session's own mutation before the mutation's promise settles, so the fold
   and the fact events have run by the time the verb resumes. Where a mirror
   answers the event with a read instead, the verb waits for that read
   ([A write a mirror reads for](#a-write-a-mirror-reads-for)): it starts
   none, and it no longer rejects.
6. Fact events come from `changed` (or from the plugin's one listener for that
   event) with `event.origin`. Loads announce `onResynced`.
7. Reactions subscribe with `ctx.listen` in `connect`.
8. `refresh()` exists for recovery and for callers that want a fresh read. No
   write path calls it.
9. What the user sees is `view()`: the truth with this session's pending
   changes on top. Nothing else keeps a copy of a pending change.
