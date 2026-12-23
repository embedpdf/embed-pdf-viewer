#!/usr/bin/env node
/**
 * Draws every example of the docs in a real browser, under the strict Content-Security-Policy of
 * docs/content/viewer/concepts/security.mdx. An example has to show its pages, log no error and violate
 * nothing. Together the examples put every component we publish on a page, in every framework, so
 * this is where one that needs an exception shows up.
 *
 * It draws the site's own build of them (`pnpm --filter @embedpdf/website build:demos` first).
 *
 *   node run.mjs                                   # every example
 *   node run.mjs --only stage/basic,viewer/        # those whose name holds one of these
 *   node run.mjs --framework angular
 *   node run.mjs --browser firefox --tabs 4
 */
import { parseArgs } from 'node:util';

import { chromium, firefox } from 'playwright-core';

import { listSamples, serveSamples } from './server.mjs';

const { values: options } = parseArgs({
  options: {
    only: { type: 'string', default: '' },
    framework: { type: 'string' },
    browser: { type: 'string', default: 'chromium' },
    tabs: { type: 'string', default: '4' },
  },
});

/** The examples that show no page: panels and lists beside a document, or no document at all. */
const WITHOUT_PAGES = new Set([
  'actions/javascript',
  'actions/rules',
  'actions/website-links',
  'documents/states',
  'fonts/draw',
  'fonts/list',
  'metadata/custom-fields',
  'metadata/edit',
  'metadata/properties',
  'outline/nesting',
]);

/** How long an example may take to draw, on a slow machine with every tab busy. */
const DRAW_TIMEOUT_MS = 45_000;
/** How long it stays open once it drew, for what comes late: thumbnails, workers, a report. */
const LINGER_MS = 400;

async function launch() {
  if (options.browser === 'firefox') return firefox.launch();
  try {
    return await chromium.launch();
  } catch {
    return chromium.launch({ channel: 'chrome' });
  }
}

/** True once a picture of a page is drawn, in the viewer's shadow roots too. */
function showsPage() {
  const roots = [document];
  for (const root of roots) {
    for (const element of root.querySelectorAll('*')) {
      if (element.shadowRoot) roots.push(element.shadowRoot);
      if (element.localName !== 'img' || !element.src.startsWith('blob:')) continue;
      if (element.complete && element.naturalWidth > 0) return true;
    }
  }
  return false;
}

/** True once the example without pages shows what it has, past what it says while it loads. */
const showsContent = () =>
  !document.querySelector('.loading') && document.body.innerText.trim() !== '';

/** Opens one example; what went wrong, a line each, violations left to its server. */
async function draw(browser, page, isDrawn) {
  const tab = await browser.newPage();
  const problems = [];
  tab.on('pageerror', (error) => problems.push(`threw ${error.message}`));
  tab.on('console', (message) => {
    // The browser logs a violation as well, and the server hears it with where it happened.
    if (
      message.type() === 'error' &&
      !/Content.Security.Policy|Trusted ?Type/i.test(message.text())
    )
      problems.push(`logged ${message.text()}`);
  });
  tab.on('requestfailed', (request) => {
    const reason = request.failure()?.errorText ?? '';
    if (!/ABORTED/.test(reason)) problems.push(`could not load ${request.url()}: ${reason}`);
  });
  try {
    await tab.goto(page);
    await tab.waitForFunction(isDrawn, null, { timeout: DRAW_TIMEOUT_MS });
    await tab.waitForTimeout(LINGER_MS);
  } catch (error) {
    problems.push(`did not draw: ${error.message.split('\n')[0]}`);
  } finally {
    await tab.close();
  }
  return problems;
}

const wanted = options.only.split(',');
const samples = listSamples().filter(
  ({ name, framework }) =>
    wanted.some((part) => name.includes(part)) &&
    (!options.framework || framework === options.framework),
);
if (samples.length === 0) throw new Error('no example matches');

const servers = new Map();
for (const { framework } of samples) {
  if (!servers.has(framework)) servers.set(framework, await serveSamples(framework));
}
const browser = await launch();
const results = [];
const queue = [...samples];
const started = Date.now();
await Promise.all(
  Array.from({ length: Number(options.tabs) }, async () => {
    for (let sample = queue.shift(); sample; sample = queue.shift()) {
      const page = servers.get(sample.framework).pageOf(sample.name);
      const isDrawn = WITHOUT_PAGES.has(sample.name) ? showsContent : showsPage;
      results.push({ ...sample, page, problems: await draw(browser, page, isDrawn) });
    }
  }),
);
await browser.close();
for (const [framework, server] of servers) {
  for (const violation of server.takeViolations()) {
    const result = results.find(({ page }) => violation.includes(`on ${page}`));
    if (result) result.problems.push(violation);
    // A worker reports its own file, which every example of the framework shares.
    else results.push({ name: 'a worker', framework, page: '', problems: [violation] });
  }
  server.close();
}

const failed = results.filter(({ problems }) => problems.length > 0);
for (const { name, framework, problems } of failed) {
  console.log(`\n${name} (${framework})`);
  for (const problem of new Set(problems)) console.log(`  ${problem}`);
}
const seconds = Math.round((Date.now() - started) / 1000);
console.log(
  `\n${results.length - failed.length} of ${samples.length} examples drew under the policy, in ${seconds} s (${options.browser}).`,
);
if (failed.length > 0) process.exitCode = 1;
