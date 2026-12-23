/**
 * The cursor goes where a comment's text goes: a note placed with the Comment tool opens the
 * comments panel with the cursor in its box, so typing writes the comment, and the Comment button
 * does the same for an annotation nobody has commented on. Notes the app makes open nothing, and
 * neither does a viewer where people can't write comments.
 *
 * On a phone the touch that asks for the cursor raises the keyboard, and what's typed in stays
 * above it: in a sheet, a panel beside the pages and a dialog. A viewer in the middle of a website
 * can be low on the screen: the website scrolls it up as the keyboard comes, and is the user's to
 * scroll after that. The keyboard is played by the browser's own word for what's visible
 * (`visualViewport`), as iOS Safari reports it; the window stays as tall as it was.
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

const page = (config: unknown = {}) => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>comment typing</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; inset: 0; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  window.element = EmbedPDF.init({
    target: '#viewer',
    src: '/sample.pdf',
    theme: 'light',
    ...${JSON.stringify(config)},
  });
</script>
</body></html>`;

/** A website with the viewer as one part of it, between its text. `holder` styles what it's in. */
const website = (holder = '') => `<!doctype html><html><head><meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>a website</title>
<style>
  html { scroll-behavior: smooth; }
  body { margin: 0; }
  #holder { ${holder} }
  #viewer { display: block; height: 560px; }
  .text { height: 1500px; }
</style></head>
<body>
<div id="holder">
  <div class="text">Before the viewer</div>
  <div id="viewer"></div>
  <div class="text">After the viewer</div>
</div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  window.element = EmbedPDF.init({ target: '#viewer', src: '/sample.pdf', theme: 'light' });
</script>
</body></html>`;

const PAGES = {
  '/default.html': page(),
  '/no-writing.html': page({ features: { 'comments.writing': false } }),
  '/website.html': website(),
  // As a website from before doctypes, which browsers lay out in another mode.
  '/old.html': website().replace('<!doctype html>', ''),
  '/scroller.html': website('position: fixed; inset: 0; overflow-y: auto; transform: scale(1)'),
  '/still.html': website('position: fixed; inset: -1100px 0 0; overflow: hidden'),
};

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    fieldsFocusedInPress: number;
  }
}

type Ref = { kind: 'objectNumber'; objectNumber: number };

/** The boxes' placeholders, in English: on an annotation without a comment, and on one with. */
const ADD = 'Add a comment…';
const REPLY = 'Reply…';

/** The placeholder of the field that has focus, looking into the shadow root. */
const focusedField = (tab: Page) =>
  tab.evaluate(() => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    return active?.getAttribute('placeholder') ?? null;
  });

/** Wait until the field with `placeholder` has focus: the panel's code loads on its first open. */
const untilFocused = (tab: Page, placeholder: string) =>
  tab.waitForFunction(
    (wanted) => {
      let active: Element | null = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      return active?.getAttribute('placeholder') === wanted;
    },
    placeholder,
    { timeout: 20_000 },
  );

const commentsOpen = (tab: Page) =>
  tab.evaluate(() => window.element.viewer.get('shell').isOpen('comments') as boolean);

/** What the document's notes say, in order. */
const notes = (tab: Page): Promise<string[]> =>
  tab.evaluate(() =>
    window.element.viewer
      .get('annotation')
      .list({ subtype: 'text' })
      .map((note: { contents?: string | null }) => note.contents ?? ''),
  );

const untilNotes = (tab: Page, count: number) =>
  tab.waitForFunction(
    (wanted) => window.element.viewer.get('annotation').list({ subtype: 'text' }).length === wanted,
    count,
    { timeout: 10_000 },
  );

/** Pick the Comment tool and press the page at (x, y). */
async function placeNote(tab: Page, x: number, y: number): Promise<void> {
  await tab.evaluate(() => window.element.viewer.commands.execute('tool:note'));
  await frames(tab);
  await tab.mouse.click(x, y);
}

