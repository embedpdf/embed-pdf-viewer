#!/usr/bin/env node
/**
 * The bundler matrix runner. For each app under apps/: production build,
 * serve the output statically under the strict Content-Security-Policy, open
 * it headless, wait for the probe, record what happened — result, timings,
 * which origins were contacted, every policy violation, what was emitted
 * (JS / wasm bytes). Prints a markdown table and writes results.json.
 *
 * A dev row (a variant with `dev`) runs the app's dev server instead, on a
 * copy of the app installed from packs of the packages (see dev-server.mjs).
 *
 * Exits non-zero when a row is not what its `matrix.json` entry says it is
 * (see verdict.mjs): every row has to pass, except one whose entry gives
 * `failsByDesign`.
 *
 *   node run.mjs                 # every app
 *   node run.mjs --only vite,angular
 *   node run.mjs --script matrix:build:assets --only angular   # a variant
 */
import { spawnSync } from 'node:child_process';
import { createHash } from 'node:crypto';
import { existsSync, readFileSync, readdirSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { policyText, publishedPolicy, withSources } from '@embedpdf/tooling-strict-policy';
import { chromium } from 'playwright-core';
import { createPacker, installFromPacks, startDevServer } from './dev-server.mjs';
import { nativePackage } from './native-package.mjs';
import { serve } from './serve.mjs';
import { resultCell, unexpected } from './verdict.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const args = process.argv.slice(2);
const only = args.includes('--only') ? args[args.indexOf('--only') + 1].split(',') : null;
const script = args.includes('--script') ? args[args.indexOf('--script') + 1] : 'matrix:build';
// `--only` matches app directory names and variant names.

function walk(dir) {
  return readdirSync(dir, { withFileTypes: true }).flatMap((e) =>
    e.isDirectory() ? walk(join(dir, e.name)) : [join(dir, e.name)],
  );
}

/**
 * The policy on docs/content/viewer/concepts/security.mdx, Trusted Types enforced, with what the
 * app itself needs beside it. From its `matrix.json`: `workerSrc`, `'self'` where the bundler
 * emits the engine's worker files and `'self' blob:` where the build starts them from blob: URLs
 * (the portable engine); `trustedTypes`, the bundler's own policies; `enforceTrustedTypes: false`
 * for a bundler whose runtime sets `script.src` without any policy. `scriptHashes` allow the
 * inline scripts the build wrote into its HTML.
 */
function strictPolicy({
  workerSrc,
  trustedTypes = [],
  enforceTrustedTypes = true,
  scriptHashes = [],
}) {
  const policy = withSources(publishedPolicy(), {
    'script-src': scriptHashes,
    'worker-src': workerSrc.split(' '),
    'trusted-types': trustedTypes,
  });
  if (!enforceTrustedTypes) delete policy['require-trusted-types-for'];
  return policyText(policy);
}

/**
 * The `'sha256-…'` sources of the inline scripts in the build's `index.html` (an import map, a
 * framework's bootstrap), as a static host with a strict policy lists them. A script added
 * while the page runs matches none of them.
 */
function inlineScriptHashes(dist) {
  const index = join(dist, 'index.html');
  if (!existsSync(index)) return [];
  const html = readFileSync(index, 'utf8');
  return [...html.matchAll(/<script\b([^>]*)>([\s\S]*?)<\/script>/gi)]
    .filter(([, attributes]) => !/(?:^|\s)src\s*=/i.test(attributes))
    .map(([, , body]) => `'sha256-${createHash('sha256').update(body).digest('base64')}'`);
}

async function launch() {
  const opts = { args: ['--disable-features=LocalNetworkAccessChecks'] };
  try {
    return await chromium.launch(opts);
  } catch {
    return chromium.launch({ ...opts, channel: 'chrome' });
  }
}

function emitted(dir) {
  const files = walk(dir);
  const sum = (pred) => files.filter(pred).reduce((n, f) => n + statSync(f).size, 0);
  return {
    js: sum((f) => /\.m?js$/.test(f)),
    wasm: sum((f) => f.endsWith('.wasm')),
    total: sum(() => true),
    files: files.length,
  };
}

/**
 * Builds the app for production and serves the output under the strict policy. Fills in the
 * row's build, sizes and policy; returns null when the build fails.
 */
async function serveBuild({ dir, meta, script, csp }, row) {
  // Sizes are measured on the output directory: start it empty.
  rmSync(resolve(dir, meta.dist), { recursive: true, force: true });
  const t0 = Date.now();
  const build = spawnSync('pnpm', ['run', script], {
    cwd: dir,
    encoding: 'utf8',
    env: { ...process.env, CI: '1', NODE_ENV: 'production' },
  });
  row.buildMs = Date.now() - t0;
  if (build.status !== 0) {
    row.build = 'failed';
    row.log = (build.stdout + build.stderr).split('\n').filter(Boolean).slice(-15).join('\n');
    return null;
  }
  row.build = 'ok';
  const dist = resolve(dir, meta.dist);
  row.emitted = emitted(dist);
  const scriptHashes = inlineScriptHashes(dist);
  const policy = strictPolicy({ ...csp, scriptHashes });
  row.csp = { ...csp, scriptHashes: scriptHashes.length, policy, violations: [] };
  const { server, origin } = await serve(dist, {
    headers: { 'content-security-policy': policy },
  });
  return { origin, close: () => server.close() };
}

/**
 * Installs a copy of the app from packs and starts its dev server. No policy: a dev server
 * adds scripts of its own to the page. Returns null when the install or the server fails.
 */
async function serveDev({ dir, script, native }, row, packer) {
  const t0 = Date.now();
  let app = null;
  try {
    app = installFromPacks(dir, packer, native ? [nativePackage()] : []);
    const server = await startDevServer(app.folder, script);
    row.buildMs = Date.now() - t0;
    row.build = 'ok';
    return {
      origin: server.origin,
      close: async () => {
        await server.stop();
        app.dispose();
      },
    };
  } catch (error) {
    app?.dispose();
    row.buildMs = Date.now() - t0;
    row.build = 'failed';
    row.log = String(error).split('\n').filter(Boolean).slice(-15).join('\n');
    return null;
  }
}

const kb = (n) => `${Math.round(n / 1024)} kB`;
const results = [];

/** Keeps a finished row, and says at once when it is not what its entry allows. */
function record(row) {
  row.unexpected = unexpected(row);
  if (row.unexpected) console.log(`  ✗ ${row.unexpected}`);
  else if (row.failsByDesign) console.log(`  fails by design: ${row.failsByDesign}`);
  results.push(row);
}

const browser = await launch();
const packer = createPacker();
try {
  const apps = readdirSync(join(here, 'apps')).filter((n) =>
    existsSync(join(here, 'apps', n, 'matrix.json')),
  );
  const runs = [];
  for (const name of apps) {
    if (
      only &&
      !only.includes(name) &&
      !(
        JSON.parse(readFileSync(join(here, 'apps', name, 'matrix.json'), 'utf8')).variants ?? []
      ).some((v) => only.includes(v.name))
    )
      continue;
    const dir = join(here, 'apps', name);
    const meta = JSON.parse(readFileSync(join(dir, 'matrix.json'), 'utf8'));
    const csp = (entry) => ({
      workerSrc: entry.workerSrc,
      trustedTypes: entry.trustedTypes,
      enforceTrustedTypes: entry.enforceTrustedTypes,
    });
    // What every row takes from its own entry: a variant does not get the app's `failsByDesign`.
    const common = (entry) => ({
      dir,
      meta,
      toolchain: entry.toolchain,
      failsByDesign: entry.failsByDesign,
      native: entry.native === true,
    });
    runs.push({ name, ...common(meta), script, csp: csp(meta) });
    // Variants: documented opt-ins measured beside the zero-config row, and the dev server.
    for (const v of meta.variants ?? [])
      runs.push(
        v.dev
          ? { name: v.name, ...common(v), script: v.dev, dev: true }
          : { name: v.name, ...common(v), script: v.script, csp: csp(v) },
      );
  }
  for (const run of runs) {
    if (!run.dev && !run.csp.workerSrc)
      throw new Error(`${run.name}: its matrix.json entry must give a workerSrc`);
    if (run.failsByDesign !== undefined && !String(run.failsByDesign).trim())
      throw new Error(`${run.name}: failsByDesign in its matrix.json entry must say why`);
    if (run.native) nativePackage();
  }
  for (const run of runs) {
    const { name, toolchain, script } = run;
    const row = { app: name, toolchain, script, dev: run.dev === true, ok: false };
    if (run.failsByDesign) row.failsByDesign = run.failsByDesign;
    process.stdout.write(`\n▶ ${name} (${toolchain}) — ${script}\n`);
    const site = run.dev ? await serveDev(run, row, packer) : await serveBuild(run, row);
    if (site === null) {
      console.log(`  ${run.dev ? 'dev server' : 'build'} FAILED\n${row.log}`);
      record(row);
      continue;
    }
    const { origin } = site;
    const violations = row.csp?.violations ?? [];
    const page = await browser.newPage();
    // Heard from the first script on: the init script runs before any of the app's own.
    await page.exposeFunction('reportViolation', (report) => violations.push(report));
    await page.addInitScript(() => {
      document.addEventListener('securitypolicyviolation', (event) =>
        window.reportViolation(
          `${event.effectiveDirective} blocked ${event.blockedURI || '(inline)'} at ` +
            `${event.sourceFile}:${event.lineNumber} ${event.sample}`,
        ),
      );
    });
    const responses = [];
    const failures = [];
    const consoleErrors = [];
    const warnings = [];
    page.on('response', (r) =>
      responses.push({
        url: r.url(),
        status: r.status(),
        bytes: Number(r.headers()['content-length'] ?? 0),
      }),
    );
    page.on('requestfailed', (r) => failures.push(`${r.url()} → ${r.failure()?.errorText}`));
    page.on('console', (m) => {
      // The browser also logs each violation, including ones inside a worker.
      if (/Content Security Policy|Trusted ?Type|TrustedScript/i.test(m.text()))
        violations.push(m.text());
      (m.type() === 'error' ? consoleErrors : m.type() === 'warning' ? warnings : []).push(
        m.text(),
      );
    });
    page.on('pageerror', (e) => consoleErrors.push(e.message));
    try {
      await page.goto(`${origin}/`);
      await page.waitForSelector('#probe[data-done]', { timeout: 90_000 });
      row.probe = await page.evaluate(() => window.__probe);
      // Late work (the encoder worker, lazy chunks) can still report.
      await page.waitForTimeout(1000);
    } catch (error) {
      row.probe = { ok: false, errors: [String(error)] };
    }
    // blob: (the inline worker) and data: URLs are the page's own.
    const network = responses.filter((r) => /^https?:/.test(r.url));
    row.foreign = [
      ...new Set(
        network.filter((r) => !r.url.startsWith(origin)).map((r) => new URL(r.url).origin),
      ),
    ];
    row.wasmFetched = network
      .filter((r) => r.url.endsWith('.wasm'))
      .map((r) => `${r.url.replace(origin, '')} (${r.status})`);
    // The portable entry carries the wasm as a JS chunk: the one JS response
    // in the megabytes that no emitted asset accounts for. A dev server sends
    // no length; there the chunk is the dev copy, by its name.
    const inlineChunk = network.find(
      (r) =>
        /\.m?js$/.test(r.url.split('?')[0]) &&
        (r.bytes > 3_000_000 || (run.dev && /\/dev-wasm[^/]*$/.test(r.url.split('?')[0]))),
    );
    const assetOk = network.some((r) => r.url.endsWith('.wasm') && r.status === 200);
    row.delivery = assetOk
      ? run.dev
        ? 'file in node_modules'
        : 'emitted asset'
      : inlineChunk
        ? `inline chunk${inlineChunk.bytes ? ` (${kb(inlineChunk.bytes)} JS)` : ''}`
        : 'none';
    row.failures = failures;
    row.consoleErrors = consoleErrors;
    row.warnings = warnings.filter((w) => /embedpdf|wasm/i.test(w));
    await page.close();
    await site.close();
    // An app passes when it boots, stays on its origin, and nothing violates the policy.
    row.ok = row.probe.ok && row.foreign.length === 0 && violations.length === 0;
    console.log(
      run.dev
        ? `  install and start ${Math.round(row.buildMs / 1000)}s · probe ${row.probe.ok ? 'OK' : 'FAILED'} in ${row.probe.ms ?? '?'} ms · wasm ${row.delivery} · foreign ${row.foreign.join(', ') || 'none'}`
        : `  build ${Math.round(row.buildMs / 1000)}s · probe ${row.probe.ok ? 'OK' : 'FAILED'} in ${row.probe.ms ?? '?'} ms · CSP ${violations.length ? `${violations.length} violations` : 'clean'} · wasm ${row.wasmFetched.join(', ') || 'none'} · foreign ${row.foreign.join(', ') || 'none'} · emitted js ${kb(row.emitted.js)} wasm ${kb(row.emitted.wasm)}`,
    );
    if (violations.length) console.log('  ' + violations.join('\n  ').slice(0, 1500));
    if (!row.probe.ok)
      console.log(
        '  ' +
          [...(row.probe.errors ?? []), ...failures, ...consoleErrors].join('\n  ').slice(0, 1500),
      );
    record(row);
  }
} finally {
  await browser.close();
  packer.dispose();
}

writeFileSync(join(here, 'results.json'), JSON.stringify(results, null, 2) + '\n');
console.log(
  '\n| Toolchain | Result | Build | Probe | CSP (worker-src, additions) | wasm delivery | wasm fetched from | Off-origin | Emitted JS | Emitted wasm |',
);
console.log('| --- | --- | --- | --- | --- | --- | --- | --- | --- | --- |');
for (const r of results) {
  const probe = r.build !== 'ok' ? '—' : r.probe.ok ? `✅ ${r.probe.ms} ms` : '❌';
  const additions = [
    ...(r.csp?.trustedTypes ?? []).map((name) => `+ ${name}`),
    ...(r.csp?.enforceTrustedTypes === false ? ['− require-trusted-types-for'] : []),
    ...(r.csp?.scriptHashes ? [`+ ${r.csp.scriptHashes} script hashes`] : []),
  ];
  const csp = !r.csp
    ? '—'
    : `${r.csp.violations.length ? `❌ ${r.csp.violations.length} violations` : '✅'} (${[r.csp.workerSrc, ...additions].join(', ')})`;
  console.log(
    `| ${r.toolchain} | ${resultCell(r)} | ${r.build === 'ok' ? `✅ ${Math.round(r.buildMs / 1000)}s` : '❌'} | ${probe} | ${csp} | ${r.delivery ?? '—'} | ${(r.wasmFetched ?? []).join('<br>') || '—'} | ${(r.foreign ?? []).join('<br>') || 'none'} | ${r.emitted ? kb(r.emitted.js) : '—'} | ${r.emitted ? kb(r.emitted.wasm) : '—'} |`,
  );
}

// One rule for every row: it does what its matrix.json entry says (see verdict.mjs).
const wrong = results.filter((r) => r.unexpected);
if (wrong.length) {
  console.error(`\n${wrong.length} of ${results.length} rows are not what their entry says:`);
  for (const r of wrong) console.error(`  ${r.app}: ${r.unexpected}`);
  process.exitCode = 1;
}
