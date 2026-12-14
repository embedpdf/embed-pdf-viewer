/**
 * Run one case per process in packages/engine/main after building the engine.
 * NODE_OPTIONS=--expose-gc EPDF_RECOVERY_BENCH=queue pnpm exec vitest run test/sync-recovery-bench.test.ts
 * Select queue, shared, history or large. Set EPDF_RUNTIME=native for the native runtime.
 */
import assert from 'node:assert/strict';
import { readFile } from 'node:fs/promises';
import { serialize } from 'node:v8';
import { test } from 'vitest';

import { createLocalEngine, type SyncStorage } from '../src/index';
import { populate } from './helpers/recoveryWorkload';
import { CheckpointRows } from './helpers/CheckpointRows';
import { serverSync } from './helpers/syncHandles';

const scenario = process.env.EPDF_RECOVERY_BENCH;
const prefer = process.env.EPDF_RUNTIME === 'native' ? 'native' : 'wasm';
const MiB = 1024 * 1024;
const now = () => performance.now();

function memory() {
  global.gc?.();
  const { heapUsed, arrayBuffers, rss } = process.memoryUsage();
  return { retained: heapUsed + arrayBuffers, rss, peak: process.resourceUsage().maxRSS * 1024 };
}

/** One sequential writer. Measure detached batches at the adapter, excluding any database overhead. */
function measuredStorage() {
  const rows = new CheckpointRows();
  const writes: number[] = [];
  let resourceBytes = 0;
  let generation: string | null = null;
  let loadMs = 0;
  const storage: SyncStorage = {
    async acquire({ base, userId }) {
      return {
        async load() {
          if (!generation) return null;
          const start = now();
          const checkpoint = rows.read({
            format: 'embedpdf/sync-checkpoint',
            version: 1,
            generation,
            base,
            userId,
          });
          loadMs = now() - start;
          return checkpoint;
        },
        async commit(batch) {
          assert.equal(batch.expected, generation);
          if (batch.changes) {
            writes.push(serialize(batch).byteLength);
            for (const data of Object.values(batch.changes.resources))
              resourceBytes += data.byteLength;
            rows.commit(batch.changes);
            rows.changes.length = 0;
          }
          generation = batch.generation;
          return 'stored';
        },
        release() {},
      };
    },
  };
  return { storage, rows, writes, stats: () => ({ resourceBytes, loadMs }) };
}

test.skipIf(!scenario)(
  'offline recovery at scale',
  async () => {
    const bytes = new Uint8Array(
      await readFile(new URL('./fixtures/hello_world.pdf', import.meta.url)),
    );
    const engine = createLocalEngine({ runtime: { prefer } });
    const { storage, rows, writes, stats } = measuredStorage();
    const open = (id: string, syncStorage?: SyncStorage) =>
      engine.open(
        { kind: 'bytes', id, bytes: bytes.slice() },
        {
          identity: { userId: 'ann' },
          scope: ['*'],
          sync: 'server',
          syncStorage,
        },
      );
    try {
      const seed = await open('seed');
      const doc = await open('editor', storage);
      const baseline = memory();
      const start = now();
      const expected = await populate(scenario!, doc, seed);
      const writeMs = now() - start;
      assert.equal(rows.pending.size, expected.pending);
      assert.equal(stats().resourceBytes, expected.resourceBytes);
      const ids = [...rows.pending.keys()];
      await doc.close();
      await seed.close();
      const closed = memory();
      const opening = now();
      const restored = await open('editor', storage);
      const reopenMs = now() - opening;
      const opened = memory();
      const reading = now();
      const pending = await serverSync(restored).pending();
      const pendingMs = now() - reading;
      assert.deepEqual(
        pending.map((item) => item.submissionId),
        ids,
      );
      if (scenario === 'shared')
        for (const item of pending)
          assert.equal(Object.values(item.change.resources)[0]!.byteLength, MiB);
      const page = (await restored.pages.list()).pages[0]!.ref;
      const notes = restored.page(page).annotations;
      const listing = now();
      const { annotations } = await notes.list();
      const listMs = now() - listing;
      assert.equal(annotations.length, expected.visible);
      if (scenario === 'queue') {
        assert.equal(annotations[0]!.contents, '999');
        await assert.rejects(notes.update(annotations[0]!.ref, { contents: 'overflow' }), {
          code: 'Conflict',
          details: { reason: 'pending-full', limit: 'submissions', max: 1000, used: 1001 },
        });
      }
      const statsBeforeEdit = {
        batches: writes.length,
        first: writes[0],
        last: writes.at(-1),
        total: writes.reduce((sum, n) => sum + n, 0),
      };
      if (scenario === 'history')
        await notes.update(annotations[0]!.ref, { contents: 'after reopen' });
      console.log(
        'recovery',
        JSON.stringify({
          scenario,
          prefer,
          writeMs,
          ...stats(),
          reopenMs,
          pendingMs,
          listMs,
          ...statsBeforeEdit,
          singleEdit: scenario === 'history' ? writes.at(-1) : undefined,
          baseline,
          closed,
          opened,
          gc: Boolean(global.gc),
        }),
      );
      await restored.close();
    } finally {
      await engine.destroy();
    }
  },
  180_000,
);
