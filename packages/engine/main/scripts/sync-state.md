# Annotation sync on the local engine

## Decision

Pass `{ sync: true }` to the local engine at open for any document that may need annotation exchange, including one whose first snapshot comes after hours of editing. With tracking enabled, a failure to collect records rejects the write and leaves the previous state available for retry. A listener only controls delivery. Ordinary documents skip tracking. The cloud engine warns in development if given `sync: true`.

The comparison starts at #1217 (`79a47beb7`). Commit `4e41435a2` introduced the store with automatic tracking and `bbb780490` added the open option. The numbers below measure that prototype before removing the fallback on a failed write. The record format is unchanged.

## What changes

- The PDF still drives display, editing and undo. Unchanged annotations stay in the original file. Each changed key has one worker-owned record carrying its revision, links, resource IDs, and deletion or annotation data. The revision index reads that record and the waiting index points to it. Revision-zero children can wait internally and stay out of exported snapshots.
- The worker reuses final annotation values from simple creates and single updates. It still reads the PDF for complex writes such as mixed batches and changes to linked popups. Rollback restores the prior store and the key and resource indexes. Removed annotations last only for the job that needs them.
- Snapshots copy the committed records. A visible file or drawing is read on demand from its raw PDF reference and matched by hash. Records waiting outside the PDF retain a shared buffer per resource. Transferred buffers and inline caller data are isolated from the store.
- The choice is fixed when opening, including for locked files and handles created by `with()`. An enabled document tracks edits before the first listener. A disabled document skips the worker tracker and local change observers. Its `doc.sync.onChange` throws and other sync calls reject with `Conflict` and reason `sync-disabled`. Reopening starts tracking from the bytes supplied at that point. It cannot recover earlier edit history.
- The existing lifecycle rules still apply. A committed structural edit pauses exchange until save and reopen. A completed signature starts a fresh base. This implementation covers trusted peer sync. Server answers, author checks and pending server writes remain separate follow-up work.

## Local measurements

Times are medians of seven runs in milliseconds. Memory is measured in MiB. In the first two result columns the app has no listener. The listener columns register a handler immediately after opening.

| Workload                                    |  #1217 | Store enabled | #1217 listening | Store listening | Tracking off |
| :------------------------------------------ | -----: | ------------: | --------------: | --------------: | -----------: |
| Create 250 squares                          |  93.38 |        104.07 |          200.60 |          102.71 |        92.27 |
| Add 20 replies                              | 386.26 |         12.87 |          383.53 |           13.62 |         9.44 |
| Full reply thread, delete and undo          | 604.25 |        154.45 |          595.98 |          155.56 |       108.06 |
| Snapshot 275 records                        |  23.71 |          2.64 |           23.79 |            2.57 |            — |
| Apply 275 records                           | 106.99 |        109.92 |          106.23 |          109.89 |            — |
| Retained on the heavy page (MiB)            |   1.26 |          1.60 |            1.35 |            1.59 |         1.16 |
| Create eight file attachments               |  20.64 |         35.77 |           39.08 |           35.51 |        20.53 |
| Retained with eight files (MiB)             |   0.14 |          0.16 |            0.16 |            0.15 |         0.13 |
| Snapshot with eight files                   |   8.31 |          7.42 |            8.32 |            7.34 |            — |
| Open 2,000 pages with 50,000 links          | 472.84 |        472.66 |          472.67 |          472.24 |       472.64 |
| First field fill on those pages             |  45.81 |         45.62 |           46.22 |           45.84 |        45.91 |
| First note on those pages                   |   2.16 |          2.19 |           28.50 |           27.81 |         1.79 |
| First rotation on those pages               | 418.79 |        418.74 |          419.70 |          418.83 |       114.97 |
| First rotation on 5,000 pages without links | 573.49 |        570.93 |          569.50 |          570.15 |       565.74 |

