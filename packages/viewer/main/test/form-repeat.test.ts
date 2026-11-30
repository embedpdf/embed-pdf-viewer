/**
 * A field on more pages, from the form designer's sidebar. With a field selected in a document
 * of several pages, the sidebar has On more pages: From page and To page, which start at the
 * whole document, and Repeat on these pages. A field with a value gets one more box on each
 * page, an image field becomes a field on each, all of it one step to undo, and a line under
 * the button says where the field is now. A signature field has no such section, and a range
 * that isn't one turns the button off.
 *
 * Runs against the built snippet (`pnpm build` first).
 */
import { existsSync } from 'node:fs';
import { join } from 'node:path';

import { REPEAT_PAGES_PDF } from '@embedpdf/engine-core/conformance';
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
<title>form repeat</title>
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
    src: '/repeat-pages.pdf',
    theme: 'light',
    features: { 'forms.building': true },
  });
</script>
</body></html>`;

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
  }
}

/** The fixture's pages: two of 300 x 300, one shown turned 90, one of 200 x 150. */
const PAGE_COUNT = 4;

const SECTION = '[data-epdf-panel="form-design"] [data-epdf-form-repeat]';

describe.skipIf(!existsSync(join(dist, 'embedpdf.js')))('a field on more pages', () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;

  beforeAll(async () => {
    host = await serveViewer({
      '/form-repeat.html': PAGE,
      '/repeat-pages.pdf': Buffer.from(REPEAT_PAGES_PDF),
    });
    browser = await launchChromium();
    tab = await browser.newPage({ viewport: { width: 1280, height: 800 } });
    await tab.goto(`${host.origin}/form-repeat.html`);
    await waitForDocument(tab);
    await frames(tab);
    await tab.evaluate(() => window.element.viewer.commands.execute('mode:form'));
    await tab.evaluate(() => window.element.viewer.commands.execute('form:design'));
    await tab.waitForFunction(() => window.element.viewer.get('shell').isOpen('form-design'));
    // A form to design: a text field, an image field and a signature field on the first page.
    await tab.evaluate(async () => {
      const { viewer } = window.element;
      const form = viewer.get('form');
      const page = viewer.documents.getPage(0).ref;
      await form.create({
        kind: 'text',
        name: 'reference',
        widgets: [{ page, rect: { x: 40, y: 20, width: 100, height: 20 } }],
      });
      await form.create({
        kind: 'pushbutton',
        name: 'initials',
        takesImage: true,
        widgets: [{ page, rect: { x: 220, y: 250, width: 60, height: 30 } }],
      });
      await form.create({
        kind: 'signature',
        name: 'sign-here',
        widgets: [{ page, rect: { x: 40, y: 200, width: 120, height: 40 } }],
      });
    });
  });

  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  /** Select a field's first box, as a click on it does, and wait for the sidebar to show it. */
  const select = async (name: string) => {
    await tab.evaluate((called) => {
      const { viewer } = window.element;
      const field = viewer.get('form').get({ kind: 'fqn', name: called });
      viewer.get('annotation').selection.select([field.widgets[0].ref]);
    }, name);
    await tab.waitForFunction(
      (called) => window.element.viewer.get('form').getSelectedField()?.name === called,
      name,
    );
    await frames(tab);
  };

  /** The pages a field's boxes are on, by page number, in the field's order. */
  const pagesOf = (name: string) =>
    tab.evaluate((called) => {
      const { viewer } = window.element;
      const pages = viewer.documents.listPages();
      const field = viewer.get('form').get({ kind: 'fqn', name: called });
      return (field?.widgets ?? []).map(
        (widget: any) =>
          pages.findIndex((page: any) => page.ref.objectNumber === widget.page.objectNumber) + 1,
      ) as number[];
    }, name);

  const names = () =>
    tab.evaluate(
      () =>
        window.element.viewer
          .get('form')
          .list()
          .map((field: any) => field.name) as string[],
    );

  /** What the section shows: its two inputs, whether its button is off, and its status line. */
  const section = () =>
    tab.evaluate((selector) => {
      const found = window.element.shadowRoot!.querySelector(selector);
      if (!found) return null;
      const [from, to] = [...found.querySelectorAll('input')];
      return {
        from: from!.value,
        to: to!.value,
        labels: [...found.querySelectorAll('label')].map((label) => label.textContent),
        button: found.querySelector('button')!.textContent,
        disabled: found.querySelector('button')!.disabled,
        status: found.querySelector('[role="status"]')!.textContent,
      };
    }, SECTION);

  /** Wait for the section to show for the selected field: it renders once the field reads as one that repeats. */
  const shown = () =>
    tab.waitForFunction(
      (selector) => window.element.shadowRoot!.querySelector(selector) !== null,
      SECTION,
    );

  /** Wait for the line under the button to say what the repeat did. */
  const said = () =>
    tab.waitForFunction(
      (selector) =>
        window.element.shadowRoot!.querySelector(`${selector} [role="status"]`)?.textContent !== '',
      SECTION,
    );

  it('starts at the whole document, and repeats a text field on every page as one step', async () => {
    await select('reference');
    await shown();
    expect(await section()).toEqual({
      from: '1',
      to: String(PAGE_COUNT),
      labels: ['From page', 'To page'],
      button: 'Repeat on these pages',
      disabled: false,
      status: '',
    });

    await tab.locator(`${SECTION} button`).click();
    await said();
    expect((await section())!.status).toBe(`Now on pages 1 to ${PAGE_COUNT}`);
    // One field, a box on each page, and no new field.
    expect(await pagesOf('reference')).toEqual([1, 2, 3, 4]);
    expect(await names()).toEqual(['reference', 'initials', 'sign-here']);

    // One step back takes every copy away.
    await tab.evaluate(() => window.element.viewer.commands.execute('history:undo'));
    await tab.waitForFunction(
      () =>
        window.element.viewer.get('form').get({ kind: 'fqn', name: 'reference' }).widgets.length ===
        1,
    );
    expect(await pagesOf('reference')).toEqual([1]);
  });

  it('takes a range from the keyboard, and Enter repeats on it', async () => {
    await select('reference');
    await shown();
    const [from, to] = [
      tab.locator(`${SECTION} input`).nth(0),
      tab.locator(`${SECTION} input`).nth(1),
    ];
    await from.fill('2');
    await from.press('Tab');
    // Tab goes from one page number to the other, then to the button.
    expect(
      await tab.evaluate(
        () =>
          (window.element.shadowRoot!.activeElement as HTMLInputElement | null)?.labels?.[0]
            ?.textContent,
      ),
    ).toBe('To page');
    await to.fill('3');
    await to.press('Enter');
    await tab.waitForFunction(
      () =>
        window.element.viewer.get('form').get({ kind: 'fqn', name: 'reference' }).widgets.length ===
        3,
    );
    expect(await pagesOf('reference')).toEqual([1, 2, 3]);
    // The boxes show when the engine has answered, and the line under the button says so.
    await said();
    expect((await section())!.status).toBe('Now on pages 2 to 3');
  });

  it('turns the button off for a range that is none', async () => {
    await select('reference');
    await shown();
    const [from, to] = [
      tab.locator(`${SECTION} input`).nth(0),
      tab.locator(`${SECTION} input`).nth(1),
    ];
    for (const [first, last] of [
      ['3', '2'],
      ['0', '2'],
      ['1', String(PAGE_COUNT + 1)],
      ['', '2'],
    ] as const) {
      await from.fill(first);
      await to.fill(last);
      expect((await section())!.disabled).toBe(true);
    }
    await from.fill('4');
    await to.fill('4');
    expect((await section())!.disabled).toBe(false);
  });

  it('makes an image field a field of its own on each page', async () => {
    await select('initials');
    await shown();
    expect(await section()).toMatchObject({ from: '1', to: String(PAGE_COUNT), status: '' });
    await tab.locator(`${SECTION} button`).click();
    await tab.waitForFunction(
      () => window.element.viewer.get('form').list().length === 3 + 3,
      null,
      { timeout: 10_000 },
    );
    expect(await names()).toEqual([
      'reference',
      'initials',
      'sign-here',
      'initials_2',
      'initials_3',
      'initials_4',
    ]);
    expect(await pagesOf('initials')).toEqual([1]);
    expect(await pagesOf('initials_2')).toEqual([2]);
    expect(await pagesOf('initials_4')).toEqual([4]);

    await tab.evaluate(() => window.element.viewer.commands.execute('history:undo'));
    await tab.waitForFunction(() => window.element.viewer.get('form').list().length === 3);
    expect(await names()).toEqual(['reference', 'initials', 'sign-here']);
  });

  it('shows no such section for a signature field', async () => {
    await select('sign-here');
    expect(
      await tab.evaluate(
        () =>
          window.element.shadowRoot!.querySelector('[data-epdf-panel="form-design"]')
            ?.textContent ?? '',
      ),
    ).toContain('sign-here');
    expect(await section()).toBeNull();
  });
});
