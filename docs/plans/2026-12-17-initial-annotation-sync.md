# Open a document with its current annotations

Investigation and implementation plan · 17 December 2026 · EmbedPDF 3.8.0 (`c86259b4e`)

A reader opens a review in which someone created a comment, moved it twice
and deleted it. **That comment must never appear.** A surviving comment
must be in its current place on the first visible page. A genuinely new
comment arriving after catch-up should still appear live.

Build this in two independently testable parts.

1. **Viewer first.** Let the app say when it has applied the initial history.
   Keep the document loading until then. Reveal the mounted page and its
   annotations together. This must work with today's repeated `sync.apply()`.
2. **Engine second.** Reduce the cost of applying a checked history. Preserve
   each sender's permissions, every revision decision and the results the app
   uses for retries. Prove equivalence before exposing a new method.

The first part fixes what the reader sees. The second reduces how long they
wait. A faster replay alone still exposes intermediate states.

## What happens today

On both runtimes, a blocked async `clientSync` callback produced
`connect → opened → status ready → history applied → cleanup`. Returning
a promise currently acquires cleanup asynchronously. Existing connections
can wait for `onOpened`, so awaiting that promise during open could deadlock.

### What Chrome actually displayed

I used a one-page PDF with a green stripe, a magenta square that moves and
gets deleted, and an orange square that stays. The first message arrived
after an artificial 580 ms delay. Individual messages were spaced 175 ms
apart to make intermediate states easy to capture. These are sample
screencast observations, in milliseconds since navigation.

| Experiment                                                | First PDF | First surviving square | What appeared                                                    |
| --------------------------------------------------------- | --------: | ---------------------: | ---------------------------------------------------------------- |
| Four checked calls                                        |       505 |                  1,522 | Bare page, magenta at x=300, magenta at x=594, bare page, orange |
| One checked call with all four records                    |       651 |                  1,167 | Bare page for 516 ms, then orange                                |
| Wait for history, delay the annotation list by 450 ms     |     1,471 |                  1,837 | Bare page for 366 ms                                             |
| Also wait for that list                                   |     1,917 |                  1,933 | Bare page for 16 ms                                              |
| Wait for history and list, delay the appearance by 260 ms |     1,594 |                  1,794 | Bare page for 200 ms                                             |
| Also cover the mounted surface until both images load     |     1,723 |                  1,723 | Orange on the first captured page                                |

The first two runs used the unmodified viewer. The other rows used temporary
instrumentation in a local bundle built from matching viewer sources. I held
plugin construction until the last apply, optionally waited for the records
mirror and then tried a cover that listened for one tile and the one expected
image. All three cover variants, including reversed arrival order, first
showed the stripe and orange square together. Screencasts can miss frames.
The experiment establishes the timing gap. A production viewer needs to
account for every required image in the visible area.

### What the engine still does

The engine probe replayed 1,000 records, mostly moves of one square, ending
in a deletion and a surviving second square. It checked the visible list
and the entire sync snapshot, including the deletion.

| Input                                        |   WASM | Native | Annotation events per runtime |
| -------------------------------------------- | -----: | -----: | ----------------------------: |
| 1,000 checked calls                          | 931 ms | 491 ms |                           997 |
| One checked call, same 1,000 records         | 459 ms | 307 ms |                           997 |
| Two manually selected, already resolved rows | 2.9 ms | 2.6 ms |                             1 |

These are single local observations with one writer, no files, transport or
decoding costs. Timings varied on repeat. The last row is a point of
comparison only. **Picking the latest row per key can grant an edit the
author cannot make.** With permission to create and no permission to update
this annotation, both ordered calls and a combined call kept the original
text and reported `permission-denied`. Sending only the update let it pass
as a new creation on both runtimes.

## 1. Viewer opening and first paint

### Proposed developer experience

Use the existing `sync` option in both full and headless viewers. Add a
synchronous return shape to `clientSync` and `serverSync`. A developer who
already has a replay loop can use it unchanged.

```ts
// Proposed. joinReview is app code, shared by every viewer framework.
const sync = clientSync(({ id, sync, signal }) => {
  let review: ReturnType<typeof joinReview> | undefined;
  async function start() {
    const room = joinReview(id, signal);
    review = room;
    sync.onChange((change) => room.send(change));
    await room.follow(async ({ change, sender }) => {
      const author = await room.requireAuthor(sender);
      const result = await sync.apply(change, { author });
      await room.recordResult(change, result);
    });
  }
  return { ready: start(), cleanup: () => review?.leave() };
});
```