- Adding 20 replies went from 20 full-page reads to zero. The full thread went from 31 reads to seven. The snapshot no longer needs a page read. Peer application took about the same time.
- The store has a cost. With no listener, creating 250 squares took about 11 ms longer and the heavy page retained about 0.34 MiB more. Creating eight files took about 15 ms longer because the worker computes resource IDs before anyone subscribes. An earlier prototype that retained visible bytes used 2.17 MiB for that fixture and would have counted existing files against later jobs' limits. Reading visible bytes on demand brought retention down to 0.16 MiB.
- On the 50,000-link fixture, disabling tracking saved about 304 ms on the first rotation. Opening and filling were essentially unchanged. The effect was much smaller on 5,000 pages without links. The benefit depends on the work the document requires.
- For a larger rollout, profile workloads with thousands of changed keys. Updating the store still walks the standing keys on each change. These measurements do not establish an acceptable upper bound for that cost.

The simple write optimization and the record store changed together. This experiment measures their combined effect. Page reads count calls to `RawAnnotationReader.listOne`, which excludes key scans, hashing and direct resource reads. A first rotation on a fresh document exercises the all-page key scan separately. A first listener also moves the initial file hash from the snapshot to the first change.

## Correctness

The real-engine tests exercise mixed batches, repeated writes to one key, undo and redo with rotations of 0°, 90°, 180° and 270° already saved in the PDF. During randomized replay, each local write and remote delivery is checked against an independent PDF read. Failures before the first listener cover key collection and a batch that reached its transaction boundary with an attached reply.

The replay compares 13 successive transactions on two devices, with and without a listener. It normalizes generated IDs and dates, checks resource hashes, and compares snapshots, visible annotations and emitted local records after each transaction. All 26 checkpoints matched #1217 for both the standalone store and the enabled opt-in build. Cases include a file reply delivered before its parent, duplicate delivery, update, delete, undo, late replay and redo.

Real-engine tests also compare stored data with a separate read of each visible annotation. Other tests cover caller mutations, rollback, late subscriptions, locked documents, structural edits, signing, waiting resources and a later apply with a small resource limit. A Chromium module-worker check verifies that a waiting stamp keeps the same hash through two snapshots, restoration and a visible snapshot.

## Reproduce

Use the repository dependencies and WASM runtime for each checkout. From this checkout's `packages/engine/main/scripts` directory, save the absolute script path before changing directories.

```sh
script="$PWD/benchmark-sync.mjs"
run_sync() {
  node --expose-gc --conditions=development \
    --import ../../../../node_modules/.pnpm/node_modules/tsx/dist/loader.mjs \
    --input-type=module - "$@" < "$script"
}
run_sync 7 all enabled,listener,off > /tmp/opt-in.jsonl
run_sync 1 trace enabled,listener > /tmp/opt-in-trace.jsonl
```

In the same shell, move to the matching directory on #1217 and run the following. That version ignores the new open option and always tracks. The trace command also works on the standalone store commit.

```sh
run_sync 7 all enabled,listener > /tmp/automatic.jsonl
run_sync 1 trace enabled,listener > /tmp/automatic-trace.jsonl
cmp /tmp/automatic-trace.jsonl /tmp/opt-in-trace.jsonl
```

Use `small`, `links`, `empty`, `heavy` or `files` in place of `all` for one workload. Each generated file has one form field. The first three have 100 pages and 1,000 links, 2,000 pages and 50,000 links, and 5,000 pages without links. The heavy case adds 250 squares in ten batches, then 20 nested replies, two copies each of a stamp and a 64 KiB file, a parent delete and undo. The files case adds eight distinct 256 KiB files.

One warmup per mode and fixture precedes measured runs. Mode order rotates. `repeat` is the mean of six updates within each run. `retained` is the change in JS heap plus ArrayBuffers after garbage collection before taking a snapshot. `peak` is the largest observed delta at operation boundaries through replay, excluding the separate rotation. These values are approximate and exclude some native memory. A nearest-rank p95 with seven samples is the slowest run. Local Node 23.7.0 on macOS ARM64, inline transport and WASM. Browser and server performance may differ.
