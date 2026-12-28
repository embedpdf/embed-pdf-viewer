/**
 * Typing in a field that's out of view, in a real browser: the pages move until the caret shows,
 * as a web page does, and the website around the viewer stays where it is.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { bytesSource, pdfOf } from './helpers/pdf-of';
import {
  dist,
  frames,
  launchChromium,
  serveViewer,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

const LINES = Array.from({ length: 44 }, (_, line) => `line ${line}`).join('\\r');

/**
 * Six pages. The first has a field on the left and, beside it, a text area as tall as the page.
 * The third has a field on the right. `catalog` is what the document does as it opens.
 */
const fieldsPdf = (catalog = '') =>
  pdfOf([
    `<< /Type /Catalog /Pages 2 0 R ${catalog}
       /AcroForm << /Fields [3 0 R 4 0 R 5 0 R] /DA (/Helv 12 Tf 0 g) >> >>`,
    '<< /Type /Pages /Kids [6 0 R 7 0 R 8 0 R 9 0 R 10 0 R 11 0 R] /Count 6 >>',
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (first) /Rect [100 390 250 410] /F 4 /P 6 0 R
       /DA (/Helv 12 Tf 0 g) >>`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /Ff 4096 /T (letter) /V (${LINES})
       /Rect [300 40 560 750] /F 4 /P 6 0 R /DA (/Helv 12 Tf 0 g) >>`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (third) /Rect [400 390 550 410] /F 4 /P 8 0 R
       /DA (/Helv 12 Tf 0 g) >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [3 0 R 4 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [5 0 R] >>',
    ...Array(3).fill('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'),
  ]);

/** A website taller than the window, scrolled to the viewer in the middle of it. */
const page = (pdf: Uint8Array) => `<!doctype html><html><head><meta charset="utf-8">
<title>typing out of view</title>
<style>
  body { margin: 0; padding: 1200px 0; }
  #viewer { width: 1100px; height: 700px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  document.documentElement.scrollTop = 1200;
  window.element = EmbedPDF.init({
    target: '#viewer',
    documents: [{ src: ${bytesSource(pdf)}, id: 'form', name: 'Form' }],
  });
</script>
</body></html>`;

const PAGES = {
  '/form.html': page(fieldsPdf()),
  '/focuses.html': page(
    fieldsPdf('/OpenAction << /S /JavaScript /JS (this.getField\\("first"\\).setFocus\\(\\);) >>'),
  ),
};

/** The viewer's `form` and `stage`, as far as these tests ask them for something. */
interface FormWindow {
  element: {
    viewer: {
      get(name: 'form'): { focus(field: { kind: 'fqn'; name: string }): unknown };
      get(name: 'stage'): {
        panBy(dx: number, dy: number): void;
        goToPage(pageIndex: number, options: { behavior: 'instant' }): void;
        zoomTo(zoom: number): void;
      };
    };
  };
}

/** The field with the cursor: its box in the viewer's, and its text. */
const focused = (tab: Page) =>
  tab.evaluate(() => {
    let field = document.activeElement as HTMLInputElement;
    while (field.shadowRoot?.activeElement) {
      field = field.shadowRoot.activeElement as HTMLInputElement;
    }
    const box = field.getBoundingClientRect();
    const viewer = document.querySelector('#viewer')!.getBoundingClientRect();
    return {
      left: Math.round(box.left - viewer.left),
      top: Math.round(box.top - viewer.top),
      right: Math.round(box.right - viewer.left),
      bottom: Math.round(box.bottom - viewer.top),
      text: field.value,
    };
  });
const websiteScroll = (tab: Page) => tab.evaluate(() => window.scrollY);

/** The viewer's toolbar, above the pages. */
const TOOLBAR_PX = 48;
const VIEWER = { width: 1100, height: 700 };

/** Whether a field shows, at least in part: the browser scrolls no further than the caret. */
const shows = ({ left, top, right, bottom }: Awaited<ReturnType<typeof focused>>) =>
  right > 0 && left < VIEWER.width && bottom > TOOLBAR_PX && top < VIEWER.height;

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('typing in a field out of view', () => {
  let host: ViewerHost;
  let browser: Browser;

  beforeAll(async () => {
    host = await serveViewer(PAGES);
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  const open = async (path: keyof typeof PAGES): Promise<Page> => {
    const tab = await browser.newPage({ viewport: { width: 1280, height: 720 } });
    await tab.goto(`${host.origin}${path}`);
    await waitForDocument(tab);
    await frames(tab);
    return tab;
  };
  /** Wait for a field to have the cursor and for the view to have followed it. */
  const cursorIsIn = async (tab: Page) => {
    await tab.waitForFunction(() => {
      let active = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      return active?.matches('input, textarea');
    });
    await tab.waitForTimeout(400);
  };
  const cursorTo = async (tab: Page, name: string) => {
    await tab.evaluate((field) => {
      (window as unknown as FormWindow).element.viewer
        .get('form')
        .focus({ kind: 'fqn', name: field });
    }, name);
    await cursorIsIn(tab);
  };
  const pan = async (tab: Page, dx: number, dy: number) => {
    await tab.evaluate(
      ([x, y]) => (window as unknown as FormWindow).element.viewer.get('stage').panBy(x!, y!),
      [dx, dy],
    );
    await frames(tab);
  };

  it.each([
    ['above', 'first', 1, 0, -900],
    ['below', 'third', 1, 0, 1200],
    ['to the left', 'first', 4, -3000, 0],
    ['to the right', 'third', 4, 3000, 0],
  ])('brings back a field %s', async (_, name, zoom, dx, dy) => {
    const tab = await open('/form.html');
    await tab.evaluate(
      (level) => (window as unknown as FormWindow).element.viewer.get('stage').zoomTo(level),
      zoom,
    );
    await frames(tab);
    await cursorTo(tab, name);
    await pan(tab, dx, dy);
    expect(shows(await focused(tab))).toBe(false);
    const website = await websiteScroll(tab);

    // Shift alone types nothing.
    await tab.keyboard.press('Shift');
    await frames(tab);
    expect(shows(await focused(tab))).toBe(false);

    await tab.keyboard.type('z');
    await expect.poll(async () => shows(await focused(tab))).toBe(true);
    expect((await focused(tab)).text).toBe('z');
    expect(await websiteScroll(tab)).toBe(website);
    await tab.close();
  });

  it('brings back a field the user clicked and scrolled away from, for an arrow key too', async () => {
    const tab = await open('/form.html');
    await cursorTo(tab, 'first');
    const { left, top } = await focused(tab);
    const website = await websiteScroll(tab);
    await tab.mouse.click(left + 10, top + 10 + 1200 - website);
    await tab.keyboard.type('ab');
    for (let notch = 0; notch < 6; notch++) await tab.mouse.wheel(0, 200);
    await expect.poll(async () => shows(await focused(tab))).toBe(false);
    // The wheel's scroll comes to rest.
    await tab.waitForTimeout(500);

    await tab.keyboard.press('ArrowLeft');
    await expect.poll(async () => shows(await focused(tab))).toBe(true);
    await tab.keyboard.type('z');
    expect((await focused(tab)).text).toBe('azb');
    expect(await websiteScroll(tab)).toBe(website);
    await tab.close();
  });

  it('brings back a field the document put the cursor in, after the app went to a page', async () => {
    const tab = await open('/focuses.html');
    await cursorIsIn(tab);
    expect(shows(await focused(tab))).toBe(true);
    await tab.evaluate(() =>
      (window as unknown as FormWindow).element.viewer
        .get('stage')
        .goToPage(2, { behavior: 'instant' }),
    );
    await frames(tab);
    expect(shows(await focused(tab))).toBe(false);

    await tab.keyboard.type('z');
    await expect.poll(async () => shows(await focused(tab))).toBe(true);
    expect((await focused(tab)).text).toBe('z');
    await tab.close();
  });

  it('leaves the view where it is while the caret shows', async () => {
    const tab = await open('/form.html');
    await cursorTo(tab, 'first');
    // Part of the field is above the pages' top edge, its text isn't.
    await pan(tab, 0, TOOLBAR_PX - 2 - (await focused(tab)).top);
    const before = await focused(tab);
    await tab.keyboard.type('z');
    await frames(tab);
    await tab.waitForTimeout(100);
    expect(await focused(tab)).toEqual({ ...before, text: 'z' });
    await tab.close();
  });

  it('goes to the caret of a text area larger than the view, not to its top', async () => {
    const tab = await open('/form.html');
    await tab.evaluate(() =>
      (window as unknown as FormWindow).element.viewer.get('stage').zoomTo(2),
    );
    await frames(tab);
    await cursorTo(tab, 'letter');
    /** Put the caret before line `line`, and the text area's top `top` px above the pages' edge. */
    const caretAt = async (line: number, top: number) => {
      await tab.evaluate((at) => {
        let area = document.activeElement as HTMLTextAreaElement;
        while (area.shadowRoot?.activeElement) {
          area = area.shadowRoot.activeElement as HTMLTextAreaElement;
        }
        const offset = area.value.indexOf(`line ${at}`);
        area.setSelectionRange(offset, offset);
      }, line);
      await pan(tab, 0, TOOLBAR_PX - top - (await focused(tab)).top);
    };
    const website = await websiteScroll(tab);

    // The view is 652 px tall and a line 37. Line 20 is 740 px down: hidden with 900 px of the
    // text area above the edge, which leaves enough of it to fill the view.
    await caretAt(20, 900);
    await tab.keyboard.type('z');
    await expect.poll(async () => (await focused(tab)).top).toBeGreaterThan(-740);
    expect((await focused(tab)).top).toBeLessThan(-100);

    // Line 40 is 1480 px down: with 100 px above the edge, the browser has to scroll down.
    await caretAt(40, 100);
    await tab.keyboard.type('z');
    await expect.poll(async () => (await focused(tab)).top).toBeLessThan(-740);
    expect(await websiteScroll(tab)).toBe(website);
    await tab.close();
  });
});
