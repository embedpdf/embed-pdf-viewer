/**
 * Run from packages/engine/main with EPDF_SYNC_BENCH=1 pnpm exec vitest run test/sync-bench.test.ts.
 * Set NODE_OPTIONS=--expose-gc for retained heap and ArrayBuffer deltas in MiB.
 * EPDF_SYNC_CASE selects one fixture or trace. Times are milliseconds after one warmup.
 */
import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';

import { EngineError, toPageRef, type SyncRecord } from '@embedpdf/engine-core/runtime';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { test } from 'vitest';

import { clientSync, serverSync, refuse } from './helpers/syncHandles';
import { RawAnnotationReader } from '../../services/src/features/annotations/RawAnnotationReader';
import { LocalEngine } from '../src/LocalEngine';
import { pdf, type Objects } from './helpers/miniPdf';
import { encodePng } from '../src/render/PortableImageEncoder';
import { InlineTransport } from '../src/transport/InlineTransport';

function fixture(pages: number, per: number, squares = false) {
  const objects: Objects = {
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [3 0 R] /DA (/Helv 12 Tf 0 g) >> >>',
    3: '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [20 620 200 650] /P 4 0 R /V () >>',
  };
  const kids: string[] = [];
  let next = 4;
  for (let i = 0; i < pages; i++) {
    const index = next++;
    kids.push(`${index} 0 R`);
    const ann = i ? [] : ['3 0 R'];
    for (let j = 0; j < per; j++) {
      const n = next++;
      ann.push(`${n} 0 R`);
      const kind = squares
        ? '/Subtype /Square'
        : '/Subtype /Link /A << /S /URI /URI (https://example.com) >>';
      objects[n] = `<< /Type /Annot ${kind} /Rect [10 10 20 20] /NM (item-${n}) >>`;
    }
    objects[index] =
      `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Annots [${ann.join(' ')}] >>`;
  }
  objects[2] = `<< /Type /Pages /Count ${pages} /Kids [${kids.join(' ')}] >>`;
  return pdf(objects);
}

const fixtures = [
  ['heavy', 1, 0],
  ['links', 2000, 25],
  ['small', 100, 10],
  ['empty', 5000, 0],
  ['files', 1, 0],
  ['paused', 2, 1500],
] as const;
type Mode = 'enabled' | 'off' | 'listener';

