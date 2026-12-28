/**
 * What a PDF asks of the viewer, with nothing set up: a website opens in a tab, a script's message
 * shows in the browser, the document opens on the page it names, and a submitted form's answers
 * reach `onSubmitted`. The `alert` config shows the messages the app's way and changes in place.
 * What the document asks without being asked itself, as it opens, happens only where the app's
 * rules (`plugins: { actions: { policy } }`) let it, whether a script or an action asks.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import type { Browser, BrowserContext, Page } from 'playwright-core';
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

const script = (code: string) =>
  `<< /S /JavaScript /JS (${code.replace(/[()]/g, (bracket) => `\\${bracket}`)}) >>`;

/**
 * Three pages. It opens on the third, and says something nobody asked for as it does. That page
 * has a website link, a link whose script shows three messages, a submit button and the field
 * whose answer it submits.
 */
const ASKING_PDF = pdfOf([
  `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [8 0 R 9 0 R] >>
     /OpenAction << /S /GoTo /D [5 0 R /XYZ 0 792 1] /Next ${script('app.alert("Use another reader");')} >> >>`,
  '<< /Type /Pages /Kids [3 0 R 4 0 R 5 0 R] /Count 3 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [6 0 R 7 0 R 8 0 R 9 0 R] >>',
  linkAnnotation(720, '<< /S /URI /URI (https://website.example.test/) >>'),
  linkAnnotation(
    680,
    script('app.alert("One", 3, 0, "Order form"); app.alert("Two"); app.alert("Three");'),
  ),
  `<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (send) /Rect [72 640 320 660] /F 4
     /P 5 0 R /MK << /BG [0.8 0.8 0.8] >>
     /A << /S /SubmitForm /F << /FS /URL /F (https://orders.example.test/) >> /Flags 4 >> >>`,
  `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Dana) /Rect [72 600 320 620] /F 4
     /P 5 0 R /DA (/Helv 12 Tf 0 g) >>`,
]);

/**
 * One page: a field that asks for everything when the cursor comes into it, another field, and a
 * button. The document puts the cursor in the asking field as it opens, and so does the button.
 */
const FOCUSING_PDF = pdfOf([
  `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R] >>
     /OpenAction ${script('this.getField("name").setFocus();')} >>`,
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [4 0 R 5 0 R 6 0 R] >>',
  `<< /Type /Annot /Subtype /Widget /FT /Tx /T (name) /V (Dana) /Rect [72 700 320 720] /F 4
     /P 3 0 R /DA (/Helv 12 Tf 0 g)
     /AA << /Fo ${script('app.alert("Here"); this.submitForm("https://orders.example.test/");')} >> >>`,
  `<< /Type /Annot /Subtype /Widget /FT /Tx /T (other) /Rect [72 660 320 680] /F 4
     /P 3 0 R /DA (/Helv 12 Tf 0 g) >>`,
  `<< /Type /Annot /Subtype /Widget /FT /Btn /Ff 65536 /T (go) /Rect [72 620 320 640] /F 4
     /P 3 0 R /MK << /BG [0.8 0.8 0.8] >> /A ${script('this.getField("name").setFocus();')} >>`,
]);

/**
 * Eleven pages, a field on the first and one on the last. The document puts the cursor in the
 * field `name` as it opens. The first page's field asks for the second page once it has it.
 */
const focusingPdf = (name: 'near' | 'far') => {
  const pages = Array.from({ length: 11 }, (_, index) => `${index + 5} 0 R`);
  return pdfOf([
    `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [3 0 R 4 0 R] >>
       /OpenAction ${script(`this.getField("${name}").setFocus();`)} >>`,
    `<< /Type /Pages /Kids [${pages.join(' ')}] /Count 11 >>`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (near) /Rect [72 700 320 720] /F 4 /P 5 0 R
       /DA (/Helv 12 Tf 0 g) /AA << /Fo ${script('this.pageNum = 1;')} >> >>`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (far) /Rect [72 700 320 720] /F 4 /P 15 0 R
       /DA (/Helv 12 Tf 0 g) >>`,
    ...pages.map((_, index) => {
      const fields = index === 0 ? '/Annots [3 0 R]' : index === 10 ? '/Annots [4 0 R]' : '';
      return `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] ${fields} >>`;
    }),
  ]);
};

