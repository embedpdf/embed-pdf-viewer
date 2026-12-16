import assert from 'node:assert/strict';
import { pathToFileURL } from 'node:url';
import { resolve } from 'node:path';

const entry = (path) => pathToFileURL(resolve(path)).href;
const { createLocalEngine } = await import(
  process.env.ENGINE_ENTRY
    ? entry(process.env.ENGINE_ENTRY)
    : entry('packages/engine/main/dist/index.js')
);
const { createKernel, clientSync } = await import(
  process.env.CORE_ENTRY ? entry(process.env.CORE_ENTRY) : entry('packages/core/main/dist/index.js')
);

function pdf() {
  const page = '0 1 0 rg 90 400 400 60 re f\n';
  const bodies = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Count 1 /Kids [3 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 600] /Contents 4 0 R /Resources << >> >>',
    '<< /Length ' + page.length + ' >>\nstream\n' + page + 'endstream',
  ];
  let data = '%PDF-1.7\n';
  const offsets = bodies.map((content, i) => {
    const start = data.length;
    data += i + 1 + ' 0 obj\n' + content + '\nendobj\n';
    return String(start).padStart(10, '0') + ' 00000 n \n';
  });
  const start = data.length;
  data +=
    'xref\n0 5\n0000000000 65535 f \n' +
    offsets.join('') +
    'trailer\n<< /Size 5 /Root 1 0 R >>\nstartxref\n' +
    start +
    '\n%%EOF\n';
  return new TextEncoder().encode(data);
}

const author = {
  identity: { userId: 'ana', displayName: 'Ana' },
  namePrefix: 'ana:',
  scope: [
    'doc.annotate.modify',
    'annotations:create:self',
    'annotations:update:self',
    'annotations:delete:self',
  ],
};
const reader = { identity: { userId: 'ben' }, scope: ['*'], sync: 'client' };
const rect = (x) => ({ x, y: 260, width: 100, height: 100 });
const mark = (x, color, contents) => ({
  subtype: 'square',
  rect: rect(x),
  interiorColor: color,
  contents,
});
const file = () => ({ kind: 'bytes', bytes: pdf() });
// Fixture only. Every record has the same author and base and carries no files.
const batch = (changes) => ({
  base: changes[0].base,
  records: changes.flatMap((c) => c.records),
  resources: {},
});
const times = (n, fn) => Array.from({ length: n }, (_, i) => fn(i));

async function probe(prefer) {
  const engine = createLocalEngine({ runtime: { prefer } });
  try {
    const source = await engine.open(file(), {
      sync: 'client',
      scope: ['*'],
      identity: author.identity,
      annotationNamePrefix: author.namePrefix,
    });
    const page = (await source.pages.list()).pages[0].ref;
    const writes = [];
    source.sync.onChange((c) => {
      writes.push(c);
    });
    const notes = source.page(page).annotations;
    const { annotation } = await notes.create(mark(100, '#ff00ff', 'first'));
    await notes.update(annotation.ref, { rect: rect(320), contents: 'second' });
    await notes.delete(annotation.ref);
    await notes.create(mark(200, '#ff5500', 'kept'));
    assert.equal(writes.length, 4);
    await source.close();

    let release, done;
    const blocked = new Promise((r) => {
      release = r;
    });
    const applied = new Promise((r) => {
      done = r;
    });
    const flow = [];
    const kernel = createKernel({ plugins: [], engine });
    await kernel.start();
    kernel.documents.onOpened(() => flow.push('opened'));
    // Release even if a future version starts awaiting an ordinary async callback.
    const timer = setTimeout(() => release(), 3000);
    try {
      await kernel.documents.open(
        { ...file(), id: 'A' },
        {
          ...reader,
          sync: clientSync(async ({ sync }) => {
            flow.push('connect');
            await blocked;
            await sync.apply(writes[3], { author });
            flow.push('applied');
            done();
            return () => {
              flow.push('cleanup');
            };
          }),
        },
      );
      flow.push(kernel.documents.get('A').status);
      release();
      await applied;
      await kernel.documents.close('A');
    } finally {
      clearTimeout(timer);
      release();
      await kernel.destroy();
    }
    assert.deepEqual(flow, ['connect', 'opened', 'ready', 'applied', 'cleanup']);
    console.log(prefer, 'async connect', flow.join(' → '));

    async function run(rows, who = author) {
      const doc = await engine.open(file(), reader);
      let events = 0;
      const off = doc.events.subscribe((e) => {
        if (e.type.startsWith('annotations.')) events++;
      });
      const drops = [];
      const start = performance.now();
      for (const row of rows) {
        const result = await doc.sync.apply(row, { author: who });
        drops.push(...result.dropped.map((d) => d.reason));
      }
      const ms = +(performance.now() - start).toFixed(1);
      const shown = (await doc.page(page).annotations.list()).annotations.map((a) => a.contents);
      const snapshot = await doc.sync.snapshot();
      off();
      await doc.close();
      return { ms, events, drops, shown, snapshot };
    }
    const limited = {
      ...author,
      scope: [
        'doc.annotate.modify',
        'annotations:create:self',
        'annotations:update:createdBy=nobody',
        'annotations:delete:self',
      ],
    };
    const pair = writes.slice(0, 2);
    // A later update treated as a first create bypasses the update filter.
    for (const [name, rows] of [
      ['individual', pair],
      ['together', [batch(pair)]],
      ['latest only', [writes[1]]],
    ]) {
      const { shown, drops } = await run(rows, limited);
      assert.deepEqual(shown, name === 'latest only' ? ['second'] : ['first']);
      assert.deepEqual(drops, name === 'latest only' ? [] : ['permission-denied']);
      console.log(prefer, 'restricted', name, JSON.stringify({ shown, drops }));
    }

    for (const n of [100, 1000]) {
      const changes = [
        writes[0],
        ...times(n - 3, (i) => ({
          ...writes[1],
          opId: 'move-' + i,
          records: [
            {
              ...writes[1].records[0],
              rev: { ...writes[1].records[0].rev, n: i + 2 },
              data: { ...writes[1].records[0].data, rect: rect(80 + (i % 300)) },
            },
          ],
        })),
        {
          ...writes[2],
          records: [{ ...writes[2].records[0], rev: { ...writes[2].records[0].rev, n: n - 1 } }],
        },
        writes[3],
      ];
      // A hand-picked reference for this fixture, unsafe for arbitrary histories.
      const last = changes.slice(-2);
      let reference;
      for (const [name, rows] of [
        ['individual', changes],
        ['together', [batch(changes)]],
        ['known final', [batch(last)]],
      ]) {
        const { ms, events, drops, shown, snapshot } = await run(rows);
        assert.deepEqual(drops, []);
        assert.deepEqual(shown, ['kept']);
        if (reference) assert.deepEqual(snapshot, reference);
        else reference = snapshot;
        console.log(prefer, n, name, ms + 'ms', events + ' events');
      }
    }
    return { pdf: Array.from(pdf()), writes, author };
  } finally {
    await engine.destroy();
  }
}
for (const runtime of ['wasm', 'native']) {
  const fixture = await probe(runtime);
  if (process.env.FIXTURE && runtime === 'wasm') {
    const { writeFile } = await import('node:fs/promises');
    await writeFile(process.env.FIXTURE, JSON.stringify(fixture));
  }
}