test.skipIf(!process.env.EPDF_SYNC_BENCH)(
  'annotation sync on the local engine',
  async () => {
    const rounds = Number(process.env.EPDF_SYNC_ROUNDS ?? 5);
    const selection = process.env.EPDF_SYNC_CASE ?? 'all';
    const modes: Mode[] = ['enabled', 'listener', 'off'];
    assert.ok(Number.isInteger(rounds) && rounds > 0);
    let seq = 0;
    const engine = LocalEngine.fromTransport({
      transport: new InlineTransport(await createPdfRuntime({ prefer: 'wasm' })),
    });
    let reads = 0;
    const read = RawAnnotationReader.prototype.listOne;
    RawAnnotationReader.prototype.listOne = function (...args) {
      reads++;
      return read.apply(this, args);
    };
    const open = (bytes: Uint8Array, mode: Mode) =>
      engine.open(
        { kind: 'bytes', id: 'bench' + ++seq, bytes: bytes.slice() },
        {
          ...(mode === 'off' ? {} : { sync: 'client' as const }),
          scope: ['*'],
          identity: { userId: 'bench' },
        },
      );
    const rect = { x: 50, y: 50, width: 20, height: 20 };
    const used = () => {
      const m = process.memoryUsage();
      return (m.heapUsed + m.arrayBuffers) / 1048576;
    };
    async function run(bytes: Uint8Array, label: string, mode: Mode) {
      const listener = mode === 'listener';
      const heavy = label === 'heavy';
      const ms: Record<string, number> = {};
      const scans: Record<string, number> = {};
      await new Promise((r) => setImmediate(r));
      global.gc?.();
      global.gc?.();
      const baseline = used();
      let peak = 0;
      const time = async <T>(name: string, f: () => PromiseLike<T>) => {
        const before = reads;
        const a = performance.now(),
          ans = await f();
        ms[name] = performance.now() - a;
        scans[name] = reads - before;
        peak = Math.max(peak, used() - baseline);
        return ans;
      };
      const doc = await time('open', () => open(bytes, mode));
      if (listener) clientSync(doc).onChange(() => {});
      const page = toPageRef(4);
      const ann = doc.page(page).annotations;
      if (label === 'paused') {
        try {
          const other = (await doc.pages.list()).pages[1]!.ref;
          await doc.pages.rotate([other], 90);
          await time('afterRotation', async () => {
            for (let i = 0; i < 20; i++) await ann.create({ subtype: 'square', rect });
          });
          assert.equal(scans.afterRotation, 0);
          return { mode, label, listener, ms, scans };
        } finally {
          await doc.close();
        }
      }
      await time('fill', () =>
        doc.forms.setValue({ kind: 'fqn', name: 'name' }, { value: 'hello' }),
      );
      const parent = (
        await time('first', () => ann.create({ subtype: 'text', rect, contents: 'note' }))
      ).annotation.ref;
      let lastOpId = '';
      await time('repeat', async () => {
        for (let i = 0; i < 6; i++)
          lastOpId = (await ann.update(parent, { contents: 'note' + i })).meta.opId;
      });
      ms.repeat /= 6;
      await time('undo', () => doc.apply({ undoOf: lastOpId }));
      if (heavy) {
        await time('many', async () => {
          for (let i = 0; i < 10; i++)
            await doc.apply({
              ops: Array.from({ length: 25 }, (_, j) => ({
                type: 'annotations.create',
                page,
                data: { subtype: 'square', rect, contents: 'many-' + i + '-' + j },
              })),
            });
        });
        let link = parent;
        const png = await encodePng(new Uint8Array(8 * 4 * 4).fill(255), 8, 4);
        const file = new Uint8Array(1024 * 64).fill(1);
        await time('thread', async () => {
          await time('replies', async () => {
            for (let i = 0; i < 20; i++)
              link = (await ann.create({ subtype: 'text', rect, reply: { to: link } })).annotation
                .ref;
          });
          await time('resources', async () => {
            for (let i = 0; i < 2; i++) {
              await ann.create(
                {
                  subtype: 'file-attachment',
                  rect,
                  file: { name: 'shared.bin' },
                  reply: { to: link },
                },
                { resources: { file: file.slice() } },
              );
              await ann.create(
                {
                  subtype: 'stamp',
                  rect: { ...rect, width: 160, height: 80 },
                  name: 'Approved',
                  reply: { to: link },
                },
                { resources: { appearance: png.slice() } },
              );
            }
          });
          const del = await time('remove', () => ann.delete(parent));
          await time('restore', () => doc.apply({ undoOf: del.meta.opId }));
        });
      }
      if (label === 'files') {
        await time('attachments', async () => {
          for (let index = 0; index < 8; index++)
            await ann.create(
              { subtype: 'file-attachment', rect, file: { name: 'example-' + index + '.bin' } },
              { resources: { file: new Uint8Array(256 * 1024).fill(index + 1) } },
            );
        });
      }
      global.gc?.();
      if (global.gc) ms.retained = used() - baseline;
      ms.live = used();
      if (mode !== 'off') {
        const snap = await time('snapshot', () => doc.sync.snapshot());
        assert.equal(snap.records.length, heavy ? 275 : label === 'files' ? 9 : 1);
        const peer = await open(bytes, mode);
        await time('apply', () => peer.sync.apply(snap));
        const restored = await peer.sync.snapshot();
        assert.equal(restored.records.length, snap.records.length);
        assert.deepEqual(restored.resources, snap.resources);
        if (label === 'files') assert.equal(Object.keys(snap.resources).length, 8);
        await peer.close();
      }
      ms.peak = peak;
      await doc.close();
      // A fresh document isolates the first write that must read every page's keys.
      if (label === 'links' || label === 'small' || label === 'empty') {
        const fresh = await open(bytes, mode);
        if (listener) clientSync(fresh).onChange(() => {});
        await time('rotateFirst', () => fresh.pages.rotate([page], 90));
        if (mode !== 'off') {
          await assert.rejects(
            Promise.resolve(fresh.sync.snapshot()),
            (error) => EngineError.is(error) && error.details?.reason === 'needs-new-base',
          );
        }
        await fresh.close();
      }
      return { mode, label, listener, ms, scans };
    }

    // Replay on each checkout. Normalize only fresh IDs and timestamps,
    // retaining revision counters, links, annotation data and resource digests.
    async function trace(mode: Mode) {
      const bytes = fixture(1, 0);
      const a = await open(bytes, mode);
      const b = await open(bytes, mode);
      const page = toPageRef(4);
      const ann = a.page(page).annotations;
      const sent: (readonly SyncRecord[])[] = [];
      if (mode === 'listener')
        clientSync(a).onChange((change) => {
          sent.push(change.records);
        });
      const names = new Map<string, string>();
      async function check(step: string) {
        await new Promise((resolve) => setImmediate(resolve));
        const devices = [];
        for (const doc of [a, b]) {
          const { records, resources } = await doc.sync.snapshot();
          for (const [id, bytes] of Object.entries(resources)) {
            assert.equal(id, 'sha256-' + createHash('sha256').update(bytes).digest('hex'));
          }
          const { annotations } = await doc.page(page).annotations.list();
          devices.push({ records, resources: Object.keys(resources).sort(), annotations });
        }
        const value = JSON.stringify({ mode, step, devices, sent: sent.splice(0) }, (_, v) =>
          typeof v === 'string' && /^(D:)?\d{4}-?\d{2}-?\d{2}(T|\d)/.test(v) ? '<date>' : v,
        );
        console.log(
          value.replace(/[0-9a-f]{8}-(?:[0-9a-f]{4}-){3}[0-9a-f]{12}/gi, (id) => {
            if (!names.has(id)) names.set(id, 'id-' + names.size);
            return names.get(id)!;
          }),
        );
      }
      try {
        const { annotation: parent } = await ann.create({
          subtype: 'text',
          rect,
          contents: 'root',
        });
        await check('create');
        const { annotation: child } = await ann.create({
          subtype: 'text',
          rect,
          contents: 'first',
          reply: { to: parent.ref },
        });
        await check('reply');
        await ann.create(
          {
            subtype: 'file-attachment',
            rect,
            file: { name: 'example.bin' },
            reply: { to: child.ref },
          },
          { resources: { file: new Uint8Array([5, 4, 3]) } },
        );
        await check('attach');
        const before = await a.sync.snapshot();
        await b.sync.apply({ ...before, records: before.records.slice(1) });
        await check('children first');
        await b.sync.apply({ ...before, records: before.records.slice(0, 1), resources: {} });
        await check('parent');
        await b.sync.apply(before);
        await check('duplicate');
        await ann.update(child.ref, { contents: 'edited' });
        await check('update');
        const del = await ann.delete(parent.ref);
        await check('delete');
        await b.sync.apply(await a.sync.snapshot());
        await check('delete at peer');
        const undo = await a.apply({ undoOf: del.meta.opId });
        await check('undo');
        await b.sync.apply(await a.sync.snapshot());
        await check('restore at peer');
        await b.sync.apply(before);
        await check('older replay');
        await a.apply({ undoOf: undo.meta.opId });
        await check('redo');
      } finally {
        await a.close();
        await b.close();
      }
    }

    try {
      if (selection === 'trace') {
        for (const mode of modes) if (mode !== 'off') await trace(mode);
      } else assert.ok(selection === 'all' || fixtures.some(([label]) => label === selection));
      for (const [label, pages, per] of fixtures) {
        if (selection !== 'all' && selection !== label) continue;
        const bytes = fixture(pages, per, label === 'paused');
        for (let round = -1; round < rounds; round++) {
          for (let i = 0; i < modes.length; i++) {
            const mode = modes[(round + i + modes.length) % modes.length]!;
            const result = await run(bytes, label, mode);
            if (round >= 0) console.log(JSON.stringify({ ...result, round }));
          }
        }
      }
    } finally {
      RawAnnotationReader.prototype.listOne = read;
      await engine.destroy();
    }
  },
  300_000,
);