/**
 * Two pages. Its start-up script fills in a field, and asks for a message and a print; its
 * opening action goes to the second page and prints too.
 */
const STARTING_PDF = pdfOf([
  `<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R] >>
     /Names << /JavaScript << /Names [(start) ${script(
       'this.getField("date").value = "Today"; app.alert("Welcome"); this.print();',
     )}] >> >>
     /OpenAction << /S /GoTo /D [4 0 R /Fit] /Next << /S /Named /N /Print >> >> >>`,
  '<< /Type /Pages /Kids [3 0 R 4 0 R] /Count 2 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [5 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
  `<< /Type /Annot /Subtype /Widget /FT /Tx /T (date) /Rect [72 600 320 620] /F 4
     /P 3 0 R /DA (/Helv 12 Tf 0 g) >>`,
]);

/** A viewer of a PDF, the asking one if not said; `config` is the page's own source. */
const pageWith = (
  config: string,
  pdf = ASKING_PDF,
) => `<!doctype html><html><head><meta charset="utf-8">
<title>what a PDF asks</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1100px; height: 760px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  const bytes = ${bytesSource(pdf)};
  window.seen = [];
  window.alert = (message) => window.seen.push('browser ' + message);
  window.showAs = (label) => (message, { title, documentId }) =>
    window.seen.push([label, documentId, title, message].join(' | '));
  window.element = EmbedPDF.init({
    target: '#viewer',
    theme: 'light',
    ${config}
  });
</script>
</body></html>`;

const plainPage = pageWith("documents: [{ src: bytes, id: 'a', name: 'A' }],");
/** Two documents, the app's own messages, and a page the app goes to in one of them. */
const appPage = pageWith(`
    documents: [{ src: bytes, id: 'a', name: 'A' }, { src: bytes.slice(), id: 'b', name: 'B' }],
    alert: window.showAs('app'),
    onReady: (viewer) => {
      viewer.documents.onOpened(({ documentId }) => {
        const own = viewer.forDocument(documentId);
        own.get('form').onSubmitted(({ entries, url, method, format }) =>
          window.seen.push([documentId, JSON.stringify(entries), url, method, format].join(' | ')),
        );
        if (documentId === 'b') own.get('stage').goToPage(1);
      });
    },`);

/** The form that moves the cursor, and what it sends. */
const focusPage = pageWith(
  `
    documents: [{ src: bytes, id: 'a', name: 'A' }],
    onReady: (viewer) => {
      viewer.documents.onOpened(({ documentId }) => {
        viewer.forDocument(documentId).get('form')
          .onSubmitted(({ url }) => window.seen.push('submitted to ' + url));
      });
    },`,
  FOCUSING_PDF,
);

/** A viewer whose app goes to a page of its own as soon as the document's opening actions ran. */
const leavingPage = (name: 'near' | 'far', pageIndex: number) =>
  pageWith(
    `
    documents: [{ src: bytes, id: 'a', name: 'A' }],
    onReady: (viewer) => {
      viewer.documents.onOpened(({ documentId }) => {
        const own = viewer.forDocument(documentId);
        own.get('actions').onOpenSequenceCompleted(() =>
          own.get('stage').goToPage(${pageIndex}, { behavior: 'instant' }),
        );
      });
    },`,
    focusingPdf(name),
  );