/** Make an annotation on the first page from code. */
const create = (tab: Page, fields: Record<string, unknown>): Promise<Ref> =>
  tab.evaluate(async (draft) => {
    const { annotation } = await window.element.viewer.get('annotation').create(0, draft);
    return annotation.ref;
  }, fields);

/**
 * Count the text fields focused while a press is being handled, promises it settles included: iOS
 * raises its keyboard for those, and for none focused in a later task.
 */
function countFieldsFocusedInPress(): void {
  window.fieldsFocusedInPress = 0;
  let inPress = false;
  const after = new MessageChannel();
  after.port1.onmessage = () => (inPress = false);
  for (const type of ['pointerup', 'click']) {
    window.addEventListener(
      type,
      () => {
        inPress = true;
        after.port2.postMessage(null);
      },
      true,
    );
  }
  const focus = HTMLElement.prototype.focus;
  HTMLElement.prototype.focus = function (options) {
    if (inPress && (this instanceof HTMLInputElement || this.isContentEditable)) {
      window.fieldsFocusedInPress += 1;
    }
    focus.call(this, options);
  };
}

/** Bring the on-screen keyboard up, leaving `height` px of the window in view; `null` puts it away. */
async function keyboard(tab: Page, height: number | null): Promise<void> {
  await tab.evaluate((visible) => {
    const view = window.visualViewport!;
    if (visible === null) delete (view as { height?: number }).height;
    else Object.defineProperty(view, 'height', { configurable: true, get: () => visible });
    view.dispatchEvent(new Event('resize'));
  }, height);
  await frames(tab);
}

/** Where the focused field is in the window. */
const focusedBox = (tab: Page) =>
  tab.evaluate(() => {
    let active: Element | null = document.activeElement;
    while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
    const box = active!.getBoundingClientRect();
    return { top: box.top, bottom: box.bottom };
  });

