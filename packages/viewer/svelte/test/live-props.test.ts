/**
 * `<PDFViewer>`'s live props (`pages/live-props.ts`): the element has its config before its
 * viewer mounts, and `theme`, `locale`, `features`, `disable`,
 * `readOnly`, `appState` and `src` change the running viewer in place, the same viewer and kernel
 * throughout; `onpanelresize` calls the latest function given; a `sync` written inline connects
 * each document that opens with the latest connection, and an `openUri` written inline opens each
 * link, and so do `saveFile`, `pickFile`, `printer` and `alert`; and a changed read-once prop is
 * ignored with one warning naming it.
 */
import type { Browser, Page } from 'playwright-core';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { launchChromium, servePages, until, watchPage, type PageHost } from './helpers';
import type { LivePropsRecord } from './pages/live-props';

/** The `Symbol.for` key the viewer keeps its kernel under. */
const KERNEL = '@embedpdf/viewer/kernel';

describe('<PDFViewer> live props', () => {
  let host: PageHost;
  let browser: Browser;
  let page: Page;
  let seen: ReturnType<typeof watchPage>;

  /** Whether the viewer is still the first one, with its first kernel: nothing mounted again. */
  const sameViewer = () =>
    page.evaluate((kernel) => {
      const { viewers, firstKernel } = window.__viewerCheck as LivePropsRecord;
      const viewer = document.querySelector('embedpdf-viewer')!.viewer;
      return (
        viewers.length === 1 &&
        viewer === viewers[0] &&
        (viewer as unknown as Record<symbol, unknown>)[Symbol.for(kernel)] === firstKernel
      );
    }, KERNEL);

  beforeAll(async () => {
    host = await servePages();
    browser = await launchChromium();
    page = await browser.newPage({ viewport: { width: 1400, height: 900 } });
    seen = watchPage(page);
    await page.goto(`${host.origin}/live-props.html`);
    await until(page, () => {
      const { viewers } = window.__viewerCheck as LivePropsRecord;
      return viewers.length === 1 && viewers[0]!.documents.list()[0]?.status === 'ready';
    });
    await page.evaluate((kernel) => {
      const record = window.__viewerCheck as LivePropsRecord;
      record.firstKernel = (record.viewers[0] as unknown as Record<symbol, unknown>)[
        Symbol.for(kernel)
      ];
    }, KERNEL);
  });

  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  it('gives the element its config before the viewer mounts: one viewer from the start', async () => {
    expect(await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).mounted)).toBe(1);
    expect(await sameViewer()).toBe(true);
  });

  it('follows theme', async () => {
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).set({ theme: 'dark' }));
    const dark = await until(
      page,
      () =>
        document
          .querySelector('embedpdf-viewer')!
          .shadowRoot!.querySelector('[data-embedpdf-root]')!
          .classList.contains('dark'),
      { timeout: 10_000 },
    );
    expect(dark).toBe(true);
    expect(await sameViewer()).toBe(true);
  });

  it('follows locale', async () => {
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).set({ locale: 'es' }));
    const spanish = await until(
      page,
      () =>
        // The pager's next page button, in Spanish.
        document
          .querySelector('embedpdf-viewer')!
          .shadowRoot!.querySelector('[aria-label="Página siguiente"]') !== null,
      { timeout: 15_000 },
    );
    expect(spanish).toBe(true);
    expect(await sameViewer()).toBe(true);
  });

  it('follows features, disable and readOnly', async () => {
    const settings = () =>
      page.evaluate(() => {
        const { disabledCategories, disabledCommands } = (
          window.__viewerCheck as LivePropsRecord
        ).viewers[0]!.commands.getSettings();
        return { disabledCategories, disabledCommands };
      });
    await page.evaluate(() =>
      (window.__viewerCheck as LivePropsRecord).set({
        features: { search: false, measurement: true },
        disable: ['tool:highlight'],
      }),
    );
    await page.waitForTimeout(100);
    expect(await settings()).toEqual({
      disabledCategories: [
        'forms.building',
        'signatures.statusBar',
        'redaction',
        'snapshots',
        'search',
      ],
      disabledCommands: ['tool:highlight'],
    });

    await page.evaluate(() =>
      (window.__viewerCheck as LivePropsRecord).set({ features: {}, disable: [], readOnly: true }),
    );
    await page.waitForTimeout(100);
    const { disabledCategories } = await settings();
    expect(disabledCategories).toEqual(expect.arrayContaining(['annotations', 'forms']));
    expect(await sameViewer()).toBe(true);
  });

  it("follows appState: the commands read the app's new state", async () => {
    const approved = () =>
      page.evaluate(
        () =>
          (window.__viewerCheck as LivePropsRecord).viewers[0]!.commands.resolveCommand(
            'acme:approve',
          )?.active,
      );
    expect(await approved()).toBe(false);
    await page.evaluate(() =>
      (window.__viewerCheck as LivePropsRecord).set({ appState: { approved: true } }),
    );
    await page.waitForTimeout(100);
    expect(await approved()).toBe(true);
    // A property, not an attribute the spread wrote in lower case.
    expect(
      await page.evaluate(() =>
        document.querySelector('embedpdf-viewer')!.hasAttribute('appstate'),
      ),
    ).toBe(false);
    expect(await sameViewer()).toBe(true);
  });

  it('follows src: a File in place of the URL', async () => {
    const bytes = await page.evaluate(async () =>
      Array.from(new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer())),
    );
    await page.evaluate(
      (data) =>
        (window.__viewerCheck as LivePropsRecord).set({
          src: new File([new Uint8Array(data)], 'picked.pdf'),
        }),
      bytes,
    );
    const picked = await until(page, () => {
      const list = (window.__viewerCheck as LivePropsRecord).viewers[0]!.documents.list();
      return list.length === 1 && list[0]!.name === 'picked' && list[0]!.status === 'ready';
    });
    expect(picked).toBe(true);
    expect(await sameViewer()).toBe(true);
  });

  it('calls the latest onpanelresize, without mounting again', async () => {
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).setTag('second'));
    await page.evaluate(() =>
      (window.__viewerCheck as LivePropsRecord).viewers[0]!.commands.execute('panel:thumbnails'),
    );
    const edge = page.locator('embedpdf-viewer [data-epdf-panel="thumbnails"] [role="separator"]');
    await edge.waitFor({ state: 'attached', timeout: 10_000 });
    await edge.focus();
    await page.keyboard.press('ArrowRight');
    expect(
      await until(page, () =>
        (window.__viewerCheck as LivePropsRecord).resized.includes('second thumbnails 304'),
      ),
    ).toBe(true);
    expect(
      await page.evaluate(() => [...(window.__viewerCheck as LivePropsRecord).resized]),
    ).toEqual(['second thumbnails 304']);
    expect(await sameViewer()).toBe(true);
  });

  it('connects each document that opens with the latest sync, without mounting again', async () => {
    const tags = () =>
      page.evaluate(() =>
        (window.__viewerCheck as LivePropsRecord).connected.map((entry) => entry.split(' ')[0]),
      );
    // The URL and the picked file opened while the connection said "first".
    expect(await tags()).toEqual(['first', 'first']);

    const bytes = await page.evaluate(async () =>
      Array.from(new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer())),
    );
    await page.evaluate(
      (data) =>
        (window.__viewerCheck as LivePropsRecord).set({
          src: new File([new Uint8Array(data)], 'synced.pdf'),
        }),
      bytes,
    );
    await until(page, () => (window.__viewerCheck as LivePropsRecord).connected.length === 3);
    expect(await tags()).toEqual(['first', 'first', 'second']);
    expect(await sameViewer()).toBe(true);
  });

  it('opens a new `src` with the `sync` given in the same update', async () => {
    const bytes = await page.evaluate(async () =>
      Array.from(new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer())),
    );
    await page.evaluate((data) => {
      const check = window.__viewerCheck as LivePropsRecord;
      check.setTag('third');
      check.set({ src: new File([new Uint8Array(data)], 'together.pdf') });
    }, bytes);
    await until(page, () => (window.__viewerCheck as LivePropsRecord).connected.length === 4);
    const connected = await page.evaluate(
      () => (window.__viewerCheck as LivePropsRecord).connected,
    );
    expect(connected[3]!.split(' ')[0]).toBe('third');
    expect(await sameViewer()).toBe(true);
  });

  it('opens links with the latest openUri, without mounting again', async () => {
    const follow = (uri: string) =>
      page.evaluate(
        (address) =>
          (window.__viewerCheck as LivePropsRecord).viewers[0]!.get('link').activate({
            kind: 'uri',
            uri: address,
          }).status,
        uri,
      );
    const opened = () => page.evaluate(() => (window.__viewerCheck as LivePropsRecord).opened);
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).set({ opensLinks: true }));
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).setTag('fourth'));
    await page.waitForTimeout(100);
    expect(await follow('https://example.test/a')).toBe('uri');
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).setTag('fifth'));
    await page.waitForTimeout(100);
    await follow('https://example.test/b');
    // An address the browser wouldn't open reaches nobody.
    expect(await follow('javascript:alert(1)')).toBe('reported');
    expect(await opened()).toEqual([
      'fourth https://example.test/a',
      'fifth https://example.test/b',
    ]);
    expect(await sameViewer()).toBe(true);
  });

  it('saves, picks, prints and shows messages with the latest functions, without mounting again', async () => {
    const useEach = () =>
      page.evaluate(async () => {
        const viewer = (window.__viewerCheck as LivePropsRecord).viewers[0]!;
        const { documents } = viewer;
        await documents.save();
        await viewer.commands.execute('document:open');
        await documents.print();
        // As a script in the PDF does after a click; only a host's own code has this method typed.
        (viewer as any).get('actions').surfaceScriptResult({
          uiEffects: [{ type: 'alert', message: 'Hello', icon: 0 }],
          diagnostics: [],
          origin: 'user',
          phase: 'user',
          realm: 'document',
        });
      });
    const setTag = (tag: string) =>
      page.evaluate((next) => (window.__viewerCheck as LivePropsRecord).setTag(next), tag);
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).set({ saves: true }));
    for (const tag of ['sixth', 'seventh']) {
      await setTag(tag);
      await page.waitForTimeout(100);
      await useEach();
    }
    expect(await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).saved)).toEqual([
      'sixth together.pdf',
      'sixth picks document',
      'sixth print together',
      'sixth says Hello',
      'seventh together.pdf',
      'seventh picks document',
      'seventh print together',
      'seventh says Hello',
    ]);
    expect(await sameViewer()).toBe(true);
  });

  it('ignores a changed read-once prop, with one warning naming it', async () => {
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).rerender());
    await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).rerender());
    await page.waitForTimeout(100);
    expect(seen.warnings).toHaveLength(1);
    expect(seen.warnings[0]).toContain('`commands`');
    expect(await sameViewer()).toBe(true);
    expect(await page.evaluate(() => (window.__viewerCheck as LivePropsRecord).mounted)).toBe(1);
    expect(seen.errors).toEqual([]);
  });
});
