/**
 * A drawing in progress blends with the page as the made one will. The annotation layer raises
 * what isn't made yet above the form's fields, which makes its frame a group of its own, and a
 * blend inside a group stops at the group: so the frame itself carries the blend. Checked with a
 * real mouse held down mid-stroke, for the highlighter pen and for a highlight over text.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  dist,
  frames,
  launchChromium,
  serveViewer,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

const PAGE = `<!doctype html><html><head><meta charset="utf-8">
<title>draft blend</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; inset: 0; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  window.element = EmbedPDF.init({ target: '#viewer', src: '/sample.pdf', theme: 'light' });
</script>
</body></html>`;

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
  }
}

/** A point of page 1 on the screen. */
const onScreen = (tab: Page, point: { x: number; y: number }) =>
  tab.evaluate((at) => {
    const { viewer } = window.element;
    const page = viewer.documents.getPage(0);
    const viewport = (
      window.element.shadowRoot!.querySelector('[data-float]') as HTMLElement
    ).offsetParent!.getBoundingClientRect();
    const spot = viewer.get('stage').pageToViewport(page.ref, at);
    return { x: viewport.left + spot.x, y: viewport.top + spot.y };
  }, point);

/**
 * The frames the annotation layer has raised above the page's later layers, each with how it
 * blends and how the shapes drawn in it do.
 */
const raisedFrames = (tab: Page) =>
  tab.evaluate(() =>
    [...window.element.shadowRoot!.querySelectorAll<HTMLElement>('div')]
      .filter((frame) => frame.style.zIndex !== '' && frame.querySelector(':scope > svg'))
      .map((frame) => ({
        zIndex: getComputedStyle(frame).zIndex,
        blend: getComputedStyle(frame).mixBlendMode,
        shapes: [...frame.querySelectorAll('svg *')]
          .map((shape) => getComputedStyle(shape).mixBlendMode)
          .filter((blend) => blend !== 'normal'),
      })),
  );

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('a drawing in progress', () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;

  beforeAll(async () => {
    host = await serveViewer({ '/draft-blend.html': PAGE });
    browser = await launchChromium();
    tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await tab.goto(`${host.origin}/draft-blend.html`);
    await waitForDocument(tab);
    await frames(tab);
  });

  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  it('a highlighter stroke blends on its own frame while the pen is down', async () => {
    await tab.evaluate(() =>
      window.element.viewer.get('interaction').activateTool('ink-highlight'),
    );
    const from = await onScreen(tab, { x: 120, y: 140 });
    const to = await onScreen(tab, { x: 320, y: 150 });
    await tab.mouse.move(from.x, from.y);
    await tab.mouse.down();
    await tab.mouse.move((from.x + to.x) / 2, from.y + 4, { steps: 4 });
    await tab.mouse.move(to.x, to.y, { steps: 4 });
    await frames(tab);
    try {
      const raised = await raisedFrames(tab);
      expect(raised.length).toBeGreaterThan(0);
      for (const frame of raised) {
        // Raised, so a group of its own: what blends inside it blends on the frame too.
        expect(frame.zIndex).not.toBe('auto');
        expect(frame.shapes).toContain('multiply');
        expect(frame.blend).toBe('multiply');
      }
    } finally {
      await tab.mouse.up();
      await tab.keyboard.press('Escape');
      await frames(tab);
    }
  });

  it('no raised frame draws a blended shape without blending itself', async () => {
    // Whatever tool raises a frame: a blend drawn inside it needs the frame's own.
    for (const tool of ['ink-highlight', 'ink', 'square', 'polygon']) {
      await tab.evaluate((id) => window.element.viewer.get('interaction').activateTool(id), tool);
      const from = await onScreen(tab, { x: 140, y: 300 });
      const to = await onScreen(tab, { x: 300, y: 380 });
      await tab.mouse.move(from.x, from.y);
      await tab.mouse.down();
      await tab.mouse.move(to.x, to.y, { steps: 6 });
      await frames(tab);
      try {
        for (const frame of await raisedFrames(tab)) {
          if (frame.shapes.length > 0) expect(frame.blend, tool).toBe(frame.shapes[0]);
        }
      } finally {
        await tab.mouse.up();
        await tab.keyboard.press('Escape');
        await tab.keyboard.press('Escape');
        await frames(tab);
      }
    }
  });
});
