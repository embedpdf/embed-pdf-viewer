/**
 * The viewer in a frame whose origin isn't what its address says. A page in a sandboxed frame has
 * an opaque origin at the site's own address, so no worker file is its own: the workers start from
 * `blob:` URLs. A frame written with `srcdoc` has its parent's origin and no address: the workers
 * are the files, under `worker-src 'self'`.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { PAGE_NONCE } from '@embedpdf/tooling-strict-policy';
import type { Browser } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { dist, launchChromium, serveViewer, waitForDocument } from './helpers/viewer-host';

const VIEWER = `<!doctype html><title>framed viewer</title>
<style>#viewer { height: 600px; display: block; }</style>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  EmbedPDF.init({ target: '#viewer', src: '/sample.pdf' });
</script>`;

/** A page that holds one frame, with `attributes` for what it shows and how. */
const pageWith = (
  attributes: string,
) => `<!doctype html><title>host</title><link rel="icon" href="data:,">
<style>iframe { width: 1000px; height: 700px; }</style>
<iframe name="viewer" ${attributes}></iframe>`;

/** The viewer's page as the value of `srcdoc`. The server gives a page's own tags the nonce, not these. */
const srcdoc = VIEWER.replace(/<(script|style)(?=[\s>])/g, `<$1 nonce="${PAGE_NONCE}"`)
  .replace(/&/g, '&amp;')
  .replace(/"/g, '&quot;')
  .replace(/</g, '&lt;');

describe('the viewer in a frame', () => {
  let browser: Browser;

  beforeAll(async () => {
    expect(existsSync(join(dist, 'embedpdf.js')), 'run `pnpm build` first').toBe(true);
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser?.close();
  });

  /**
   * Opens a page with `frame` in it, waits until the viewer there has drawn a page, and says what
   * origin the frame has, which workers ran, and what was logged as a warning or an error.
   */
  async function open(frame: string, options: Parameters<typeof serveViewer>[1] = {}) {
    const host = await serveViewer(
      { '/index.html': pageWith(frame), '/viewer.html': VIEWER },
      options,
    );
    const page = await browser.newPage();
    const workers: string[] = [];
    const logged: string[] = [];
    page.on('worker', (worker) => workers.push(worker.url()));
    page.on('pageerror', (error) => logged.push(error.message));
    page.on('console', (message) => {
      if (['warning', 'error'].includes(message.type())) logged.push(message.text());
    });
    try {
      await page.goto(`${host.origin}/index.html`);
      const viewer = page.frame('viewer')!;
      await waitForDocument(viewer);
      // A page's picture comes from the image encoder, which has workers of its own.
      await viewer.waitForFunction(
        () =>
          [...document.querySelector('embedpdf-viewer')!.shadowRoot!.querySelectorAll('img')].some(
            (image) => image.src.startsWith('blob:') && image.complete && image.naturalWidth > 0,
          ),
        null,
        { timeout: 20_000 },
      );
      const origin = await viewer.evaluate(() => window.origin);
      return { site: host.origin, origin, workers, logged };
    } finally {
      await page.close();
      await host.close();
    }
  }

  it("draws a page in a sandboxed frame, from blob: workers, at the site's own address", async () => {
    const { origin, workers, logged } = await open('sandbox="allow-scripts" src="/viewer.html"', {
      sources: { 'worker-src': ['blob:'] },
      cors: true,
    });

    expect(origin).toBe('null');
    expect(workers.length).toBeGreaterThan(1);
    expect(workers.filter((worker) => !worker.startsWith('blob:'))).toEqual([]);
    expect(logged.filter((line) => line.includes('worker'))).toEqual([]);
  });

  it("draws a page in a frame written with srcdoc, from the worker files, under worker-src 'self'", async () => {
    const { site, origin, workers, logged } = await open(`srcdoc="${srcdoc}"`);

    expect(origin).toBe(site);
    expect(workers).toContain(`${site}/embedpdf-worker.js`);
    expect(workers).toContain(`${site}/encoder-worker.js`);
    expect(workers.filter((worker) => !worker.startsWith(`${site}/`))).toEqual([]);
    expect(logged).toEqual([]);
  });
});
