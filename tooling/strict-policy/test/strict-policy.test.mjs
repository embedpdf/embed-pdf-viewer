import assert from 'node:assert/strict';
import { createServer } from 'node:http';
import test from 'node:test';

import {
  PAGE_NONCE,
  policyText,
  publishedPolicy,
  strictPages,
  withSources,
} from '../src/index.mjs';

test('reads the policy the security page publishes', () => {
  const policy = publishedPolicy();
  assert.deepEqual(policy['default-src'], ["'self'"]);
  assert.deepEqual(policy['style-src'], ["'self'"]);
  assert.deepEqual(policy['require-trusted-types-for'], ["'script'"]);
  assert.deepEqual(policy['trusted-types'], ['embedpdf']);
  assert.doesNotMatch(policyText(policy), /unsafe-inline|'unsafe-eval'/);
});

test('adds sources beside the ones a directive has', () => {
  const policy = { 'default-src': ["'self'"], 'trusted-types': ['embedpdf'] };
  assert.deepEqual(
    withSources(policy, { 'worker-src': ['blob:'], 'trusted-types': ['embedpdf', 'vue'] }),
    {
      'default-src': ["'self'"],
      // Named, it no longer falls back to `default-src`, whose sources it keeps.
      'worker-src': ["'self'", 'blob:'],
      'trusted-types': ['embedpdf', 'vue'],
    },
  );
});

test("allows a page's own inline styles and scripts, by their nonce", () => {
  const pages = strictPages();
  assert.equal(
    pages.html('<style>a{}</style><script type="module">1</script><styled-thing></styled-thing>'),
    `<style nonce="${PAGE_NONCE}">a{}</style>` +
      `<script nonce="${PAGE_NONCE}" type="module">1</script><styled-thing></styled-thing>`,
  );
  assert.match(pages.headers['content-security-policy'], /style-src 'self' 'nonce-test-page';/);
});

test('hears a violation once, as a line', async () => {
  const pages = strictPages();
  const server = createServer((request, response) => {
    if (!pages.hearReport(request, response)) response.writeHead(404).end();
  });
  await new Promise((listening) => server.listen(0, '127.0.0.1', listening));
  const origin = `http://127.0.0.1:${server.address().port}`;
  try {
    const report = {
      'effective-directive': 'style-src-attr',
      'blocked-uri': 'inline',
      'document-uri': `${origin}/page.html`,
      'source-file': `${origin}/app.js`,
      'line-number': 7,
    };
    await fetch(`${origin}/csp-report`, {
      method: 'POST',
      body: JSON.stringify({ 'csp-report': report }),
    });
    assert.equal((await fetch(`${origin}/other`)).status, 404);
  } finally {
    server.close();
  }
  assert.deepEqual(pages.takeViolations(), [
    `style-src-attr refused inline on ${origin}/page.html at ${origin}/app.js:7`,
  ]);
  assert.deepEqual(pages.takeViolations(), []);
});
