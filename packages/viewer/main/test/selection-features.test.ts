/**
 * What people select goes with its own feature, not with `annotations`: in a viewer with only
 * redaction on, a selected mark has Delete in the annotation bar, and the Delete and Backspace
 * keys remove it. With `annotations: false` a square, which `shapes` makes, is still deleted and
 * duplicated by hand, while a highlight offers neither, and with `'forms.building'` on a form
 * field turns, copies and deletes from the bar. On a phone the redaction panel shows each
 * mark's remove button, and a tap on it takes that one mark away; with a mouse the button waits
 * for the pointer.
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

const CONFIGS = {
  'redaction-only': { features: { annotations: false, redaction: true } },
  'no-annotations': { features: { annotations: false } },
  'forms-only': { features: { annotations: false, 'forms.building': true } },
} as const;

const page = (config: unknown) => `<!doctype html><html><head><meta charset="utf-8">
<title>selection features</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 100vw; height: 100vh; display: block; }
</style></head>
<body>
<div id="viewer"></div>
<script type="module">
  import EmbedPDF from '/embedpdf.js';
  window.readies = [];
  window.element = EmbedPDF.init({
    target: '#viewer',
    src: '/sample.pdf',
    theme: 'light',
    ...${JSON.stringify(config)},
  });
  window.element.addEventListener('epdf:ready', (event) => window.readies.push(event.detail.viewer));
</script>
</body></html>`;

type Box = { x: number; y: number; width: number; height: number };
type Ref = { kind: 'objectNumber'; objectNumber: number };

declare global {
  interface Window {
    // The same shape the other viewer tests give it.
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    readies: unknown[];
  }
}

/** Mark an area of the first page for redaction, as the Redact tool does. */
const markArea = (tab: Page, box: Box): Promise<Ref> =>
  tab.evaluate(async (area) => {
    const redaction = window.element.viewer.get('redaction');
    const before = new Set(
      redaction.listPending().map((mark: { ref: Ref }) => mark.ref.objectNumber),
    );
    await redaction.markArea(0, area);
    const made = redaction
      .listPending()
      .find((mark: { ref: Ref }) => !before.has(mark.ref.objectNumber));
    return made.ref;
  }, box);

const create = (tab: Page, fields: Record<string, unknown>): Promise<Ref> =>
  tab.evaluate(async (draft) => {
    const { annotation } = await window.element.viewer.get('annotation').create(0, draft);
    return annotation.ref;
  }, fields);

const exists = (tab: Page, ref: Ref): Promise<boolean> =>
  tab.evaluate((target) => window.element.viewer.get('annotation').get(target) != null, ref);

const gone = (tab: Page, ref: Ref) =>
  tab.waitForFunction((target) => window.element.viewer.get('annotation').get(target) == null, ref);

const selectedRefs = (tab: Page): Promise<Ref[]> =>
  tab.evaluate(() =>
    window.element.viewer
      .get('annotation')
      .selection.getSelected()
      .map((annotation: { ref: Ref }) => annotation.ref),
  );

/** How a command shows now. */
const shown = (tab: Page, id: string) =>
  tab.evaluate((commandId) => {
    const command = window.element.viewer.commands.resolveCommand(commandId);
    return { visible: command?.visible, enabled: command?.enabled };
  }, id);

/** The Delete button of the annotation bar, the strip under the selection. */
const barDelete = (tab: Page) =>
  tab.locator('embedpdf-viewer [part~="toolbar-annotation"] button[aria-label="Delete"]');

/** Where an annotation is on the screen: its page box through the main view, in client pixels. */
const screenBoxOf = (tab: Page, ref: Ref): Promise<Box> =>
  tab.evaluate((target) => {
    const viewer = window.element.viewer;
    const rect = viewer.get('annotation').get(target).rect;
    const box = viewer.get('stage').pageRectToViewport(0, rect);
    // The main view: the largest box that takes the pointer for the pages.
    const views = [...window.element.shadowRoot!.querySelectorAll('div')].filter(
      (element) => (element as HTMLElement).style.touchAction === 'none',
    );
    const area = (element: Element) => {
      const bounds = element.getBoundingClientRect();
      return bounds.width * bounds.height;
    };
    const origin = views
      .sort((left, right) => area(right) - area(left))[0]!
      .getBoundingClientRect();
    return { x: origin.left + box.x, y: origin.top + box.y, width: box.width, height: box.height };
  }, ref);

