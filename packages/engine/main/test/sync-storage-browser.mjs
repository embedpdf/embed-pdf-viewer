// Run after building the engine with Node 22. Uses the workspace's browser test dependency.
// CHROMIUM_PATH=/path/to/chromium node test/sync-storage-browser.mjs
// Add EPDF_RECOVERY_BENCH=queue, shared, history, waiting or large to time one IndexedDB reopen.
import assert from 'node:assert/strict';
import { once } from 'node:events';
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { createRequire } from 'node:module';
import { build } from 'esbuild';

const main = new URL('../', import.meta.url);
const require = createRequire(new URL('../../viewer/main/package.json', main));
const { chromium } = require('playwright-core');
const bundle = await build({
  entryPoints: [new URL('dist/index.js', main).pathname],
  platform: 'browser',
  format: 'esm',
  bundle: true,
  write: false,
  logLevel: 'error',
  target: 'es2022',
});
const conformance = await build({
  stdin: {
    contents: "export { runSyncStorageConformance } from '@embedpdf/engine-core/conformance'",
    resolveDir: main.pathname,
  },
  platform: 'browser',
  format: 'esm',
  bundle: true,
  write: false,
  logLevel: 'error',
  target: 'es2022',
});
const routes = new Map([
  ['/conformance.js', ['text/javascript', conformance.outputFiles[0].contents]],
  ['/', ['text/html', '<!doctype html>']],
  ['/engine.js', ['text/javascript', bundle.outputFiles[0].contents]],
  ['/worker.js', ['text/javascript', await readFile(new URL('workers/embedpdf-worker.js', main))]],
  [
    '/embedpdf.wasm',
    ['application/wasm', await readFile(new URL('../runtime/npm/wasm32/lib/embedpdf.wasm', main))],
  ],
  [
    '/base.pdf',
    ['application/pdf', await readFile(new URL('test/fixtures/hello_world.pdf', main))],
  ],
]);
const scenario = process.env.EPDF_RECOVERY_BENCH;
if (scenario) {
  const workload = await build({
    entryPoints: [new URL('test/helpers/recoveryWorkload.ts', main).pathname],
    format: 'esm',
    bundle: true,
    write: false,
  });
  routes.set('/workload.js', ['text/javascript', workload.outputFiles[0].contents]);
}
const server = createServer((req, res) => {
  const file = routes.get(req.url);
  if (!file) return res.writeHead(404).end();
  res.writeHead(200, { 'Content-Type': file[0] });
  res.end(file[1]);
});
server.listen(0, '127.0.0.1');
await once(server, 'listening');

