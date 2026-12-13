// Run from packages/engine/main/scripts. See sync-state.md for both checkouts.
// One warmup per mode. Each JSON line describes one measured run.
// Time in milliseconds, memory in MiB of JS heap and ArrayBuffers.

import assert from 'node:assert/strict';
import { createHash } from 'node:crypto';
import { LocalEngine } from '../src/LocalEngine.ts';
import { InlineTransport } from '../src/transport/InlineTransport.ts';
import { createPdfRuntime } from '@embedpdf/engine-runtime';
import { encodePng } from '../src/render/PortableImageEncoder.ts';
import { RawAnnotationReader } from '../../services/src/features/annotations/RawAnnotationReader.ts';

let reads = 0;
const read = RawAnnotationReader.prototype.listOne;
RawAnnotationReader.prototype.listOne = function (...args) {
  reads++;
  return read.apply(this, args);
};
const rounds = Number(process.argv[2] ?? 5);
const selection = process.argv[3] ?? 'all';
const modes = (process.argv[4] ?? 'enabled,listener').split(',');
assert.ok(global.gc, 'Use --expose-gc');
assert.ok(Number.isInteger(rounds) && rounds > 0);
assert.ok(modes.every((mode) => ['enabled', 'off', 'listener'].includes(mode)));

function fixture(pages, per) {
  const objs = [
    null,
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [3 0 R] /DA (/Helv 12 Tf 0 g) >> >>',
    null,
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /Rect [20 620 200 650] /P 4 0 R /V () >>',
  ];
  const kids = [];
  for (let i = 0; i < pages; i++) {
    const index = objs.length;
    kids.push(index + ' 0 R');
    objs.push(null);
    const ann = i ? [] : ['3 0 R'];
    for (let j = 0; j < per; j++) {
      ann.push(objs.length + ' 0 R');
      objs.push(
        '<< /Type /Annot /Subtype /Link /Rect [10 10 20 20] /NM (link-' +
          i +
          '-' +
          j +
          ') /A << /S /URI /URI (https://example.com) >> >>',
      );
    }
    objs[index] =
      '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Resources << >> /Annots [' +
      ann.join(' ') +
      '] >>';
  }
  objs[2] = '<< /Type /Pages /Count ' + pages + ' /Kids [' + kids.join(' ') + '] >>';
  let pdf = '%PDF-1.7\n',
    xref = 'xref\n0 ' + objs.length + '\n0000000000 65535 f \n';
  for (let i = 1; i < objs.length; i++) {
    xref += String(pdf.length).padStart(10, '0') + ' 00000 n \n';
    pdf += i + ' 0 obj\n' + objs[i] + '\nendobj\n';
  }
  return new TextEncoder().encode(
    pdf +
      xref +
      'trailer\n<< /Size ' +
      objs.length +
      ' /Root 1 0 R >>\nstartxref\n' +
      pdf.length +
      '\n%%EOF\n',
  );
}
let seq = 0;
const engine = LocalEngine.fromTransport({
  transport: new InlineTransport(await createPdfRuntime({ prefer: 'wasm' })),
});
const open = (bytes, mode) =>
  engine.open(
    { kind: 'bytes', id: 'bench' + ++seq, bytes: bytes.slice() },
    { ...(mode === 'off' ? {} : { sync: true }), scope: ['*'], identity: { userId: 'bench' } },
  );
const rect = { x: 50, y: 50, width: 20, height: 20 };
const used = () => {
  const m = process.memoryUsage();
  return (m.heapUsed + m.arrayBuffers) / 1048576;
};
async function run(bytes, label, mode) {
  const listener = mode === 'listener';
  const heavy = label === 'heavy';
  const ms = {};
  const scans = {};
  await new Promise((r) => setImmediate(r));
  global.gc();
  global.gc();
  const baseline = used();
  let peak = 0;
  const time = async (name, f) => {
    const before = reads;
    const a = performance.now(),
      ans = await f();
    ms[name] = performance.now() - a;
    scans[name] = reads - before;
    peak = Math.max(peak, used() - baseline);
    return ans;
  };
  const doc = await time('open', () => open(bytes, mode));
  if (listener) doc.sync.onChange(() => {});
  const page = { kind: 'objectNumber', objectNumber: 4 };
  const ann = doc.page(page).annotations;
  await time('fill', () => doc.forms.setValue({ kind: 'fqn', name: 'name' }, { value: 'hello' }));
  const parent = (
    await time('first', () => ann.create({ subtype: 'text', rect, contents: 'note' }))
  ).annotation.ref;
  let change;
  await time('repeat', async () => {
    for (let i = 0; i < 6; i++) change = await ann.update(parent, { contents: 'note' + i });
  });
  ms.repeat /= 6;
  await time('undo', () => doc.apply({ undoOf: change.meta.opId }));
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
          link = (await ann.create({ subtype: 'text', rect, reply: { to: link } })).annotation.ref;
      });
      await time('resources', async () => {
        for (let i = 0; i < 2; i++) {
          await ann.create(
            { subtype: 'file-attachment', rect, file: { name: 'shared.bin' }, reply: { to: link } },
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
  global.gc();
  ms.retained = used() - baseline;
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
    if (listener) fresh.sync.onChange(() => {});
    await time('rotateFirst', () => fresh.pages.rotate([page], 90));
    if (mode !== 'off') {
      await assert.rejects(
        Promise.resolve(fresh.sync.snapshot()),
        (error) => error.details?.reason === 'needs-new-base',
      );
    }
    await fresh.close();
  }
  return { mode, label, listener, ms, scans };
}

// Replay on each checkout. Normalize only fresh IDs and timestamps,
// retaining revision counters, links, annotation data and resource digests.
async function trace(mode) {
  const bytes = fixture(1, 0);
  const a = await open(bytes, mode);
  const b = await open(bytes, mode);
  const page = { kind: 'objectNumber', objectNumber: 4 };
  const ann = a.page(page).annotations;
  const sent = [];
  if (mode === 'listener') a.sync.onChange((change) => sent.push(change.records));
  const names = new Map();
  async function check(step) {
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
        return names.get(id);
      }),
    );
  }
  try {
    const { annotation: parent } = await ann.create({ subtype: 'text', rect, contents: 'root' });
    await check('create');
    const { annotation: child } = await ann.create({
      subtype: 'text',
      rect,
      contents: 'first',
      reply: { to: parent.ref },
    });
    await check('reply');
    await ann.create(
      { subtype: 'file-attachment', rect, file: { name: 'example.bin' }, reply: { to: child.ref } },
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

const fixtures = [
  ['heavy', 1, 0],
  ['links', 2000, 25],
  ['small', 100, 10],
  ['empty', 5000, 0],
  ['files', 1, 0],
];
try {
  if (selection === 'trace') {
    for (const mode of modes) await trace(mode);
  } else assert.ok(selection === 'all' || fixtures.some(([label]) => label === selection));
  for (const [label, pages, per] of fixtures) {
    if (selection !== 'all' && selection !== label) continue;
    const bytes = fixture(pages, per);
    for (let round = -1; round < rounds; round++) {
      for (let i = 0; i < modes.length; i++) {
        const mode = modes[(round + i + modes.length) % modes.length];
        const result = await run(bytes, label, mode);
        if (round >= 0) console.log(JSON.stringify({ ...result, round }));
      }
    }
  }
} finally {
  RawAnnotationReader.prototype.listOne = read;
  await engine.destroy();
}