Here `follow` starts listening immediately, serializes incoming work, and
resolves **once** when the initial messages through a known position have
been handled. It keeps listening afterward. Subscribe before fetching, buffer
concurrent arrivals, deduplicate overlap and switch to live delivery without
a gap. Keep retryable rows before advancing the cursor. An empty history
resolves immediately. Never wait for the room to become idle.

The app owns membership, transport, decryption, mapping senders to trusted
identities, cursors, retry storage and the choice of a valid offline starting
point. EmbedPDF owns applying records, the document lifetime and rendering.
A missing identity must fail the lookup. Omitting `author` requests trusted
input. Server order uses the same opening signal with its existing confirmed
rows, pending submissions and answers.

- Add `{ ready: Promise<void>, cleanup?: SyncCleanup }` alongside existing
  synchronous return values. An ordinary async callback retains its current
  behavior. Document that the outer callback must return this object
  immediately. Keep startup inside the async function so throws reject the ready promise.
  A throw before the object is returned still follows legacy connection error reporting.
- Provide an `AbortSignal` for the open instance. Rejecting `ready` should
  fail that open through the existing error and retry path. Show an error
  instead of exposing a partial review. Allow cancellation immediately and
  bound the initial wait separately from close. Start with a configurable
  120 s deadline for explicit waits (proposed, to measure on long reviews)
  and test it with a fake clock. An app
  can choose a shorter network timeout or resolve with a known local state.
- Keep plain orders, disabled sync, existing connections and unsupported
  engines on their current paths. No new plugin, room protocol or duplicate
  per-framework configuration. A re-render or active-tab change never
  reconnects an already open document.

### 1A. Complete initial data before publishing the document

1. Extend [the connection contract](../../packages/core/main/src/sync-connection.ts)
   and its public exports. Return the optional initial wait separately from
   cleanup. Keep subscription setup synchronous and preserve the final
   in-flight send on close.
2. In [kernel bringUp](../../packages/core/main/src/kernel.ts), register
   teardown before awaiting anything the app returns. Wait for the explicit
   promise before creating document plugins, on both open and unlock. Check
   the session after every await. Keep capabilities inaccessible to callers
   throughout the wait.
3. Pair [the first and last event listeners](../../packages/core/main/src/bursts.ts)
   while history is being applied. Today the first listener is installed
   before connect and the last after plugins. Install a temporary last
   listener before connect, then replace it synchronously around plugin
   setup. A multi-event apply must release its store hold even while the next
   network read is blocked. Preserve unsaved-change and page bookkeeping.
4. Start plugins synchronously under the existing short store hold. Once it
   is released and the permanent last listener is in place, wait only for
   the [annotation records mirror](../../packages/plugin/annotation/src/sync/records.ts)
   when present. Let that plugin designate its initial read through a narrow
   internal registration in [context](../../packages/core/main/src/context.ts).
   Keep the kernel independent of the plugin. Share the in-flight load,
   fold events that arrive during it and check [mirror status](../../packages/core/main/src/mirror.ts).
   `settled()` alone also resolves on failure. Honor forbidden reads without
   exposing records. A failed required read gets an error and retry.
5. Call `commitReady` and emit `onOpened` once. Closing, retrying or
   destroying during startup cancels the wait, releases the connection once
   and invalidates late callbacks by instance, even after reopening the same
   id. Never await plugin APIs, `onOpened`, a DOM mount or pixels inside
   `ready`. An inactive tab may have no mounted page.

### 1B. Reveal the first visible pages together

[DocumentGate](../../packages/viewer/chrome/src/Shell.tsx) mounts the stage
after the kernel publishes readiness. Waiting for paint before that step
would leave the viewer waiting for a page that cannot mount.

- For an opening that opted in, mount and lay out the document surface
  beneath a loading state. Keep it visually hidden, inert and out of the
  accessibility tree until reveal. Leave tab switching, cancel and retry
  usable. Apply the same rule to the first activation of a background tab.