/** The document that does things by itself, under the app's rules; a print is seen, not printed. */
const startingPage = (policy: string) =>
  pageWith(
    `
    documents: [{ src: bytes, id: 'a', name: 'A' }],
    printer: {
      stage: async () => ({ print: async () => void window.seen.push('printed'), destroy() {} }),
    },
    plugins: { actions: { policy: ${policy} } },`,
    STARTING_PDF,
  );

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    /** What the user would have seen, or the app got, in order. */
    seen: string[];
    showAs(label: string): (message: string, context: any) => unknown;
  }
}

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('what a PDF asks of the viewer', () => {
  let host: ViewerHost;
  let browser: Browser;
  let context: BrowserContext;
  /** The addresses that opened in a browser tab. */
  const opened: string[] = [];

  beforeAll(async () => {
    host = await serveViewer({
      '/plain.html': plainPage,
      '/app.html': appPage,
      '/focus.html': focusPage,
      '/near.html': leavingPage('near', 2),
      '/far.html': leavingPage('far', 9),
      '/start.html': startingPage('{}'),
      '/start-allowed.html': startingPage(
        "{ print: { lifecycle: 'allow' }, alert: { lifecycle: 'allow' } }",
      ),
      '/start-blocked.html': startingPage("{ javascript: { lifecycle: 'block' } }"),
    });
    browser = await launchChromium();
    context = await browser.newContext({ viewport: { width: 1100, height: 760 } });
    // A new tab asks for its address: nothing in this test may reach another host.
    await context.route('**/*', (route) => {
      const url = route.request().url();
      if (url.startsWith(host.origin)) return route.continue();
      opened.push(url);
      return route.abort();
    });
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  const open = async (path: string): Promise<Page> => {
    const tab = await context.newPage();
    await tab.goto(`${host.origin}${path}`);
    await waitForDocument(tab);
    await frames(tab);
    return tab;
  };
  const pageOf = (tab: Page, documentId: string) =>
    tab.evaluate(
      (id) => window.element.viewer.forDocument(id).get('stage').getCurrentPageIndex(),
      documentId,
    );
  /** The middle of a link on the page that shows: the website (0) or the script (1). */
  const linkAt = async (tab: Page, index: number) => {
    const link = tab.locator('a[role="link"]').nth(index);
    await link.waitFor();
    const box = (await link.boundingBox())!;
    return { x: box.x + box.width / 2, y: box.y + box.height / 2 };
  };
  /** What was seen since the last time asked: `count` things at least, or none at all. */
  const seen = async (tab: Page, count = 1) => {
    if (count === 0) await tab.waitForTimeout(200);
    else await tab.waitForFunction((least) => window.seen.length >= least, count);
    return tab.evaluate(() => window.seen.splice(0));
  };

  it('opens on its page, a website in a tab and a message in the browser', async () => {
    const tab = await open('/plain.html');
    await expect.poll(() => pageOf(tab, 'a')).toBe(2);
    // What it said as it opened is left out.
    expect(await seen(tab, 0)).toEqual([]);

    const website = await linkAt(tab, 0);
    const newTab = context.waitForEvent('page');
    await tab.mouse.click(website.x, website.y);
    await (await newTab).close();
    expect(opened.splice(0)).toEqual(['https://website.example.test/']);

    const messages = await linkAt(tab, 1);
    await tab.mouse.click(messages.x, messages.y);
    expect(await seen(tab, 3)).toEqual(['browser One', 'browser Two', 'browser Three']);
    await tab.close();
  });

  it('gives the app each message with its title and document, also after a tab switch', async () => {
    const tab = await open('/app.html');
    await expect.poll(() => pageOf(tab, 'a')).toBe(2);
    expect(await seen(tab, 0)).toEqual([]);

    const switchTo = async (documentId: string) => {
      await tab.evaluate((id) => window.element.viewer.documents.setActive(id), documentId);
      await tab.waitForTimeout(300);
      await waitForDocument(tab);
      await frames(tab);
    };
    await switchTo('b');
    await switchTo('a');
    const messages = await linkAt(tab, 1);
    await tab.mouse.click(messages.x, messages.y);
    expect(await seen(tab, 3)).toEqual([
      'app | a | Order form | One',
      'app | a |  | Two',
      'app | a |  | Three',
    ]);

    // In place: the next message goes to another function, then to the browser.
    await tab.evaluate(() => void ((window.element as any).alert = window.showAs('later')));
    await tab.mouse.click(messages.x, messages.y);
    expect((await seen(tab, 3))[0]).toBe('later | a | Order form | One');
    await tab.evaluate(() => void ((window.element as any).alert = null));
    await tab.mouse.click(messages.x, messages.y);
    expect((await seen(tab, 3))[0]).toBe('browser One');
    await tab.close();
  });

  it('gives the app a submitted form’s answers, from the document it is in', async () => {
    const tab = await open('/app.html');
    await expect.poll(() => pageOf(tab, 'a')).toBe(2);
    const messages = await linkAt(tab, 1);
    const website = await linkAt(tab, 0);
    // The button is one row below the script's link, as that is below the website's.
    await tab.mouse.click(messages.x, messages.y + (messages.y - website.y));
    expect(await seen(tab)).toEqual([
      'a | [{"name":"name","value":"Dana"}] | https://orders.example.test/ | post | html',
    ]);
    expect(opened.splice(0)).toEqual([]);

    // The app went to a page of the other document as it opened: the document's own gives way.
    await tab.evaluate(() => window.element.viewer.documents.setActive('b'));
    await tab.waitForTimeout(500);
    await waitForDocument(tab);
    await tab.waitForTimeout(500);
    expect(await pageOf(tab, 'b')).toBe(1);
    await tab.close();
  });

  // The first field's focus script runs, and the last page's field comes in, once the app is on a
  // page of its own.
  it.each([
    ['/near.html', 2, 'near'],
    ['/far.html', 9, null],
  ])(
    'stays on the page the app chose, whatever a field the cursor goes to does (%s)',
    async (path, page, cursor) => {
      const tab = await open(path);
      await expect.poll(() => pageOf(tab, 'a')).toBe(page);
      await tab.waitForTimeout(500);
      expect(await pageOf(tab, 'a')).toBe(page);
      const cursorIn = await tab.evaluate(
        () => window.element.viewer.forDocument('a').get('form').getFocusedField()?.name ?? null,
      );
      expect(cursorIn).toBe(cursor);
      await tab.close();
    },
  );

  it('counts a cursor the document moved as nobody’s, and one a click moved as the user’s', async () => {
    const tab = await open('/focus.html');
    const cursorIn = () =>
      tab.evaluate(
        () => window.element.viewer.forDocument('a').get('form').getFocusedField()?.name ?? null,
      );
    await expect.poll(cursorIn).toBe('name');
    // Nobody is there as it opens: no message, and nothing is sent.
    expect(await seen(tab, 0)).toEqual([]);

    const box = (await tab.evaluate(() => {
      let root: Element | null = document.activeElement;
      while (root?.shadowRoot?.activeElement) root = root.shadowRoot.activeElement;
      const { x, y, width, height } = root!.getBoundingClientRect();
      return { x: x + width / 2, y: y + height / 2, height };
    }))!;
    // Each box is two box heights below the one before it.
    await tab.mouse.click(box.x, box.y + 2 * box.height);
    await expect.poll(cursorIn).toBe('other');
    expect(await seen(tab, 0)).toEqual([]);
    await tab.mouse.click(box.x, box.y + 4 * box.height);
    await expect.poll(cursorIn).toBe('name');
    expect(await seen(tab, 2)).toEqual([
      'browser Here',
      'submitted to https://orders.example.test/',
    ]);
    await tab.close();
  });

  // Nobody clicked: what happens is the document's own doing, and the rules decide about it.
  it.each([
    ['fills in a field', '/start.html', 'Today', []],
    [
      'says and prints too, once it may',
      '/start-allowed.html',
      'Today',
      ['browser Welcome', 'printed', 'printed'],
    ],
    ['does nothing once its scripts may not run', '/start-blocked.html', '', []],
  ])('a start-up script %s as the document opens', async (_what, path, date, asked) => {
    const tab = await open(path);
    // The opening action is no script: it goes to its page whatever the rule for scripts.
    await expect.poll(() => pageOf(tab, 'a')).toBe(1);
    expect(await seen(tab, asked.length)).toEqual(asked);
    expect(await seen(tab, 0)).toEqual([]);
    const value = await tab.evaluate(
      () => window.element.viewer.forDocument('a').get('form').getSnapshot().fields[0].value,
    );
    expect(value).toBe(date);
    await tab.close();
  });
});