// Each reply fits a transfer. Their combined bytes exceed one transfer.
test.skipIf(!process.env.EPDF_SYNC_BENCH_LIMITS)(
  'deleting and restoring a thread keeps both large attachments',
  async () => {
    const engine = LocalEngine.fromTransport({
      transport: new InlineTransport(await createPdfRuntime({ prefer: 'wasm' })),
    });
    try {
      const doc = await engine.open(
        { kind: 'bytes', id: 'sync-limit', bytes: fixture(1, 0) },
        { sync: 'client' as const, scope: ['*'], identity: { userId: 'bench' } },
      );
      const ann = doc.page(toPageRef(4)).annotations;
      const rect = { x: 50, y: 50, width: 20, height: 20 };
      const { annotation: parent } = await ann.create({ subtype: 'text', rect });
      const children = [];
      for (const byte of [1, 2]) {
        const { annotation } = await ann.create(
          {
            subtype: 'file-attachment',
            rect,
            file: { name: `child-${byte}.bin` },
            reply: { to: parent.ref },
          },
          { resources: { file: new Uint8Array(26 * 1024 * 1024).fill(byte) } },
        );
        children.push(await doc.sync.keyOf(annotation.ref));
      }
      const key = await doc.sync.keyOf(parent.ref);
      assert.ok(key);
      const deleted = await ann.delete(parent.ref);
      assert.equal(await doc.sync.refOf(key), null);
      const checkFiles = async () => {
        const { resources } = await doc.sync.snapshot();
        assert.deepEqual(
          Object.values(resources)
            .map((b) => b[0])
            .sort(),
          [1, 2],
        );
        for (const [id, file] of Object.entries(resources)) {
          assert.equal(file.byteLength, 26 * 1024 * 1024);
          assert.equal(id, 'sha256-' + createHash('sha256').update(file).digest('hex'));
        }
      };
      await checkFiles();
      await doc.apply({ undoOf: deleted.meta.opId });
      assert.ok(await doc.sync.refOf(key));
      for (const child of children) assert.ok(await doc.sync.refOf(child!));
      await checkFiles();
      await doc.close();
    } finally {
      await engine.destroy();
    }
  },
  60_000,
);

