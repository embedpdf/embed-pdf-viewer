# Open a document with its current annotations

Revised 18 December 2026 · Baseline EmbedPDF 3.8.0 (`c86259b4e`)

A reader opening a review should never watch a deleted comment appear,
move and disappear. Show the current state when history has been applied.
Subsequent edits should appear live.

1. **12A.** Wait for initial synchronization before creating document plugins.
2. **12B.** Read the annotation being updated instead of repeatedly listing
   the entire page. Keep the existing checks and events.
3. **12C.** Profile deletes and investigate reducing redundant native writes
   in one existing `apply()` call, including reconnects.
4. **12D.** Measure real reviews before deciding on a multi-author batch API.

First paint is a separate rendering decision. Only 12A and 12B are in scope
for this implementation.

## Baseline measurements

On 3.8.0, an async `clientSync` callback produced
`connect → opened → status ready → history applied → cleanup` on both
runtimes. A handler registered after an await could miss the first edit.
With the opening change, both runtimes produced
`connect → history applied → opened → status ready → cleanup`.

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

## 12A. Let the application finish the initial sync

### Developer experience

Use the existing `sync` option in both full and headless viewers. The same
rule applies to `clientSync` and `serverSync`. Finish setup synchronously
to open right away, or return a promise to hold the open through catch-up.
Both forms can return a cleanup function.

```ts
const sync = clientSync(async ({ id, sync, signal }) => {
  const room = joinReview(id);
  signal.addEventListener('abort', () => room.leave(), { once: true });
  sync.onChange((change) => room.send(change));
  await room.follow(signal, async ({ change, sender }) => {
    const author = await room.requireAuthor(sender);
    const result = await sync.apply(change, { author });
    await room.recordResult(change, result);
  });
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

- Keep the 3.8.0 callback return type. A promise now delays opening until
  it resolves. Throwing or rejecting fails that open through the existing
  error and retry path. Move any continuous receive loop or work that
  depends on `onOpened` outside this promise.
- Give each connection an `AbortSignal`. On failure or cancellation during
  setup, abort without waiting for setup to finish. Run a late cleanup once.
  If a room arrives asynchronously, check whether the signal has already
  fired before subscribing. After a successful open, finish outgoing sends
  before aborting and running cleanup, within the shared close deadline.
- Let the app choose a network timeout or valid offline state. The viewer
  sets no deadline for setup. Reconnecting after open stays live.
- Keep plain orders, disabled sync and unsupported engines on their existing
  paths. A re-render or active-tab change never reconnects an open document.

### Opening the document

1. Invoke [the app's connection](../../packages/core/main/src/sync-connection.ts)
   before document plugins exist. Keep the returned cleanup for close.
2. In [kernel bringUp](../../packages/core/main/src/kernel.ts), register
   teardown before awaiting the callback's promise on both open and unlock.
   Check the session after every await. Keep capabilities inaccessible
   to callers throughout the wait.
3. While only the kernel listens, keep page and unsaved-change bookkeeping
   active. Start [holding notifications for event bursts](../../packages/core/main/src/bursts.ts)
   only when plugins can observe events. No document may hold the workspace
   store while another message is on its way.
4. Construct plugins under the usual short store hold. The annotation
   mirror reads the resulting document on its ordinary schedule.
5. Call `commitReady` and emit `onOpened` once. Closing a tab or destroying
   the viewer during startup cancels the wait. Retrying a failed open gets
   a fresh connection. Late results belong to the original instance, even
   after reopening the same id. Never await plugin APIs, `onOpened`, a DOM
   mount or pixels inside the callback. An inactive tab may have no mounted page.

**Acceptance.** Delay a create, move and deletion. No plugin should see
any intermediate revision. When the callback finishes, the plugin should
start with the surviving records and handle subsequent live changes once.

Also test open, password unlock, close mid-wait, retry with the same id,
a never-resolving app promise, and a second document remaining interactive
during a multi-event replay. Check client and server order, listener
draining, no duplicate sends and unchanged behavior without opt-in.

## 12B. Read an individual annotation on remote updates

A second benchmark used 200 squares on one page, 200 moves, 200 text edits
and 40 deletes. Each of the 400 updates read all 200 annotations through
[SyncSessionView](../../packages/engine/services/src/features/sync/internal/SyncSessionView.ts).
In a local experiment, using the existing single-annotation reader on the
first lookup and again after writes reduced individual replay from 11.2 s
to 1.9 s on WASM and from 7.8 s to 1.4 s on native. One transfer took
9.5 s and 5.4 s respectively before the change, then 1.4 s and 0.7 s.
These are sample times. Both lists and snapshots matched, with 640 events.

- Use targeted reads for ordinary updates, including after each write
  invalidates the page in a combined transfer. Keep a shared page read
  when planning needs multiple annotations or discovering links.
- Assert read counts, event delivery and resulting records on both runtimes.
  Preserve popups, replies, undo, attribution and per-writer checks.
  A timing threshold would depend on the machine running the test.

## 12C. Profile deletes and redundant writes

The 40 deletes accounted for most of the remaining time in the individual
replay. Measure discovery of linked children and native mutation separately.
Investigate reducing redundant updates inside the existing transfer before
adding public API. Keep message boundaries when comparing to individual calls.

Test actual stacking and rendered pixels. With two overlapping squares A
and B, creating A then B, deleting A and undoing that delete put A on top
for ordered replay on both runtimes. Keeping only the last row per key
put B on top. Grouping messages by author can reorder creations too.
Check reconnect with an already visible document separately from opening.

## 12D. Decide whether to add ordered multi-author replay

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

### Establish the reference behavior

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

### Reduce PDF writes where the evidence supports it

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

## Separate rendering investigation

With async setup in the built viewer, neither individual nor combined
replay showed the deleted square in Chrome. One capture showed the page
alone for 17 ms before the surviving square appeared. Waiting for setup
prevents history from playing back, but page and overlay painting still
run independently.

In three Chrome captures of a plain PDF with a saved annotation and no
sync, two showed the page alone for 17 ms. A consistent first paint would
need a viewer-wide policy for visible tiles, overlays, failed images and
inactive tabs. [DocumentGate](../../packages/viewer/chrome/src/Shell.tsx)
mounts the stage after open, so awaiting paint during open would deadlock.
Evaluate this independently of sync. No pixel tracking or additional mirror
wait is part of this change.

## Verify the change and reproduce the baseline

With the workspace installed and the engine, core and viewer built, run
from the repository root with Node 24 and local Chrome. Use a fresh
temporary directory for the generated PDF and changes.

```sh
probe=docs/plans/spikes/initial-annotation-sync
export FIXTURE="$(mktemp -d)/fixture.json"
node "$probe/measure.mjs"
node "$probe/frames.mjs"
```

[measure.mjs](spikes/initial-annotation-sync/measure.mjs) checks the order
on WASM and native and writes the synthetic fixture when `FIXTURE` is set.
[frames.mjs](spikes/initial-annotation-sync/frames.mjs) serves that fixture
and the built viewer on loopback. It checks individual and combined replay
and fails if any captured frame shows the deleted square.

To reproduce the baseline, pass `--baseline` to each script with the 3.8.0
builds. The measurements above used the published 3.8.0 engine and React
runtime exports via `ENGINE_ENTRY` and `CORE_ENTRY`. Set `VIEWER` to the
matching viewer directory containing the built viewer and Playwright.

The temporary experiments with delayed reads, delayed images and a cover
are described above. Neither script needs an instrumented bundle.
