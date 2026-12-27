/**
 * The stamps where the browser doesn't give the page its storage, as in a sandboxed frame or for a
 * person who blocks it: the standard stamps and the app's own libraries are there all the same. A
 * read that failed is tried again before anything is written, so a library a person kept earlier
 * is still theirs on the next visit, next to what they made in between.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import {
  dist,
  launchChromium,
  serveViewer,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

/** The library "Add selection to stamps" makes: the same id on every visit. */
const MY_STAMPS = 'embedpdf-custom';

/** A PDF of one empty page: a stamp library of one stamp. */
const ONE_PAGE = (() => {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 120 40] >>',
  ];
  let body = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const at = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return String(at).padStart(10, '0');
  });
  const xref = offsets.map((offset) => `${offset} 00000 n \n`).join('');
  return (
    `${body}xref\n0 4\n0000000000 65535 f \n${xref}` +
    `trailer\n<< /Size 4 /Root 1 0 R >>\nstartxref\n${body.length}\n%%EOF\n`
  );
})();

const PAGE = `<!doctype html><html><head><meta charset="utf-8"><title>stamps</title>
<style>#viewer { width: 1100px; height: 700px; display: block; }</style></head>
<body><div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  const element = EmbedPDF.init({
    target: '#viewer',
    src: '/sample.pdf',
    plugins: { stamp: { libraries: [{ id: 'acme', url: '/acme.pdf' }] } },
  });
  element.addEventListener('epdf:ready', (event) => { window.viewer = event.detail.viewer; });
</script></body></html>`;

type StampWindow = Window & {
  stored: number;
  viewer: {
    commands: { execute(id: string): Promise<{ status: string }> };
    get(name: 'stamp'): {
      getLibrary(id: string): { name: string; assetIds: string[] } | null;
      listLibraries(): { name: string }[];
      createLibrary(name: string, options: { id?: string; kind?: string }): Promise<unknown>;
    };
  };
};

/** Has every request to open a database fail, as Chromium does in a sandboxed frame. */
const refuseStorage = () => {
  IDBFactory.prototype.open = () => {
    throw new DOMException('access to the Indexed Database API is denied', 'SecurityError');
  };
};

/** The first request to open a database fails, and the ones after it work. */
const refuseStorageOnce = () => {
  const { open } = IDBFactory.prototype;
  IDBFactory.prototype.open = () => {
    IDBFactory.prototype.open = open;
    throw new DOMException('the database is busy', 'UnknownError');
  };
};

/** Counts the writes a database has stored. One that only started is lost when its tab closes. */
const countStored = () => {
  const { put } = IDBObjectStore.prototype;
  (window as unknown as StampWindow).stored = 0;
  IDBObjectStore.prototype.put = function (...args) {
    this.transaction.addEventListener('complete', () => {
      (window as unknown as StampWindow).stored += 1;
    });
    return put.apply(this, args);
  };
};

const library = (tab: Page, id: string) =>
  tab.evaluate(
    (libraryId) => (window as unknown as StampWindow).viewer.get('stamp').getLibrary(libraryId),
    id,
  );

const names = (tab: Page) =>
  tab.evaluate(() =>
    (window as unknown as StampWindow).viewer
      .get('stamp')
      .listLibraries()
      .map((entry) => entry.name),
  );

const createLibrary = (tab: Page, name: string, options: { id?: string; kind?: string }) =>
  tab.evaluate(
    async ([title, given]) => {
      await (window as unknown as StampWindow).viewer.get('stamp').createLibrary(title, given);
    },
    [name, options] as const,
  );

describe('the stamps without the browser\u2019s storage', () => {
  let browser: Browser;
  let host: ViewerHost;

  beforeAll(async () => {
    expect(existsSync(join(dist, 'embedpdf.js')), 'run `pnpm build` first').toBe(true);
    host = await serveViewer({
      '/index.html': PAGE,
      '/acme.pdf': Buffer.from(ONE_PAGE, 'latin1'),
    });
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  /** A visit: the page opened in `context`, with `scripts` run before its own. */
  async function visit(context: BrowserContext, ...scripts: (() => void)[]) {
    const tab = await context.newPage();
    const warnings: string[] = [];
    tab.on('console', (message) => {
      if (message.type() === 'warning') warnings.push(message.text());
    });
    for (const script of scripts) await tab.addInitScript(script);
    await tab.goto(`${host.origin}/index.html`);
    await waitForDocument(tab);
    return { tab, warnings };
  }

  it("shows the standard stamps and the app's own", async () => {
    const context = await browser.newContext();
    const { tab, warnings } = await visit(context, refuseStorage);

    await tab.evaluate(() =>
      (window as unknown as StampWindow).viewer.commands.execute('tool:stamp'),
    );
    const panel = tab.locator('embedpdf-viewer [data-epdf-panel="stamps"]');
    await panel.getByRole('button', { name: 'Approved' }).first().waitFor({ timeout: 20_000 });

    expect((await library(tab, 'embedpdf-standard'))?.assetIds.length).toBeGreaterThan(1);
    expect((await library(tab, 'acme'))?.assetIds).toHaveLength(1);
    expect(await panel.textContent()).not.toContain('could not be loaded');
    expect(warnings.filter((line) => line.includes('stored stamp libraries'))).toHaveLength(1);
    await context.close();
  });

  it('reads again after a read that failed, and keeps both what was stored and what is new', async () => {
    const context = await browser.newContext();

    const first = await visit(context, countStored);
    await createLibrary(first.tab, 'Kept', { id: MY_STAMPS });
    await first.tab.waitForFunction(() => (window as unknown as StampWindow).stored > 0);
    await first.tab.close();

    // The read at the start fails, so "My stamps" is not there, and one is made under its id.
    const second = await visit(context, countStored, refuseStorageOnce);
    expect(await names(second.tab)).not.toContain('Kept');
    await createLibrary(second.tab, 'Made without the stored ones', { id: MY_STAMPS });
    await createLibrary(second.tab, 'Ada Lovelace', { kind: 'signatures' });
    // The first save reads again, which brings the stored one back.
    await second.tab.waitForFunction(() => (window as unknown as StampWindow).stored >= 3);
    expect(await names(second.tab)).toContain('Kept');
    await second.tab.close();

    const third = await visit(context);
    const kept = ['Ada Lovelace', 'Kept', 'Made without the stored ones'];
    await expect
      .poll(async () => (await names(third.tab)).filter((name) => kept.includes(name)).sort(), {
        timeout: 20_000,
      })
      .toEqual(kept);
    await context.close();
  });
});