let browser;
try {
  browser = await chromium.launch({ headless: true, executablePath: process.env.CHROMIUM_PATH });
  const context = await browser.newContext();
  async function tab() {
    const page = await context.newPage();
    await page.goto('http://127.0.0.1:' + server.address().port);
    await page.evaluate(async () => {
      const { createLocalEngineWithWorker, indexedDBSyncStorage } = await import('/engine.js');
      const engine = createLocalEngineWithWorker({
        worker: new Worker('/worker.js', { type: 'module' }),
        wasmUrl: location.origin + '/embedpdf.wasm',
      });
      const bytes = await (await fetch('/base.pdf')).arrayBuffer();
      window.openPDF = (bytes) => engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
      window.openCopy = (id, syncStorage, scope = ['*']) =>
        engine.open(
          { kind: 'bytes', bytes: bytes.slice(0), id },
          { sync: 'server', identity: { userId: 'ann' }, scope, syncStorage },
        );
      window.store = (userId = 'ann', documentId = 'doc', requireExisting = false) =>
        indexedDBSyncStorage({ workspaceId: 'room', userId, documentId, requireExisting });
      window.storage = store();
      window.openDoc = async (syncStorage = storage, scope = ['*']) => {
        try {
          window.doc = await openCopy('copy', syncStorage, scope);
          window.base = (await doc.sync.snapshot()).base;
          window.notes = doc.page((await doc.pages.list()).pages[0].ref).annotations;
          return doc.sync.recovery.state;
        } catch (error) {
          return error.details?.reason ?? error.code;
        }
      };
    });
    return page;
  }
  const a = await tab(),
    b = await tab();
  // Reacquiring in the same turn must wait for the browser to finish releasing
  // our lock, even through a different adapter bound to the same slot.
  await a.evaluate(async () => {
    const scope = { userId: 'ann', base: { sha256: 'a'.repeat(64), sizeBytes: 2048 } };
    const signal = new AbortController().signal;
    for (let i = 0; i < 3; i++) {
      const session = await store('ann', 'handoff').acquire(scope, signal);
      if (!session) throw new Error('immediate reacquisition lost the released slot');
      session.release();
    }
  });
  // Close the live connection between edits. The next write must reconnect
  // under the original claim, and the second tab must still be locked out.
  await a.evaluate(() => {
    const original = IDBFactory.prototype.open;
    IDBFactory.prototype.open = function (...args) {
      const request = original.apply(this, args);
      if (args[0] === 'embedpdf-sync') {
        request.addEventListener('success', () => {
          window.editorConnection = request.result;
          IDBFactory.prototype.open = original;
        });
      }
      return request;
    };
  });
  assert.equal(await a.evaluate(() => openDoc()), 'active');
  assert.equal(await b.evaluate(() => openDoc()), 'storage-busy');
  const first = await a.evaluate(async () => {
    const rect = { x: 22, y: 33, width: 84, height: 55 };
    const one = await notes.create({ subtype: 'square', rect, contents: 'first' });
    editorConnection.close();
    await notes.create({ subtype: 'square', rect, contents: 'second' });
    await notes.update(one.annotation.ref, { contents: 'updated' });
    await notes.create(
      {
        subtype: 'file-attachment',
        rect: { x: 120, y: 130, width: 20, height: 20 },
        file: { name: 'one.bin' },
      },
      { resources: { file: new Uint8Array([5, 4, 3]) } },
    );
    return {
      base,
      ids: (await doc.sync.pending()).map((item) => item.submissionId),
      generation: await storage.inspect(base),
    };
  });
  assert.equal(first.ids.length, 4);
  assert.equal(await b.evaluate(() => openDoc()), 'storage-busy');
  assert.equal(
    await b.evaluate(
      ({ base, generation }) => storage.discard(base, generation).catch((e) => e.details.reason),
      first,
    ),
    'storage-busy',
  );
  assert.deepEqual(
    await b.evaluate(
      async (base) => [await store('bob').inspect(base), await store('ann', 'other').inspect(base)],
      first.base,
    ),
    [null, null],
  );
  // Losing a tab must release its lock without an explicit document close.
  await a.close();
  // Chromium can report the tab closed before it releases the only lock on this origin.
  await b.evaluate(async () => {
    const deadline = AbortSignal.timeout(5000);
    while ((await navigator.locks.query()).held.length) {
      deadline.throwIfAborted();
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
  });
  assert.equal(await b.evaluate(() => openDoc(storage, ['doc.open'])), 'Forbidden');
  assert.equal(await b.evaluate((base) => storage.inspect(base), first.base), first.generation);
  assert.equal(await b.evaluate(() => openDoc()), 'active');
  const restored = await b.evaluate(async () => {
    const pending = await doc.sync.pending();
    return {
      ids: pending.map((item) => item.submissionId),
      bytes: Array.from(Object.values(pending[3].change.resources)[0]),
      texts: (await notes.list()).annotations
        .filter((a) => a.subtype === 'square')
        .map((a) => a.contents),
    };
  });
  assert.deepEqual(restored, { ids: first.ids, bytes: [5, 4, 3], texts: ['updated', 'second'] });
  const next = await b.evaluate(async () => {
    const pending = await doc.sync.pending();
    for (const entry of pending) {
      await doc.sync.answer({
        format: 'embedpdf/sync-answer',
        version: 1,
        base,
        submissionId: entry.submissionId,
        records: entry.change.records,
        resources: {},
        none: [],
      });
    }
    await doc.close();
    return storage.inspect(base);
  });
  assert.notEqual(first.generation, next);
  // A later deployment upgrades this slot. An older client must leave even its owner untouched.
  const replaceVersion = (version) =>
    b.evaluate(async (version) => {
      const db = await new Promise((resolve, reject) => {
        const req = indexedDB.open('embedpdf-sync');
        req.onerror = () => reject(req.error);
        req.onsuccess = () => resolve(req.result);
      });
      try {
        return await new Promise((resolve, reject) => {
          const tx = db.transaction('headers', 'readwrite');
          const req = tx.objectStore('headers').openCursor();
          let prior;
          req.onsuccess = () => {
            const cursor = req.result;
            prior = cursor.value;
            cursor.update({ ...prior, version });
          };
          tx.oncomplete = () => resolve(prior);
          tx.onabort = () => reject(tx.error);
        });
      } finally {
        db.close();
      }
    }, version);
  const old = await replaceVersion(2);
  assert.equal(await b.evaluate(() => openDoc()), 'unsupported-version');
  assert.deepEqual(await replaceVersion(null), { ...old, version: 2 });
  assert.equal(await b.evaluate(() => openDoc()), 'invalid-checkpoint');
  assert.deepEqual(await replaceVersion(1), { ...old, version: null });
  assert.equal(
    await b.evaluate((generation) => storage.discard(base, generation), first.generation),
    false,
  );
  assert.equal(await b.evaluate(() => openDoc()), 'active');
  assert.deepEqual(
    await b.evaluate(async () => [
      (await doc.sync.pending()).length,
      (await notes.list()).annotations.length,
    ]),
    [0, 3],
  );
  const current = await b.evaluate(async () => {
    await doc.close();
    return storage.inspect(base);
  });
  assert.equal(await b.evaluate((generation) => storage.discard(base, generation), current), true);
  assert.equal(await b.evaluate(() => storage.inspect(base)), null);
  assert.equal(await b.evaluate(() => openDoc(store('ann', 'doc', true))), 'missing-checkpoint');
  console.log(
    'Verified two tabs, abrupt close, denied access, ordered annotations, attachment, settlement and conditional discard in Chromium',
    browser.version(),
  );

  // Fail the checkpoint after a worker edit. The copy must keep the title too.
  const recovered = await b.evaluate(async () => {
    const device = store('ann', 'recovery-copy');
    let refuse = true;
    const editor = await openCopy('editor', {
      ...device,
      async acquire(...args) {
        const session = await device.acquire(...args);
        return {
          ...session,
          async commit(batch, signal) {
            if (refuse && batch.changes) return 'aborted';
            return session.commit(batch, signal);
          },
        };
      },
    });
    const firstPage = async (pdf) => pdf.page((await pdf.pages.list()).pages[0].ref);
    await editor.metadata.update({ title: 'Offline title' });
    const outcome = await (
      await firstPage(editor)
    ).annotations
      .create({
        subtype: 'square',
        contents: 'local',
        rect: { x: 22, y: 33, width: 84, height: 55 },
      })
      .catch((error) => error.details.outcome);
    const ordinary = await editor.download().catch((error) => error.details.reason);
    const { recovery } = editor.sync;
    const pdf = await openPDF(await recovery.downloadCopy());
    const title = (await pdf.metadata.get()).title;
    const texts = (await (await firstPage(pdf)).annotations.list()).annotations.map(
      (a) => a.contents,
    );
    await pdf.close();
    refuse = false;
    await recovery.retry();
    await editor.close();
    const restored = await openCopy('editor', device);
    const pending = (await restored.sync.pending()).length;
    const copiedTitle = (await restored.metadata.get()).title === title;
    await restored.close();
    return { outcome, ordinary, title, texts, pending, copiedTitle };
  });
  assert.deepEqual(recovered, {
    outcome: 'aborted',
    ordinary: 'recovery-required',
    title: 'Offline title',
    texts: ['local'],
    pending: 1,
    copiedTitle: false,
  });
  console.log('Verified a separate PDF copy and a late IndexedDB retry in the browser worker');

  // Use the public adapter contract in the browser, then compare the results
  // with Node's assertions. Run after the single-document header checks above.
  const checks = await b.evaluate(async () => {
    const { runSyncStorageConformance } = await import('/conformance.js');
    const tests = [],
      checks = [];
    let current;
    runSyncStorageConformance(
      {
        describe: (_, run) => run(),
        test: (name, run) => tests.push({ name, run }),
        expect: (actual) => ({
          toBe: (expected) => checks.push([current, 'equal', actual, expected]),
          toBeNull: () => checks.push([current, 'equal', actual, null]),
          toEqual: (expected) => checks.push([current, 'deepEqual', actual, expected]),
          toMatchObject: (expected) =>
            checks.push([current, 'partialDeepStrictEqual', actual, expected]),
        }),
      },
      {
        label: 'IndexedDB',
        makeStorage: (id, userId) => store(userId, 'conformance-' + id),
      },
    );
    for (const { name, run } of tests) {
      current = name;
      await run();
    }
    return checks;
  });
  assert.ok(checks.length > 0, 'expected IndexedDB conformance assertions');
  for (const [name, method, actual, expected] of checks) {
    assert[method](actual, expected, name);
  }
  console.log('Verified', checks.length, 'IndexedDB storage assertions');

  if (scenario) {
    const result = await b.evaluate(async (scenario) => {
      const { populate, verifyWaiting } = await import('/workload.js');
      const seed = await openCopy('seed');
      const first = await openCopy('editor', storage);
      const start = performance.now();
      const expected = await populate(scenario, first, seed);
      const writeMs = performance.now() - start;
      const ids = (await first.sync.pending()).map((item) => item.submissionId);
      await first.close();

      // Sample how long the same worker takes to serve another document during restore.
      let opening = true,
        longestReadMs = 0;
      const sampling = (async () => {
        while (opening) {
          const before = performance.now();
          await seed.pages.list();
          longestReadMs = Math.max(longestReadMs, performance.now() - before);
          await new Promise((resolve) => setTimeout(resolve, 25));
        }
      })();
      const before = performance.now();
      const restored = await openCopy('editor', store('ann', 'doc', true)).finally(() => {
        opening = false;
      });
      const reopenMs = performance.now() - before;
      await sampling;
      const reading = performance.now();
      const pending = await restored.sync.pending();
      const pendingMs = performance.now() - reading;
      const page = (await restored.pages.list()).pages[0].ref;
      const visible = (await restored.page(page).annotations.list()).annotations.length;
      if (scenario === 'waiting') await verifyWaiting(restored);
      await restored.close();
      await seed.close();
      return {
        expected,
        visible,
        ids,
        restoredIds: pending.map((item) => item.submissionId),
        writeMs,
        reopenMs,
        pendingMs,
        longestReadMs,
      };
    }, scenario);
    const { expected, visible, ids, restoredIds, ...timings } = result;
    assert.equal(visible, expected.visible);
    assert.equal(ids.length, expected.pending);
    assert.deepEqual(restoredIds, ids);
    console.log('IndexedDB', scenario, JSON.stringify(timings));
  }
} finally {
  await browser?.close();
  server.closeAllConnections();
  server.close();
}