/** The comments panel's frame: how it opens, and where it is once it's done sliding. */
const panelFrame = (tab: Page) =>
  tab.evaluate(async () => {
    const panel = window.element.shadowRoot!.querySelector<HTMLElement>(
      '[data-epdf-panel="comments"]',
    );
    if (!panel) return null;
    await Promise.allSettled(panel.getAnimations().map((animation) => animation.finished));
    const box = panel.getBoundingClientRect();
    return { present: panel.dataset.present, top: box.top, bottom: box.bottom };
  });

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('writing a comment', () => {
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

  const open = async (
    path = '/default.html',
    width = 1280,
    options: { touch?: boolean } = {},
  ): Promise<Page> => {
    const tab = await browser.newPage({
      viewport: { width, height: 800 },
      ...(options.touch ? { hasTouch: true, isMobile: true } : {}),
    });
    if (options.touch) await tab.addInitScript(countFieldsFocusedInPress);
    await tab.goto(`${host.origin}${path}`);
    await waitForDocument(tab);
    await frames(tab);
    return tab;
  };

  it('puts the cursor in the box of a note placed with the Comment tool', async () => {
    const tab = await open();
    await placeNote(tab, 600, 500);
    await untilFocused(tab, ADD);
    expect(await commentsOpen(tab)).toBe(true);
    await tab.keyboard.type('hello');
    await tab.keyboard.press('Enter');
    // Said: the box is for a reply now, and the cursor stays in it.
    await untilFocused(tab, REPLY);
    expect(await notes(tab)).toEqual(['hello']);

    // The next note, with the panel open already.
    await placeNote(tab, 600, 600);
    await untilFocused(tab, ADD);
    await tab.keyboard.type('again');
    await tab.keyboard.press('Enter');
    await untilFocused(tab, REPLY);
    expect((await notes(tab)).sort()).toEqual(['again', 'hello']);
    await tab.close();
  });

  it('keeps the cursor in the box after a press on Send', async () => {
    const tab = await open();
    await placeNote(tab, 600, 500);
    await untilFocused(tab, ADD);
    await tab.keyboard.type('hello');
    const send = await tab.evaluate(() => {
      let active: Element | null = document.activeElement;
      while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
      return active!.parentElement!.querySelector('button')!.getBoundingClientRect().toJSON();
    });
    await tab.mouse.click(send.x + send.width / 2, send.y + send.height / 2);
    await untilFocused(tab, REPLY);
    expect(await notes(tab)).toEqual(['hello']);
    await tab.close();
  });

  it('opens nothing for a note the app makes, or one that undo brings back', async () => {
    const tab = await open();
    await create(tab, { subtype: 'text', rect: { x: 100, y: 100, width: 20, height: 20 } });
    await untilNotes(tab, 1);
    await frames(tab);
    expect(await commentsOpen(tab)).toBe(false);

    await placeNote(tab, 600, 500);
    await untilFocused(tab, ADD);
    await tab.evaluate(() => window.element.viewer.get('shell').close('comments'));
    await tab.evaluate(() => window.element.viewer.commands.execute('history:undo'));
    await untilNotes(tab, 1);
    await tab.evaluate(() => window.element.viewer.commands.execute('history:redo'));
    await untilNotes(tab, 2);
    await frames(tab);
    expect(await commentsOpen(tab)).toBe(false);
    await tab.close();
  });

  it('opens nothing where people cannot write comments', async () => {
    const tab = await open('/no-writing.html');
    await placeNote(tab, 600, 500);
    await untilNotes(tab, 1);
    await frames(tab);
    expect(await commentsOpen(tab)).toBe(false);
    await tab.close();
  });

  it('asks for the first comment from the Comment button, and only for the first', async () => {
    const tab = await open();
    const rect = { x: 100, y: 200, width: 80, height: 60 };
    const ref = await create(tab, { subtype: 'square', rect });
    const comment = () =>
      tab.evaluate((target) => {
        window.element.viewer.get('annotation').selection.select([target]);
        return window.element.viewer.commands.execute('annotation:comment');
      }, ref);
    await comment();
    await untilFocused(tab, ADD);
    await tab.keyboard.type('too wide');
    await tab.keyboard.press('Enter');
    await untilFocused(tab, REPLY);

    // One that has a comment opens to be read.
    await tab.evaluate(() => window.element.viewer.get('shell').close('comments'));
    await frames(tab);
    await comment();
    await frames(tab);
    expect(await commentsOpen(tab)).toBe(true);
    expect(await focusedField(tab)).toBeNull();
    await tab.close();
  });

  describe('above the on-screen keyboard', () => {
    /** What the keyboard leaves of the window's 800 px. */
    const VISIBLE = 430;

    /** Twelve comments, so a new one is at the end of a list that scrolls. */
    const fill = async (tab: Page) => {
      for (let index = 0; index < 12; index += 1) {
        const rect = { x: 40 + index * 30, y: 60 + index * 20, width: 20, height: 20 };
        await create(tab, { subtype: 'text', rect, contents: `Comment ${index + 1}` });
      }
      await untilNotes(tab, 12);
    };

    /** The box typed in is in view. */
    const expectInView = async (tab: Page) => {
      await tab.waitForFunction(
        (visible) => {
          let active: Element | null = document.activeElement;
          while (active?.shadowRoot?.activeElement) active = active.shadowRoot.activeElement;
          const box = active!.getBoundingClientRect();
          return box.top > 0 && box.bottom <= visible;
        },
        VISIBLE,
        { timeout: 5_000 },
      );
    };

    it('keeps the box in a phone sheet in view, and rests the sheet where it was after', async () => {
      const tab = await open('/default.html', 375);
      await fill(tab);
      await placeNote(tab, 180, 330);
      await untilFocused(tab, ADD);
      await frames(tab);
      const before = (await panelFrame(tab))!;
      expect(before.present).toBe('sheet');

      await keyboard(tab, VISIBLE);
      await expectInView(tab);
      const typing = (await panelFrame(tab))!;
      // Taller, and on behind the keyboard: nothing of the pages shows between the two.
      expect(typing.top).toBeLessThan(before.top);
      expect(Math.round(typing.bottom)).toBe(800);

      await tab.keyboard.type('hello');
      await tab.keyboard.press('Enter');
      await untilFocused(tab, REPLY);
      await expectInView(tab);

      await keyboard(tab, null);
      expect(Math.round((await panelFrame(tab))!.top)).toBe(Math.round(before.top));
      // The comment just written is still in view.
      const box = await focusedBox(tab);
      expect(box.top).toBeGreaterThan(before.top);
      expect(box.bottom).toBeLessThanOrEqual(800);
      await tab.close();
    });

    it.each([
      ['a panel over the pages', 800, 'overlay'],
      ['a panel beside the pages', 1280, 'dock'],
    ])('keeps the box in %s in view', async (_name, width, present) => {
      const tab = await open('/default.html', width);
      await fill(tab);
      await placeNote(tab, 380, 330);
      await untilFocused(tab, ADD);
      expect((await panelFrame(tab))!.present).toBe(present);
      await keyboard(tab, VISIBLE);
      await expectInView(tab);
      await keyboard(tab, null);
      const padding = await tab.evaluate(
        () =>
          window.element.shadowRoot!.querySelector<HTMLElement>('[data-epdf-panel="comments"]')!
            .style.paddingBottom,
      );
      expect(padding).toBe('');
      await tab.close();
    });

    describe('in the middle of a website', () => {
      /** Where the viewer's top is in the window. */
      const viewerTop = (tab: Page) =>
        tab.evaluate(() => Math.round(window.element.getBoundingClientRect().top));

      /** Scroll the website until the viewer's top is `top` px down the window. */
      const scrollViewerTo = async (tab: Page, top: number) => {
        await tab.evaluate((wanted) => {
          const by = window.element.getBoundingClientRect().top - wanted;
          for (const box of [document.querySelector('#holder')!, document.scrollingElement!]) {
            box.scrollBy({ top: by, behavior: 'instant' });
          }
        }, top);
        await frames(tab);
        expect(await viewerTop(tab)).toBe(top);
      };

      it.each([
        ['a phone sheet', 375, 180, 'sheet', '/website.html'],
        ['a panel over the pages', 800, 380, 'overlay', '/website.html'],
        ['a panel beside the pages', 1280, 900, 'dock', '/website.html'],
        ['a panel in a part of the page that scrolls', 800, 380, 'overlay', '/scroller.html'],
        ['a panel on a page without a doctype', 800, 380, 'overlay', '/old.html'],
      ])('scrolls the box in %s into view', async (_name, width, x, present, path) => {
        const tab = await open(path, width);
        // The keyboard covers all but the viewer's toolbar.
        await scrollViewerTo(tab, 380);
        await fill(tab);
        await placeNote(tab, x, 600);
        await untilFocused(tab, ADD);
        await frames(tab);
        expect((await panelFrame(tab))!.present).toBe(present);
        // The box is in view: opening the panel moves nothing on the website.
        expect(await viewerTop(tab)).toBe(380);

        await keyboard(tab, VISIBLE);
        await expectInView(tab);
        const typing = (await panelFrame(tab))!;
        expect(VISIBLE - typing.top).toBeGreaterThanOrEqual(260);

        // From here the website is the user's to scroll.
        const typingAt = await viewerTop(tab);
        await tab.evaluate(() => {
          for (const box of [document.querySelector('#holder')!, document.scrollingElement!]) {
            box.scrollBy({ top: -150, behavior: 'instant' });
          }
        });
        await frames(tab);
        expect(await viewerTop(tab)).toBe(typingAt + 150);
        await keyboard(tab, null);
        expect(await viewerTop(tab)).toBe(typingAt + 150);
        await tab.close();
      });

      it('reaches up over a page that cannot scroll, in a phone sheet', async () => {
        const tab = await open('/still.html', 375);
        expect(await viewerTop(tab)).toBe(400);
        await placeNote(tab, 180, 600);
        await untilFocused(tab, ADD);
        await keyboard(tab, VISIBLE);
        await expectInView(tab);
        expect(await viewerTop(tab)).toBe(400);
        await tab.close();
      });

      it('scrolls the box into view without a keyboard on the screen too', async () => {
        const tab = await open('/website.html', 1280);
        // The box of the first comment is above the window, the page's middle in it.
        await scrollViewerTo(tab, -300);
        await placeNote(tab, 380, 150);
        await untilFocused(tab, ADD);
        await frames(tab);
        const box = await focusedBox(tab);
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.bottom).toBeLessThanOrEqual(800);
        await tab.close();
      });
    });

    it.each([
      ['in a phone sheet', 375],
      ['in a panel over the pages', 800],
    ])('raises it from the touch that places a note, %s', async (_name, width) => {
      const tab = await open('/default.html', width, { touch: true });
      for (const [index, y] of [330, 420].entries()) {
        await tab.evaluate(() => window.element.viewer.commands.execute('tool:note'));
        await frames(tab);
        const before = await tab.evaluate(() => window.fieldsFocusedInPress);
        await tab.touchscreen.tap(180, y);
        await untilFocused(tab, ADD);
        expect(await tab.evaluate(() => window.fieldsFocusedInPress)).toBe(before + 1);
        // The click a browser sends after a touch lands on the dimmed pages, and closes nothing.
        await frames(tab);
        expect(await commentsOpen(tab)).toBe(true);
        await tab.keyboard.type(`note ${index + 1}`);
        await tab.keyboard.press('Enter');
        await untilFocused(tab, REPLY);
        await tab.evaluate(() => window.element.viewer.get('shell').close('comments'));
        await frames(tab);
      }
      expect((await notes(tab)).sort()).toEqual(['note 1', 'note 2']);
      await tab.close();
    });

    it('raises it from the touch that starts a text box, and from the Search button', async () => {
      const tab = await open('/default.html', 800, { touch: true });
      await tab.evaluate(() => window.element.viewer.commands.execute('tool:free-text'));
      await frames(tab);
      await tab.touchscreen.tap(300, 330);
      await tab.waitForFunction(
        () => (window.element.shadowRoot!.activeElement as HTMLElement | null)?.isContentEditable,
        null,
        { timeout: 10_000 },
      );
      expect(await tab.evaluate(() => window.fieldsFocusedInPress)).toBe(1);

      const search = await tab.evaluate(() =>
        [...window.element.shadowRoot!.querySelectorAll('button[aria-label="Search"]')]
          .find((button) => !button.closest('[aria-hidden="true"]'))!
          .getBoundingClientRect()
          .toJSON(),
      );
      await tab.touchscreen.tap(search.x + search.width / 2, search.y + search.height / 2);
      await untilFocused(tab, 'Search document…');
      expect(await tab.evaluate(() => window.fieldsFocusedInPress)).toBe(2);
      await tab.close();
    });

    it('closes the panel on a touch of the dimmed pages', async () => {
      const tab = await open('/default.html', 800, { touch: true });
      await tab.evaluate(() => window.element.viewer.get('shell').open('comments'));
      await tab.waitForFunction(
        () => !!window.element.shadowRoot!.querySelector('[data-epdf-scrim]'),
        null,
        { timeout: 20_000 },
      );
      await tab.touchscreen.tap(150, 500);
      await frames(tab);
      expect(await commentsOpen(tab)).toBe(false);
      await tab.close();
    });

    it('centers a dialog above it', async () => {
      const tab = await open('/default.html', 375);
      await tab.evaluate(() => window.element.viewer.commands.execute('page:go-to'));
      await tab.waitForFunction(
        () => !!window.element.shadowRoot!.querySelector('[role="dialog"] input'),
        null,
        { timeout: 20_000 },
      );
      await keyboard(tab, VISIBLE);
      const dialog = await tab.evaluate(() => {
        const box = window.element
          .shadowRoot!.querySelector('[role="dialog"]:has(input)')!
          .getBoundingClientRect();
        return { top: box.top, bottom: box.bottom };
      });
      expect(dialog.top).toBeGreaterThan(0);
      expect(dialog.bottom).toBeLessThan(VISIBLE);
      expect(Math.abs((dialog.top + dialog.bottom) / 2 - VISIBLE / 2)).toBeLessThan(2);
      await tab.close();
    });
  });
});
