/**
 * The outline of a document whose titles read right to left, in a viewer that reads left to
 * right: the tree lies right to left (each title starts at the right, beside its arrow, and a
 * child is indented from the right), the arrow keys follow it, and a row's menu stays the
 * viewer's way. An outline of left-to-right titles lies left to right.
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
  settle,
  waitForDocument,
  type ViewerHost,
} from './helpers/viewer-host';

/** `text` as a PDF text string: UTF-16BE with its byte order mark, in hex. */
const textString = (text: string): string =>
  `<FEFF${[...Array(text.length).keys()]
    .map((at) => text.charCodeAt(at).toString(16).padStart(4, '0'))
    .join('')}>`;

/**
 * A PDF of one page whose outline is `first`, open, with `child` under it, then `last`; every
 * item goes to the page.
 */
function pdfWithOutline(first: string, child: string, last: string): Buffer {
  const entry = (title: string, rest: string) =>
    `<< /Title ${textString(title)} /Dest [3 0 R /Fit] ${rest} >>`;
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Outlines 4 0 R >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    '<< /Type /Outlines /First 5 0 R /Last 7 0 R /Count 3 >>',
    entry(first, '/Parent 4 0 R /Next 7 0 R /First 6 0 R /Last 6 0 R /Count 1'),
    entry(child, '/Parent 5 0 R'),
    entry(last, '/Parent 4 0 R /Prev 5 0 R'),
  ];
  let body = '%PDF-1.7\n';
  const offsets: number[] = [];
  objects.forEach((object, index) => {
    offsets.push(body.length);
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return Buffer.from(body, 'latin1');
}

const page = (src: string) => `<!doctype html><html><head><meta charset="utf-8">
<title>outline direction</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1100px; height: 700px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  window.element = EmbedPDF.init({ target: '#viewer', src: '${src}', locale: 'en' });
</script>
</body></html>`;

const HEBREW = ['פרק ראשון', 'מבוא', 'נספח PDF'] as const;
const ENGLISH = ['Chapter one', 'Introduction', 'Appendix'] as const;

const PAGES = {
  '/hebrew.pdf': pdfWithOutline(...HEBREW),
  '/english.pdf': pdfWithOutline(...ENGLISH),
  '/hebrew.html': page('/hebrew.pdf'),
  '/english.html': page('/english.pdf'),
};

interface Edges {
  readonly left: number;
  readonly right: number;
}

/** A row on screen: the edges of its title's words and of its arrow, and whether it's open. */
interface RowOnScreen {
  readonly title: string;
  readonly expanded: string | null;
  readonly text: Edges;
  readonly arrow: Edges;
}

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('outline direction', () => {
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

  /** Open a page with the outline panel showing. */
  const open = async (path: string): Promise<Page> => {
    const tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await tab.goto(`${host.origin}${path}`);
    await waitForDocument(tab);
    await tab.evaluate(() => window.element.viewer.commands.execute('panel:outline'));
    await tab.waitForFunction(() => window.element.shadowRoot!.querySelector('[role="treeitem"]'));
    await settle(tab);
    return tab;
  };

  const rowsOf = (tab: Page): Promise<RowOnScreen[]> =>
    tab.evaluate(() =>
      [...window.element.shadowRoot!.querySelectorAll('[role="treeitem"]')].map((row) => {
        const edges = ({ left, right }: DOMRect) => ({ left, right });
        const title = row.querySelector('button + span')!;
        const words = document.createRange();
        words.selectNodeContents(title);
        return {
          title: title.textContent!,
          expanded: row.getAttribute('aria-expanded'),
          text: edges(words.getBoundingClientRect()),
          arrow: edges(row.querySelector('button')!.getBoundingClientRect()),
        };
      }),
    );

  it('lies right to left when the titles read that way, in an English viewer', async () => {
    const tab = await open('/hebrew.html');
    const [chapter, intro, appendix] = await rowsOf(tab);
    expect([chapter!.title, intro!.title, appendix!.title]).toEqual(HEBREW);
    for (const row of [chapter!, intro!, appendix!]) {
      // The title starts right beside its arrow, which is on its right.
      expect(row.arrow.left).toBeGreaterThanOrEqual(row.text.right);
      expect(row.arrow.left - row.text.right).toBeLessThan(6);
    }
    expect(intro!.text.right).toBeLessThan(chapter!.text.right);
    expect(appendix!.text.right).toBeCloseTo(chapter!.text.right, 0);

    // The arrow away from the children closes the chapter, the arrow toward them opens it.
    await tab.evaluate(() =>
      window.element.shadowRoot!.querySelector<HTMLElement>('[role="tree"]')!.focus(),
    );
    await tab.keyboard.press('Home');
    await tab.keyboard.press('ArrowRight');
    await frames(tab);
    expect((await rowsOf(tab)).map((row) => row.expanded)).toEqual(['false', null]);
    await tab.keyboard.press('ArrowLeft');
    await frames(tab);
    expect((await rowsOf(tab)).map((row) => row.expanded)).toEqual(['true', null, null]);

    // The row's menu is the viewer's: its words read left to right.
    await tab.evaluate(() =>
      window.element
        .shadowRoot!.querySelector<HTMLElement>('[role="treeitem"] [aria-haspopup="menu"]')!
        .click(),
    );
    await tab.waitForFunction(() =>
      window.element.shadowRoot!.querySelector('[role="treeitem"] [role="menu"]'),
    );
    expect(
      await tab.evaluate(
        () =>
          getComputedStyle(
            window.element.shadowRoot!.querySelector('[role="treeitem"] [role="menu"]')!,
          ).direction,
      ),
    ).toBe('ltr');
    await tab.close();
  });

  it('lies left to right when the titles do', async () => {
    const tab = await open('/english.html');
    const [chapter, intro] = await rowsOf(tab);
    expect(chapter!.title).toBe(ENGLISH[0]);
    expect(chapter!.arrow.right).toBeLessThanOrEqual(chapter!.text.left);
    expect(intro!.text.left).toBeGreaterThan(chapter!.text.left);
    await tab.close();
  });
});