/** A click on an annotation's middle: it selects it, and gives the viewer the keys. */
async function clickOn(tab: Page, ref: Ref): Promise<void> {
  const box = await screenBoxOf(tab, ref);
  await tab.mouse.click(box.x + box.width / 2, box.y + box.height / 2);
  await frames(tab);
}

/** Each mark's remove button in the redaction panel: its opacity as drawn. */
const removeButtons = (tab: Page) =>
  tab.evaluate(() =>
    [
      ...window.element.shadowRoot!.querySelectorAll<HTMLButtonElement>(
        'button[aria-label="Remove mark"]',
      ),
    ].map((button) => getComputedStyle(button).opacity),
  );

const SQUARE = {
  subtype: 'square',
  box: { x: 120, y: 160, width: 160, height: 100 },
  interiorColor: '#ffcc00',
};

const HIGHLIGHT = {
  subtype: 'highlight',
  color: '#ffeb3b',
  quadPoints: [
    {
      upperLeft: { x: 120, y: 400 },
      upperRight: { x: 320, y: 400 },
      lowerLeft: { x: 120, y: 416 },
      lowerRight: { x: 320, y: 416 },
    },
  ],
};

describe("what's selected goes with its own feature", () => {
  let host: ViewerHost;
  let browser: Browser;

  beforeAll(async () => {
    expect(existsSync(join(dist, 'embedpdf.js')), 'run `pnpm build` first').toBe(true);
    host = await serveViewer(
      Object.fromEntries(
        Object.entries(CONFIGS).map(([name, config]) => [`/${name}.html`, page(config)]),
      ),
    );
    browser = await launchChromium();
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  const open = async (
    name: keyof typeof CONFIGS,
    options: { phone?: boolean } = {},
  ): Promise<Page> => {
    const tab = await browser.newPage(
      options.phone
        ? { viewport: { width: 375, height: 800 }, hasTouch: true, isMobile: true }
        : { viewport: { width: 1200, height: 800 } },
    );
    const errors: string[] = [];
    tab.on('pageerror', (error) => errors.push(error.message));
    await tab.goto(`${host.origin}/${name}.html`);
    await waitForDocument(tab);
    await tab.waitForFunction(() => window.readies.length === 1);
    await frames(tab);
    expect(errors).toEqual([]);
    return tab;
  };

  it('deletes a redaction mark with the bar button, Delete and Backspace, annotations off', async () => {
    const tab = await open('redaction-only');
    const [first, second, third] = [
      await markArea(tab, { x: 100, y: 100, width: 120, height: 40 }),
      await markArea(tab, { x: 100, y: 300, width: 120, height: 40 }),
      await markArea(tab, { x: 100, y: 500, width: 120, height: 40 }),
    ];
    await frames(tab);

    // The bar's Delete.
    await tab.evaluate(
      (ref) => window.element.viewer.get('annotation').selection.select([ref]),
      first,
    );
    await frames(tab);
    expect(await shown(tab, 'annotation:delete')).toEqual({ visible: true, enabled: true });
    await barDelete(tab).click();
    await gone(tab, first);

    // The keys, once a click on the mark selected it.
    await clickOn(tab, second);
    expect(await selectedRefs(tab)).toEqual([second]);
    await tab.keyboard.press('Delete');
    await gone(tab, second);

    await clickOn(tab, third);
    expect(await selectedRefs(tab)).toEqual([third]);
    await tab.keyboard.press('Backspace');
    await gone(tab, third);
    expect(await tab.evaluate(() => window.element.viewer.get('redaction').getPendingCount())).toBe(
      0,
    );
    await tab.close();
  });

  it('keeps Delete for a square under annotations: false, and offers none for a highlight', async () => {
    const tab = await open('no-annotations');
    const square = await create(tab, SQUARE);
    const highlight = await create(tab, HIGHLIGHT);
    await frames(tab);
    const select = (ref: Ref) =>
      tab.evaluate(
        (target) => window.element.viewer.get('annotation').selection.select([target]),
        ref,
      );

    // The highlight: `annotations` made it, and that's off.
    await select(highlight);
    await frames(tab);
    expect(await shown(tab, 'annotation:delete')).toMatchObject({ visible: false });
    expect(await shown(tab, 'annotation:duplicate')).toMatchObject({ visible: false });
    expect(await barDelete(tab).count()).toBe(0);
    expect(
      await tab.evaluate(() => window.element.viewer.commands.execute('annotation:delete')),
    ).toMatchObject({ status: 'rejected' });
    expect(await exists(tab, highlight)).toBe(true);

    // The square: `shapes` made it, and that's on.
    await select(square);
    await frames(tab);
    expect(await shown(tab, 'annotation:duplicate')).toEqual({ visible: true, enabled: true });
    expect(await shown(tab, 'annotation:delete')).toEqual({ visible: true, enabled: true });
    await barDelete(tab).click();
    await gone(tab, square);
    expect(await exists(tab, highlight)).toBe(true);
    await tab.close();
  });

  it('turns, copies and deletes a form field in a viewer that only builds forms', async () => {
    const tab = await open('forms-only');
    await tab.evaluate(async () => {
      const { viewer } = window.element;
      await viewer.commands.execute('mode:form');
      await viewer.commands.execute('form:design');
    });
    await frames(tab);
    const widget = await tab.evaluate(async () => {
      const { viewer } = window.element;
      const page = viewer.documents.getPage(0);
      const { field } = await viewer.get('form').create({
        kind: 'text',
        name: 'only-forms',
        widgets: [{ page: page.ref, rect: { x: 72, y: 160, width: 120, height: 20 } }],
      });
      viewer.get('annotation').selection.select([field.widgets[0].ref]);
      return field.widgets[0].ref as Ref;
    });
    await frames(tab);
    expect(await shown(tab, 'annotation:rotate-clockwise')).toEqual({
      visible: true,
      enabled: true,
    });
    expect(await shown(tab, 'annotation:duplicate')).toEqual({ visible: true, enabled: true });
    expect(await shown(tab, 'annotation:delete')).toEqual({ visible: true, enabled: true });
    await barDelete(tab).click();
    await gone(tab, widget);
    expect(
      await tab.evaluate(
        () => window.element.viewer.get('form').get({ kind: 'fqn', name: 'only-forms' }) ?? null,
      ),
    ).toBeNull();
    await tab.close();
  });

  it("shows each mark's remove button on a phone, and a tap removes that one mark", async () => {
    const phone = await open('redaction-only', { phone: true });
    const kept = await markArea(phone, { x: 100, y: 100, width: 120, height: 40 });
    const removed = await markArea(phone, { x: 100, y: 300, width: 120, height: 40 });
    await phone.evaluate(() => window.element.viewer.get('shell').open('redaction'));
    await phone.waitForFunction(
      () =>
        window.element.shadowRoot!.querySelectorAll('button[aria-label="Remove mark"]').length ===
        2,
    );
    await settle(phone);
    expect(await removeButtons(phone)).toEqual(['1', '1']);

    // The second row is the lower mark, made second.
    await phone.locator('embedpdf-viewer button[aria-label="Remove mark"]').nth(1).tap();
    await gone(phone, removed);
    expect(await exists(phone, kept)).toBe(true);
    expect(
      await phone.evaluate(() => window.element.viewer.get('redaction').getPendingCount()),
    ).toBe(1);
    await phone.close();

    // With a mouse the button waits for the pointer, as the other panels' row buttons do.
    const mouse = await open('redaction-only');
    await markArea(mouse, { x: 100, y: 100, width: 120, height: 40 });
    await mouse.evaluate(() => window.element.viewer.get('shell').open('redaction'));
    await mouse.waitForFunction(
      () =>
        window.element.shadowRoot!.querySelectorAll('button[aria-label="Remove mark"]').length ===
        1,
    );
    await settle(mouse);
    expect(await removeButtons(mouse)).toEqual(['0']);
    await mouse.close();
  });
});
