/**
 * The `openUri` config: an app opens a document's links itself. Every way of following a link
 * reaches it, by the mouse with any modifier, from the keyboard, a button or a bookmark, with the
 * document the link is in, and the browser opens nothing past it: a link has no `href` then.
 * It changes in place: another one opens the next link, and `null` gives links back to the
 * browser. Whatever an app installs for one document's actions stays when the user switches tabs.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bytesSource, linkAnnotation, pdfOf } from './helpers/pdf-of';
import {
  dist,
  frames,
  launchChromium,
  serveViewer,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

const uri = (address: string) => `<< /S /URI /URI (${address}) >>`;

/** A page with three links (a website, a blocked address, a script), a button, and a bookmark. */
const LINKED_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /Outlines 8 0 R /AcroForm << /Fields [7 0 R] >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 5 0 R 6 0 R 7 0 R] >>`,
  linkAnnotation(720, uri('www.example.test')),
  linkAnnotation(680, uri('javascript:window.pwned=1')),
  linkAnnotation(640, '<< /S /JavaScript /JS (app.alert\\("Hello"\\);) >>'),
  `<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (go) /Rect [72 600 320 620] /F 4
     /P 3 0 R /MK << /BG [0.8 0.8 0.8] >> /A ${uri('https://button.example.test/')} >>`,
  '<< /Type /Outlines /First 9 0 R /Last 9 0 R /Count 1 >>',
  `<< /Title (Website) /Parent 8 0 R /A ${uri('https://bookmark.example.test/')} >>`,
]);

const page = `<!doctype html><html><head><meta charset="utf-8">
<title>open uri</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1100px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  const bytes = ${bytesSource(LINKED_PDF)};
  window.heard = [];
  window.askAs = (label) => (uri, { documentId }) =>
    window.heard.push(label + ' ' + documentId + ' ' + uri);
  window.element = EmbedPDF.init({
    target: '#viewer',
    documents: [{ src: bytes, id: 'a', name: 'A' }, { src: bytes.slice(), id: 'b', name: 'B' }],
    theme: 'light',
    openUri: window.askAs('app'),
  });
</script>
</body></html>`;

/** A viewer whose documents come from a grant that asks who the visitor is, with a privacy notice. */
const askingPage = `<!doctype html><html><head><meta charset="utf-8">
<title>open uri, visitor form</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1100px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  window.heard = [];
  const asks = Object.assign(new Error('answer first'), {
    name: 'EngineError',
    code: 'VisitorIdentityRequired',
    details: {
      fields: { displayName: 'required' },
      missing: ['displayName'],
      invalid: [],
      privacyUrl: 'https://privacy.example.test/',
    },
  });
  window.element = EmbedPDF.init({
    target: '#viewer',
    engine: { open: () => Promise.reject(asks), destroy: () => Promise.resolve() },
    documents: [{ src: { kind: 'grant', grant: 'grt_x' } }],
    openUri: (uri, { documentId }) => window.heard.push([typeof documentId, uri].join(' ')),
  });