// EPDF_SYNC_SERVER_BENCH=1 runs both extremes of the bounded submission queue.
test.skipIf(!process.env.EPDF_SYNC_SERVER_BENCH)(
  'server queue at capacity',
  async () => {
    const engine = LocalEngine.fromTransport({
      transport: new InlineTransport(await createPdfRuntime({ prefer: 'wasm' })),
    });
    const count = 1000;
    const bytes = fixture(1, count, true);
    const retained = () => {
      global.gc?.();
      const m = process.memoryUsage();
      return m.heapUsed + m.arrayBuffers;
    };
    try {
      for (const distinct of [false, true]) {
        const doc = await engine.open(
          { kind: 'bytes', bytes: bytes.slice() },
          { sync: 'server', scope: ['*'], identity: { userId: 'bench' } },
        );
        try {
          const sync = serverSync(doc);
          const page = doc.page(toPageRef(4)).annotations;
          const squares = (await page.list()).annotations.filter((a) => a.subtype === 'square');
          assert.equal(squares.length, count);
          const baseline = retained();
          const started = performance.now();
          const write = (i: number) =>
            page.update(squares[distinct ? i % count : 0]!.ref, { contents: 'edit-' + i });
          for (let i = 0; i < count; i++) await write(i);
          const editMs = performance.now() - started;
          const retainedBytes = retained() - baseline;
          await assert.rejects(write(count), {
            code: 'Conflict',
            details: { reason: 'pending-full', limit: 'submissions', max: count, used: count + 1 },
          });
          const reading = performance.now();
          const pending = await sync.pending();
          const readMs = performance.now() - reading;
          assert.equal(pending.length, count);
          const exportBytes = Buffer.byteLength(JSON.stringify(pending));
          const settling = performance.now();
          for (const entry of pending)
            await sync.answer({ ...refuse(entry), records: entry.change.records, none: [] });
          const settleMs = performance.now() - settling;
          assert.equal((await sync.pending()).length, 0);
          await write(count);
          assert.equal((await sync.pending()).length, 1);
          console.log(
            JSON.stringify({
              distinct,
              editMs,
              readMs,
              settleMs,
              exportBytes,
              retainedBytes: global.gc ? retainedBytes : null,
            }),
          );
        } finally {
          await doc.close();
        }
      }
    } finally {
      await engine.destroy();
    }
  },
  300000,
);