- Track the visible page regions per mounted surface in
  [shared web code](../../packages/framework/web/src/page-layers.ts).
  A layer declaring that it paints annotations only tells the renderer
  what to omit. Separately collect the visible base tiles and the visible
  annotation appearances required for this view. Seal the list after layout
  so an initially empty registration set cannot trigger an early reveal.
- Use [tile paint acknowledgements](../../packages/framework/web/src/painted-image.ts)
  and signal when [annotation images](../../packages/framework/react/src/annotation.tsx)
  have actually loaded into the displayed layer. A URL, records read or
  scheduled render is insufficient. Include vector appearances when their
  DOM is committed. A page rendered with annotations baked into its base
  needs only that base. No marks, hidden replies, deleted records and
  offscreen pages add no waits.
- Key completions by open instance, surface, page, render generation and
  appearance identity. Recompute pending requirements on replacement, zoom,
  rotation and viewport changes. Ignore obsolete completions. A new live
  edit must not indefinitely extend startup. Let a replacement satisfy
  the original requirement and release it on deletion.
- Reveal once when the initial visible area is complete. Do not cover it
  again for live edits. Handle actual render failures and a stalled paint
  with a visible retry state. Never substitute a sleep, an event count or
  an arbitrary number of animation frames for a completion signal.
- Use the same rule in the built-in React, Vue, Svelte and Angular page
  layers. The full viewer consumes the ordinary framework behavior. Custom
  headless painters control their own presentation. Document the distinction
  between data readiness and visible pixels.

**Acceptance test.** Extend the [browser harness](../../packages/viewer/main/test/helpers/viewer-host.ts)
with independent controls for the history, records read, base tiles and
individual images. At each blocked step assert that the document remains loading or the
mounted surface is hidden. Inspect actual screenshots before and after releasing each step.
The first visible PDF must contain all surviving marks in the initial
viewport, with no deleted mark in any captured frame or comments panel.
Then deliver a live move and assert it appears exactly once without a new
loading state. Repeat with reversed completion order, empty reviews, two
pages, a missing annotation layer, errors and a background tab.

Also test open, password unlock, close mid-wait, retry with the same id,
a never-resolving app promise, and a second document remaining interactive
during a multi-event replay. Check client and server order, listener
draining, no duplicate sends and unchanged behavior without opt-in.

## 2. Bounded replay with an author per change

### Proposed API, conditional on the prototype

```ts
// Client order only. entries are already decoded in delivery order.
const results = await sync.applyMany([
  { change: first, author: ana },
  { change: second, author: ben, origin: { serverSequence: 42 } },
]);
```

Add the method to [ClientDocumentSync](../../packages/engine/core/src/engine/DocumentSync.ts)
and the kernel's client wrapper. Return an abortable promise of one
`SyncApplyResult` per input in input order. Require a checked `SyncAuthor`
on **every** entry. Keep ordinary live `apply`, trusted `snapshot` restore,
`splitSyncSnapshot`, server order and wire formats unchanged.

If a service already has an authoritative snapshot, load that and follow
its tail. A relay that cannot establish the latest authorized state must
provide the individual checked changes. Never send an unverified history
through the trusted path to save time.

### 2A. Establish the reference behavior

1. Use repeated checked `apply` on a fresh document as the oracle. Compare
   per-input outcomes including dropped reasons, waiting entries and rows
   whose author check is decided by a later call. Compare the final document, keys, owners, modified-by values,
   revisions, tombstones, hidden records, waiting usage, resources, stack
   order and behavior of a later edit. Verify a save and reopen.
2. In [LocalDocumentSync](../../packages/engine/main/src/document/LocalDocumentSync.ts)
   copy inputs, enforce receiver rights and check each envelope using the
   existing codecs. Validate every base against the open file, including
   `sha256`, `sizeBytes` and `layerSha256`. Bound entry count and aggregate
   transfer cost before sending a single job to
   [WorkerHost](../../packages/engine/services/src/worker-host/WorkerHost.ts).
   Start with at most 10,000 entries and the current checked transfer limits
   across the chunk (10,000 records, 16 MiB manifest, 50 MiB total and
   2,000 files). Count superseded work too. Preserve per-message limits and
   the existing planner pass bound. Test aggregate CPU and memory separately.