</script>
</body></html>`;

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    /** What the app's `openUri` got, as `<label> <document id> <address>`. */
    heard: string[];
    askAs(label: string): (uri: string, context: { documentId: string | null }) => unknown;
  }
}

/** Held during a click. A Mac opens the context menu for a click with Control, so not there. */
const MODIFIERS = ['Meta', 'Shift', 'Alt', ...(process.platform === 'darwin' ? [] : ['Control'])];

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('openUri', () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;
  /** The browser tabs and downloads that opened past the app. */
  let past: string[];

  beforeAll(async () => {
    host = await serveViewer({ '/open-uri.html': page, '/asking.html': askingPage });
    browser = await launchChromium();
    const context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
    past = [];
    // A new tab asks for its address: nothing in this test may reach another host.
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(host.origin)) return route.continue();
      past.push(url);
      return route.abort();
    });
    tab = await context.newPage();
    tab.on('download', (download) => past.push(`download ${download.url()}`));
    await tab.goto(`${host.origin}/open-uri.html`);
    await waitForDocument(tab);
    await frames(tab);
  });

  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  /** What the app heard since the last time asked: `count` things at least, or none at all. */
  const heard = async (count = 1) => {
    if (count === 0) await settle();
    else await tab.waitForFunction((least) => window.heard.length >= least, count);
    return tab.evaluate(() => window.heard.splice(0));
  };
  const settle = () => tab.evaluate(() => new Promise((done) => setTimeout(done, 200)));

  /** The page's links in order: the website, the blocked address, the script. */
  const linkBox = (index: number) =>
    tab.evaluate((at) => {
      const anchor = window.element.shadowRoot!.querySelectorAll('a[role="link"]')[at]!;
      const rect = anchor.getBoundingClientRect();
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 };
    }, index);
  /** The `href` each link has, once they are drawn: that comes after the document is ready. */
  const expectHrefs = (expected: readonly (string | null)[]) =>
    expect
      .poll(
        () =>
          tab.evaluate(() =>
            [...window.element.shadowRoot!.querySelectorAll('a[role="link"]')].map((anchor) =>
              anchor.getAttribute('href'),
            ),
          ),
        { timeout: 20_000 },
      )
      .toEqual(expected);

  it('hears every way of following a link, and nothing opens past it', async () => {
    await expectHrefs([null, null, null]);
    const website = await linkBox(0);
    await tab.mouse.click(website.x, website.y);
    for (const modifier of MODIFIERS) {
      await tab.keyboard.down(modifier);
      await tab.mouse.click(website.x, website.y);
      await tab.keyboard.up(modifier);
    }
    // The last click left the link focused.
    await tab.keyboard.press('Enter');
    const ways = MODIFIERS.length + 2;
    expect(await heard(ways)).toEqual(Array(ways).fill('app a https://www.example.test'));

    // The middle button does nothing on it, as on a link to a page.
    await tab.mouse.click(website.x, website.y, { button: 'middle' });
    // A blocked address reaches nobody.
    const blocked = await linkBox(1);
    await tab.mouse.click(blocked.x, blocked.y);
    expect(await heard(0)).toEqual([]);
    expect(past).toEqual([]);
    expect(tab.context().pages()).toHaveLength(1);
  });

  it('hears a button and a bookmark too, with the document each is in', async () => {
    const button = await tab.evaluate(() => {
      const script = window.element.shadowRoot!.querySelectorAll('a[role="link"]')[2]!;
      const rect = script.getBoundingClientRect();
      const website = window.element.shadowRoot!.querySelector('a[role="link"]')!;
      const step = (rect.top - website.getBoundingClientRect().top) / 2;
      return { x: rect.left + rect.width / 2, y: rect.top + rect.height / 2 + step };
    });
    await tab.mouse.click(button.x, button.y);
    expect(await heard()).toEqual(['app a https://button.example.test/']);

    // From the document that isn't showing.
    await tab.evaluate(async () => {
      const outline = window.element.viewer.forDocument('b').get('outline');
      await outline.ensureLoaded();
      outline.activate(outline.list()[0].ref);
    });
    expect(await heard()).toEqual(['app b https://bookmark.example.test/']);
    expect(past).toEqual([]);
  });

  it('changes in place, and a new function for the same key is no change to the viewer', async () => {
    const changes = await tab.evaluate(async () => {
      const kernel = window.element.viewer[Symbol.for('@embedpdf/viewer/kernel')];
      Object.assign(window, { firstViewer: window.element.viewer });
      let changed = 0;
      const stop = kernel.onSettingsChanged(() => (changed += 1));
      for (let render = 1; render <= 100; render += 1)
        (window.element as any).openUri = window.askAs(`render ${render}`);
      await new Promise((done) => setTimeout(done, 100));
      stop();
      return changed;
    });
    expect(changes).toBe(0);
    const website = await linkBox(0);
    await tab.mouse.click(website.x, website.y);
    expect(await heard()).toEqual(['render 100 a https://www.example.test']);

    // Without one, a link is the browser's: an `href`, and a new tab.
    await tab.evaluate(() => void ((window.element as any).openUri = null));
    await expectHrefs(['https://www.example.test', null, null]);
    const opened = tab.context().waitForEvent('page');
    await tab.mouse.click(website.x, website.y);
    await (await opened).close();
    expect(past.splice(0)).toEqual(['https://www.example.test/']);
    expect(await heard(0)).toEqual([]);

    await tab.evaluate(() => void ((window.element as any).openUri = window.askAs('again')));
    await expectHrefs([null, null, null]);
    await tab.mouse.click(website.x, website.y);
    expect(await heard()).toEqual(['again a https://www.example.test']);
    expect(await tab.evaluate(() => (window as any).firstViewer === window.element.viewer)).toBe(
      true,
    );
  });

  it("keeps an app's own alert for a document when the user comes back to its tab", async () => {
    await tab.evaluate(() =>
      window.element.viewer
        .forDocument('a')
        .get('actions')
        .setUiAdapter({ alert: (message: string) => window.heard.push(`alert ${message}`) }),
    );
    for (const id of ['b', 'a'])
      await tab.evaluate(async (documentId) => {
        window.element.viewer.documents.setActive(documentId);
        await new Promise((done) => setTimeout(done, 300));
      }, id);
    await waitForDocument(tab);
    await frames(tab);
    const script = await linkBox(2);
    await tab.mouse.click(script.x, script.y);
    expect(await heard()).toEqual(['alert Hello']);
  });

  it("hears the privacy link of a grant's visitor form, and without it that link is an anchor", async () => {
    const form = await tab.context().newPage();
    await form.goto(`${host.origin}/asking.html`);
    const privacy = form.getByRole('link', { name: 'Privacy notice' });
    await privacy.waitFor();
    expect(await privacy.getAttribute('href')).toBeNull();
    await privacy.click();
    await privacy.click({ button: 'middle' });
    await form.waitForTimeout(200);
    expect(await form.evaluate(() => window.heard)).toEqual([
      'string https://privacy.example.test/',
    ]);
    expect(past).toEqual([]);

    await form.evaluate(() => void ((window.element as any).openUri = null));
    await expect.poll(() => privacy.getAttribute('href')).toBe('https://privacy.example.test/');
    await form.close();
  });
});
