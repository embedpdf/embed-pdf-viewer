/**
 * Typing where the cursor is out of view, in a real browser: the pages move until the caret shows,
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

const LAST_LINE = 43;
const LINES = Array.from({ length: LAST_LINE + 1 }, (_, line) => `line ${line}`).join('\\r');

/**
 * Six pages. The first has a field on the left and, beside it, a text area as tall as the page.
 * The second has a right-aligned field nearly as wide as the page, the third a field on the right.
 * `catalog` is what the document does as it opens.
 */
const fieldsPdf = (catalog = '') =>
  pdfOf([
    `<< /Type /Catalog /Pages 2 0 R ${catalog}
       /AcroForm << /Fields [3 0 R 4 0 R 5 0 R 12 0 R] /DA (/Helv 12 Tf 0 g) >> >>`,
    '<< /Type /Pages /Kids [6 0 R 7 0 R 8 0 R 9 0 R 10 0 R 11 0 R] /Count 6 >>',
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (first) /Rect [100 390 250 410] /F 4 /P 6 0 R
       /DA (/Helv 12 Tf 0 g) >>`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /Ff 4096 /T (letter) /V (${LINES})
       /Rect [300 40 560 750] /F 4 /P 6 0 R /DA (/Helv 12 Tf 0 g) >>`,
    `<< /Type /Annot /Subtype /Widget /FT /Tx /T (third) /Rect [400 390 550 410] /F 4 /P 8 0 R
       /DA (/Helv 12 Tf 0 g) >>`,
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [3 0 R 4 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [12 0 R] >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] /Annots [5 0 R] >>',
    ...Array(3).fill('<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'),
    `<< /Type /Annot /Subtype /Widget /FT /Tx /Q 2 /T (wide) /Rect [50 390 562 410] /F 4 /P 7 0 R
       /DA (/Helv 12 Tf 0 g) >>`,
  ]);

/** The viewer's toolbar, above the pages. */
const TOOLBAR_PX = 48;
const VIEWER = { width: 1100, height: 700 };
/** Where the viewer is on the website, which is scrolled to it. */
const VIEWER_TOP = 1200;
/** A line of the text area at zoom 2. */
const LINE_PX = 37;