3. In [SyncTracker](../../packages/engine/services/src/features/sync/SyncTracker.ts)
   keep one transaction per bounded chunk. First prove an implementation
   that processes the original messages in order. Each must see the
   previous one's effects. Preserve each message boundary in
   [planSyncApply](../../packages/engine/core/src/sync/plan.ts). Flattening
   messages changes which rows compete for waiting space, even with one
   author. Validate files before deduplication and preserve per-entry
   availability so later bytes cannot repair an earlier invalid message.
4. A malformed envelope, missing author, wrong base, abort before commit
   or failed native write rolls back the chunk, including staged resources.
   Report the failing input index where known. Normal row refusals stay in
   that input's result. The app can persist retryable rows and advance only
   through committed chunks. Split large histories between complete
   messages while the viewer remains covered. Earlier committed chunks
   survive failure of a subsequent one.
5. Publish only after commit. Define one remote transaction describing
   the visible difference from start to finish, retaining the relevant
   per-entry origins. No event for an annotation created and deleted
   inside the chunk, no local echo or undo step. Keep its tombstone.
   Check observers, mirrors and existing local undo against the resulting
   event sequence, including indirect changes to linked annotations.

### 2B. Reduce PDF writes where the evidence supports it

[The planner](../../packages/engine/core/src/sync/plan.ts) returns both final
accepted records and ordered writes.
[The writer](../../packages/engine/services/src/features/sync/internal/writeSyncPlan.ts)
currently executes the writes. The accepted map alone cannot reconstruct
all native effects.

- Start with consecutive moves of a simple, independent square. Decide each
  revision, authorship, ownership and permission in sequence against staged
  state. Validate intermediate inputs, including checks that only the native
  runtime performs. Then try materializing the final accepted geometry once.
- Retain the ordered path for any case where equivalence is uncertain.
  Cover file annotations, replies, displaced popups, delete and restore,
  linked visibility changes, stamp bytes, appearance streams and pre-existing
  undo records before widening the optimization. A rejected final edit
  must leave the preceding accepted one intact.
- Measure planning, native writes, event delivery, peak memory and time to
  the first complete frame separately. Use 100, 1,000 and 10,000 records,
  repeated runs on WASM and native, both concentrated edits and distinct
  annotations, mixed writers, duplicates, reordered messages, invalid
  files and near-limit chains. Check cancellation and responsiveness of
  other documents. A single worker message can still monopolize a worker.

**Decision before adding public API.** Require differential tests with no
unexplained differences, bounded resource use and a repeatable reduction
in real catch-up cost over ordinary calls. Include the case of edits
eventually deleted. If skipping a write also skips validation or changes
a later outcome, keep that path ordered. If the safe path has little
benefit, deliver the viewer improvement alone and record the bottleneck
before proposing any runtime changes.

## Delivery order

1. Add failing viewer lifecycle and browser tests and the opt-in connection
   contract. Implement 1A, then 1B in separate commits. Review both together
   against the first-frame test with ordinary `apply`.
2. Build the engine oracle and benchmark as a separate experiment. Prototype
   2A, then 2B. Decide on `applyMany` from the measured results. Keep this
   independent of the viewer fix.
3. For each implementation PR, update type and API snapshots, the relevant
   viewer, headless and [engine sync guide](../content/engine/annotations/sync.mdx)
   examples and changesets per affected package. Run the package suites,
   framework browser tests, worker size check, type and architecture checks,
   docs sync and docs checks. Keep the CloudPDF contract unchanged.

## Reproduce the baseline

With the workspace installed and the engine, core and viewer built, run
from the repository root with Node 24 and local Chrome. Use a fresh
temporary directory for the generated PDF and changes.

```sh
probe=docs/plans/spikes/initial-annotation-sync
export FIXTURE="$(mktemp -d)/fixture.json"
node "$probe/measure.mjs"
node "$probe/frames.mjs"
```

[measure.mjs](spikes/initial-annotation-sync/measure.mjs) runs both runtimes
and writes the synthetic fixture when `FIXTURE` is set. The measurements
above used the published 3.8.0 engine and React runtime exports via
`ENGINE_ENTRY` and `CORE_ENTRY`. [frames.mjs](spikes/initial-annotation-sync/frames.mjs)
serves that fixture and the built viewer on loopback and reports transitions
in captured Chrome frames. It runs the two unmodified cases. The temporary
experiments with delayed reads, delayed images and a cover are described
above so they can be replaced by deterministic source-level tests. No
instrumented bundle or production change is part of this plan.