/** A website taller than the window, scrolled to the viewer in the middle of it. */
const page = (pdf: Uint8Array) => `<!doctype html><html><head><meta charset="utf-8">
<title>typing out of view</title>
<style>
  body { margin: 0; padding: ${VIEWER_TOP}px 0; }
  #viewer { width: ${VIEWER.width}px; height: ${VIEWER.height}px; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  document.documentElement.scrollTop = ${VIEWER_TOP};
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

interface Box {
  x: number;
  y: number;
  width: number;
  height: number;
}

/** The viewer's plugins, as far as these tests ask them for something. */
interface ViewerWindow {
  element: {
    viewer: {
      commands: { execute(id: string): void };
      get(name: 'form'): { focus(field: { kind: 'fqn'; name: string }): boolean };
      get(name: 'stage'): {
        panBy(dx: number, dy: number): void;
        goToPage(pageIndex: number, options: { behavior: 'instant' }): void;
        zoomTo(zoom: number): void;
      };
      get(name: 'annotation'): {
        create(
          pageIndex: number,
          comment: {
            subtype: 'free-text';
            box: Box;
            contents: string;
            fontSize: number;
            rotation: number;
          },
        ): Promise<{ annotation: { ref: unknown } }>;
        text: { begin(ref: unknown): void };
      };
    };
  };
}

type TextControl = HTMLInputElement | HTMLTextAreaElement;

/** For the checks that wait on something: a busy machine is slow to get there. */
const PATIENT = { timeout: 15_000 };

/** The field or the comment with the cursor. */
const cursorField = (tab: Page) =>
  tab.locator('input:focus, textarea:focus, [contenteditable]:focus');

/** The field with the cursor: its box in the viewer's, and its text. */
const focused = (tab: Page) =>
  cursorField(tab).evaluate((field) => {
    const box = field.getBoundingClientRect();
    const viewer = document.querySelector('#viewer')!.getBoundingClientRect();
    return {
      left: Math.round(box.left - viewer.left),
      top: Math.round(box.top - viewer.top),
      right: Math.round(box.right - viewer.left),
      bottom: Math.round(box.bottom - viewer.top),
      text: (field as TextControl).value ?? field.textContent,
    };
  });

/** The caret of the comment with the cursor, in the viewer's box. */
const commentCaret = (tab: Page) =>
  cursorField(tab).evaluate((editor) => {
    // Chrome tells the selection inside a shadow root to the root alone.
    const root = editor.getRootNode() as unknown as { getSelection(): Selection };
    const { endContainer, endOffset } = root.getSelection().getRangeAt(0);
    const caret = document.createRange();
    caret.setStart(endContainer, endOffset);
    const { top, bottom } = caret.getClientRects()[0]!;
    const viewer = document.querySelector('#viewer')!.getBoundingClientRect();
    return { top: Math.round(top - viewer.top), bottom: Math.round(bottom - viewer.top) };
  });

const websiteScroll = (tab: Page) => tab.evaluate(() => window.scrollY);

/** Whether a field shows, at least in part: the browser scrolls no further than the caret. */
const shows = ({ left, top, right, bottom }: Awaited<ReturnType<typeof focused>>) =>
  right > 0 && left < VIEWER.width && bottom > TOOLBAR_PX && top < VIEWER.height;

/** Whether a caret shows whole; the browser rounds. */
const inView = ({ top, bottom }: Awaited<ReturnType<typeof commentCaret>>) =>
  top >= TOOLBAR_PX - 1 && bottom <= VIEWER.height + 1;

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
  /** Wait for a field to have the cursor and for the view to have followed it: it stands still. */
  const cursorIsIn = async (tab: Page) => {
    await cursorField(tab).waitFor({ state: 'attached' });
    await cursorField(tab).evaluate(async (field) => {
      let at = '';
      for (let still = 0; still < 10; still++) {
        await new Promise((done) => setTimeout(() => requestAnimationFrame(done), 40));
        const { x, y } = field.getBoundingClientRect();
        if (at !== `${x} ${y}`) still = 0;
        at = `${x} ${y}`;
      }
    });
  };
  const cursorTo = async (tab: Page, name: string) => {
    // Until the document's fields are read, there is none to put the cursor in.
    await tab.waitForFunction(
      (field) =>
        (window as unknown as ViewerWindow).element.viewer
          .get('form')
          .focus({ kind: 'fqn', name: field }),
      name,
    );
    await cursorIsIn(tab);
  };
  const zoomTo = async (tab: Page, zoom: number) => {
    await tab.evaluate(
      (level) => (window as unknown as ViewerWindow).element.viewer.get('stage').zoomTo(level),
      zoom,
    );
    await frames(tab);
  };
  const pan = async (tab: Page, dx: number, dy: number) => {
    await tab.evaluate(
      ([x, y]) => (window as unknown as ViewerWindow).element.viewer.get('stage').panBy(x!, y!),
      [dx, dy],
    );
    await frames(tab);
  };
  /** Move the pages until the field with the cursor starts `px` above the view. */
  const startAbove = async (tab: Page, px: number) =>
    pan(tab, 0, TOOLBAR_PX - px - (await focused(tab)).top);
  /** Put a comment on the first page, with the cursor before its text. */
  const writeComment = async (tab: Page, box: Box, contents: string, rotation = 0) => {
    await tab.evaluate(
      async ({ box, contents, rotation }) => {
        const annotation = (window as unknown as ViewerWindow).element.viewer.get('annotation');
        const comment = { subtype: 'free-text', box, contents, fontSize: 12, rotation } as const;
        const made = await annotation.create(0, comment);
        annotation.text.begin(made.annotation.ref);
      },
      { box, contents, rotation },
    );
    await cursorIsIn(tab);
    // The browser may have scrolled the website for the focus.
    await tab.evaluate((top) => scrollTo(0, top), VIEWER_TOP);
  };
  /** Paste, with no clipboard of the machine's involved. */
  const paste = (tab: Page, text: string) =>
    cursorField(tab).evaluate((field, pasted) => {
      const clipboardData = new DataTransfer();
      clipboardData.setData('text/plain', pasted);
      const init = { clipboardData, bubbles: true, composed: true, cancelable: true };
      field.dispatchEvent(new ClipboardEvent('paste', init));
    }, text);

  it.each([
    ['above', 'first', 1, 0, -900],
    ['below', 'third', 1, 0, 1200],
    ['to the left', 'first', 4, -3000, 0],
    ['to the right', 'third', 4, 3000, 0],
  ])('brings back a field %s', async (_, name, zoom, dx, dy) => {
    const tab = await open('/form.html');
    await zoomTo(tab, zoom);
    await cursorTo(tab, name);
    await pan(tab, dx, dy);
    expect(shows(await focused(tab))).toBe(false);
    const website = await websiteScroll(tab);

    // Shift alone types nothing.
    await tab.keyboard.press('Shift');
    await frames(tab);
    expect(shows(await focused(tab))).toBe(false);

    await tab.keyboard.type('z');
    await expect.poll(async () => shows(await focused(tab)), PATIENT).toBe(true);
    expect((await focused(tab)).text).toBe('z');
    expect(await websiteScroll(tab)).toBe(website);
    await tab.close();
  });

  it('brings back a field the user clicked and scrolled away from, for an arrow key too', async () => {
    const tab = await open('/form.html');
    await cursorTo(tab, 'first');
    const { left, top } = await focused(tab);
    const website = await websiteScroll(tab);
    await tab.mouse.click(left + 10, top + 10 + VIEWER_TOP - website);
    await tab.keyboard.type('ab');
    for (let notch = 0; notch < 6; notch++) await tab.mouse.wheel(0, 200);
    await expect.poll(async () => shows(await focused(tab)), PATIENT).toBe(false);
    // The wheel's scroll comes to rest.
    await tab.waitForTimeout(500);

    await tab.keyboard.press('ArrowLeft');
    await expect.poll(async () => shows(await focused(tab)), PATIENT).toBe(true);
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
      (window as unknown as ViewerWindow).element.viewer
        .get('stage')
        .goToPage(2, { behavior: 'instant' }),
    );
    await frames(tab);
    expect(shows(await focused(tab))).toBe(false);

    await tab.keyboard.type('z');
    await expect.poll(async () => shows(await focused(tab)), PATIENT).toBe(true);
    expect((await focused(tab)).text).toBe('z');
    await tab.close();
  });

  it('leaves the view where it is while the caret shows', async () => {
    const tab = await open('/form.html');
    await cursorTo(tab, 'first');
    // Part of the field is above the pages' top edge, its text isn't.
    await startAbove(tab, 2);
    const before = await focused(tab);
    await tab.keyboard.type('z');
    await cursorIsIn(tab);
    expect(await focused(tab)).toEqual({ ...before, text: 'z' });
    await tab.close();
  });

  /** Put the caret before a line of the text area with the cursor. */
  const caretBeforeLine = (tab: Page, line: number) =>
    cursorField(tab).evaluate((area, at) => {
      const { value } = area as HTMLTextAreaElement;
      const offset = value.indexOf(`line ${at}`);
      (area as HTMLTextAreaElement).setSelectionRange(offset, offset);
    }, line);

  it('goes to the caret of a text area larger than the view, not to its top', async () => {
    const tab = await open('/form.html');
    await zoomTo(tab, 2);
    await cursorTo(tab, 'letter');
    const website = await websiteScroll(tab);

    // The view is 652 px tall. Line 20 is 740 px down: hidden with 900 px of the text area above
    // the edge, which leaves enough of it to fill the view.
    await caretBeforeLine(tab, 20);
    await startAbove(tab, 900);
    await tab.keyboard.type('z');
    await expect.poll(async () => (await focused(tab)).top, PATIENT).toBeGreaterThan(-740);
    expect((await focused(tab)).top).toBeLessThan(-100);

    // Line 40 is 1480 px down: with 100 px above the edge, the browser has to scroll down.
    await caretBeforeLine(tab, 40);
    await startAbove(tab, 100);
    await tab.keyboard.type('z');
    await expect.poll(async () => (await focused(tab)).top, PATIENT).toBeLessThan(-740);
    expect(await websiteScroll(tab)).toBe(website);
    await tab.close();
  });

  const [toStart, toEnd] =
    process.platform === 'darwin'
      ? ['Meta+ArrowUp', 'Meta+ArrowDown']
      : ['Control+Home', 'Control+End'];

  it.each([
    ['the end is jumped to', 7, 180, LAST_LINE, (tab: Page) => tab.keyboard.press(toEnd!)],
    ['the start is jumped to', LAST_LINE, 1100, 0, (tab: Page) => tab.keyboard.press(toStart!)],
    ['22 lines go in', 7, 180, 29, (tab: Page) => tab.keyboard.insertText('Hi\n'.repeat(22))],
  ])(
    'follows the caret through a text area larger than the view when %s',
    async (_, from, above, to, move) => {
      const tab = await open('/form.html');
      await zoomTo(tab, 2);
      await cursorTo(tab, 'letter');
      // The line it starts from shows; the text area goes on above the view and below it.
      await caretBeforeLine(tab, from);
      await startAbove(tab, above);
      const website = await websiteScroll(tab);

      await move(tab);
      const caretLine = await cursorField(tab).evaluate((field) => {
        const area = field as HTMLTextAreaElement;
        return area.value.slice(0, area.selectionEnd).split('\n').length - 1;
      });
      expect(caretLine).toBe(to);
      const lineTop = async () => (await focused(tab)).top + LINE_PX * to;
      await expect.poll(lineTop, PATIENT).toBeLessThan(VIEWER.height);
      await expect.poll(lineTop, PATIENT).toBeGreaterThan(TOOLBAR_PX - LINE_PX);
      expect(await websiteScroll(tab)).toBe(website);
      await tab.close();
    },
  );

  it('shows what is typed on the right of a field wider than the view', async () => {
    const tab = await open('/form.html');
    await zoomTo(tab, 3);
    await cursorTo(tab, 'wide');
    await pan(tab, -350 - (await focused(tab)).left, 0);
    expect((await focused(tab)).right).toBeGreaterThan(VIEWER.width + 300);
    await tab.keyboard.type('z');
    // The text ends about 8 px before the field does.
    await expect
      .poll(async () => (await focused(tab)).right, PATIENT)
      .toBeLessThan(VIEWER.width + 20);
    expect((await focused(tab)).text).toBe('z');
    await tab.close();
  });

  const NOTE = { x: 100, y: 220, width: 100, height: 60 };

  it.each([
    ['above', 0, -1500],
    ['below', 0, 1500],
    ['to the left', -1500, 0],
  ])('brings back a comment %s that is pasted in', async (_, dx, dy) => {
    const tab = await open('/form.html');
    await zoomTo(tab, 3);
    await writeComment(tab, NOTE, 'note');
    await pan(tab, dx, dy);
    expect(shows(await focused(tab))).toBe(false);
    const website = await websiteScroll(tab);
    await paste(tab, 'Pasted ');
    await expect.poll(async () => shows(await focused(tab)), PATIENT).toBe(true);
    expect((await focused(tab)).text).toBe('Pasted note');
    expect(await websiteScroll(tab)).toBe(website);
    await tab.close();
  });

  it('leaves the view where it is for a paste in a comment that shows', async () => {
    const tab = await open('/form.html');
    await writeComment(tab, NOTE, 'note');
    const { left, top } = await focused(tab);
    await paste(tab, 'Pasted ');
    await cursorIsIn(tab);
    expect(await focused(tab)).toMatchObject({ left, top, text: 'Pasted note' });
    await tab.close();
  });

  it.each([
    ['typed', (tab: Page) => tab.keyboard.type('z')],
    ['pasted', (tab: Page) => paste(tab, 'z')],
  ])('goes to the caret of a comment that fills the view when text is %s', async (_, write) => {
    const tab = await open('/form.html');
    await zoomTo(tab, 2);
    await writeComment(tab, { x: 60, y: 40, width: 480, height: 700 }, 'word '.repeat(700));
    await startAbove(tab, 350);
    const { left, top, bottom } = await focused(tab);
    expect(top).toBeLessThan(TOOLBAR_PX);
    expect(bottom).toBeGreaterThan(VIEWER.height);
    const website = await websiteScroll(tab);

    // In the first lines, which are above the view, then in the last ones, below it.
    for (const offset of [200, 3400]) {
      await cursorField(tab).evaluate((editor, at) => {
        const text = document.createTreeWalker(editor, NodeFilter.SHOW_TEXT).nextNode()!;
        getSelection()!.setBaseAndExtent(text, at, text, at);
      }, offset);
      await startAbove(tab, 350);
      expect(inView(await commentCaret(tab))).toBe(false);
      await write(tab);
      await expect.poll(async () => inView(await commentCaret(tab)), PATIENT).toBe(true);
      expect((await focused(tab)).left).toBe(left);
      expect(await websiteScroll(tab)).toBe(website);
    }
    await tab.close();
  });

  describe('a paste in a comment smaller than its text', () => {
    /** Beside the text area, however it is turned. */
    const SMALL = { x: 60, y: 220, width: 200, height: 60 };

    /** Whether the caret is drawn, and not on a part of the text the comment cuts off. */
    const caretShows = (tab: Page) =>
      cursorField(tab).evaluate((editor) => {
        const root = editor.getRootNode() as ShadowRoot & { getSelection(): Selection };
        const { endContainer, endOffset } = root.getSelection().getRangeAt(0);
        const caret = document.createRange();
        caret.setStart(endContainer, endOffset);
        const { left, top, height, width } = caret.getClientRects()[0]!;
        // At the start of a line it is on the comment's edge, where a point counts as outside.
        return [-2, 0, 2].some((dx) =>
          [-2, 0, 2].some((dy) =>
            editor.contains(root.elementFromPoint(left + width / 2 + dx, top + height / 2 + dy)),
          ),
        );
      });
    const scrolled = (tab: Page) => cursorField(tab).evaluate((editor) => editor.scrollTop);

    it('keeps the website still for a multiline paste in a partly visible rotated comment', async () => {
      const tab = await open('/form.html');
      try {
        await tab.evaluate(() =>
          (window as unknown as ViewerWindow).element.viewer.commands.execute(
            'view:rotate-clockwise',
          ),
        );
        await frames(tab);
        await zoomTo(tab, 2);
        await writeComment(tab, { x: 150, y: 220, width: 200, height: 60 }, 'note');
        const { left, top } = await focused(tab);
        // The editor extends below the window. Its first line starts in view.
        await pan(tab, 420 - left, 300 - top);
        await cursorIsIn(tab);
        expect((await focused(tab)).bottom).toBeGreaterThan(VIEWER.height);
        expect(await caretShows(tab)).toBe(true);
        const website = await websiteScroll(tab);
        await paste(tab, 'line\n'.repeat(12) + 'last');
        await frames(tab);
        expect((await focused(tab)).text).toContain('last');
        expect(await scrolled(tab)).toBeGreaterThan(0);
        expect(await caretShows(tab)).toBe(true);
        expect(await websiteScroll(tab)).toBe(website);
      } finally {
        await tab.close();
      }
    });

    describe.each([
      ['as it is', 1, 0, 0],
      ['shrunk with the page', 0.5, 0, 0],
      ['enlarged with the page', 2, 0, 0],
      ['on a page turned to the right', 1, 1, 0],
      ['on a page upside down', 1, 2, 0],
      ['on a page turned to the left, shrunk', 0.5, 3, 0],
      ['turned by itself', 1, 0, 30],
      ['turned by itself on a turned page, shrunk', 0.5, 1, 200],
    ])('%s', (_, zoom, quarterTurns, rotation) => {
      const write = async (contents: string) => {
        const tab = await open('/form.html');
        for (let turn = 0; turn < quarterTurns; turn++) {
          await tab.evaluate(() =>
            (window as unknown as ViewerWindow).element.viewer.commands.execute(
              'view:rotate-clockwise',
            ),
          );
          await frames(tab);
        }
        await zoomTo(tab, zoom);
        await writeComment(tab, SMALL, contents, rotation);
        // Turning the pages can take it out of view.
        const { left, top, right, bottom } = await focused(tab);
        await pan(tab, (VIEWER.width - left - right) / 2, (VIEWER.height - top - bottom) / 2);
        expect(await caretShows(tab)).toBe(true);
        return tab;
      };

      it('scrolls the comment to the caret after a long text', async () => {
        const tab = await write('note');
        const website = await websiteScroll(tab);
        await paste(tab, `${'line\n'.repeat(12)}last`);
        await expect.poll(() => caretShows(tab), PATIENT).toBe(true);
        expect(await scrolled(tab)).toBeGreaterThan(0);
        expect(await websiteScroll(tab)).toBe(website);
        await tab.close();
      });

      it('leaves the comment where it is while the caret shows', async () => {
        const tab = await write('long note\n'.repeat(18));
        const website = await websiteScroll(tab);
        await paste(tab, 'A little longer');
        await frames(tab);
        expect((await focused(tab)).text).toContain('A little longer');
        expect(await caretShows(tab)).toBe(true);
        expect(await scrolled(tab)).toBe(0);
        expect(await websiteScroll(tab)).toBe(website);
        await tab.close();
      });
    });
  });
});
