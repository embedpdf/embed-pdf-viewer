/**
 * The config a running `<embedpdf-viewer>` follows, and the `viewer` it hands out.
 *
 * `src`, `theme`, `locale`, `features`, `disable`, `readOnly`, `sync` and `appState` change in place, from their
 * properties, from `.config` and (for `src`, `theme` and `locale`) from the attributes: the viewer,
 * and the kernel inside it, stay the same objects. Any other change builds a new viewer. `scope` and `identity`
 * from the config reach the documents, `sync` connects each one as it opens, and a read-only viewer
 * still lets the app's code call its plugins. `.config` replaces what the properties set, and keeps the attributes. A plugin's
 * settings changed from code reach every document; the stage's, one.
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

const shell = (body: string, script: string) => `<!doctype html><html><head><meta charset="utf-8">
<title>live config</title>
<style>
  body { margin: 0; }
  #viewer { position: absolute; left: 0; top: 0; width: 1100px; height: 700px; display: block; }
</style></head>
<body>
${body}
<script type="module">
  import EmbedPDF, { SearchToken, clientSync } from '/embedpdf.js';
  window.SearchToken = SearchToken;
  window.clientSync = clientSync;
  window.kernelOf = (viewer) => viewer[Symbol.for('@embedpdf/viewer/kernel')];
  window.readies = [];
  ${script}
  window.element.addEventListener('epdf:ready', (event) => window.readies.push(event.detail.viewer));
</script>
</body></html>`;

/** What the commands plugin has off while the app says nothing: the features that start off. */
const START_OFF = [
  'forms.building',
  'signatures.statusBar',
  'redaction',
  'measurement',
  'snapshots',
];

/** The sync pages' connections: each says what it does, under the label it was made with. */
const SYNC_AS = `window.heard = [];
    window.initialChanges = [];
    window.syncAs = (label) =>
      window.clientSync(({ id, sync }) => {
        window.heard.push(label + ' connects ' + id);
        const stop = sync.onChange((change) => {
          window.initialChanges.push(change);
          const names = change.records.map((record) => record.key.name ?? 'unnamed');
          window.heard.push(label + ' hears ' + names.join(' '));
        });
        return () => {
          stop();
          window.heard.push(label + ' leaves ' + id);
        };
      });`;

const PAGES = {
  '/init.html': shell(
    '<div id="viewer"></div>',
    "window.element = EmbedPDF.init({ target: '#viewer', src: '/sample.pdf', theme: 'light' });",
  ),
  '/declarative.html': shell(
    '<embedpdf-viewer id="viewer" src="/sample.pdf" theme="light" locale="en"></embedpdf-viewer>',
    "window.element = document.getElementById('viewer');",
  ),
  // Changed after the element mounts, before its viewer is ready.
  '/early.html': shell(
    '<div id="viewer"></div>',
    `window.element = EmbedPDF.init({ target: '#viewer', src: '/sample.pdf' });
    queueMicrotask(() => {
      window.element.locale = 'es';
      window.element.features = { search: false };
    });`,
  ),
  // Approve reads the app's state: enabled once all four checks are done, pressed once approved.
  '/app-state.html': shell(
    '<div id="viewer"></div>',
    `window.approved = 0;
    window.review = (done, status = 'review') => ({
      done,
      status,
      approve: () => {
        window.approved += 1;
        window.element.appState = window.review(done, 'approved');
      },
    });
    window.element = EmbedPDF.init({
      target: '#viewer',
      src: '/sample.pdf',
      appState: window.review([]),
      commands: [
        {
          id: 'acme:approve',
          label: 'Approve',
          icon: 'check',
          enabled: ({ appState }) => appState.done.length === 4,
          active: ({ appState }) => appState.status === 'approved',
          run: ({ appState }) => appState.approve(),
        },
      ],
      layout: (layout) => layout.add('acme:approve', { to: 'main', section: 'end' }),
    });`,
  ),
  '/scoped.html': shell(
    '<div id="viewer"></div>',
    `window.element = EmbedPDF.init({
      target: '#viewer',
      src: '/sample.pdf',
      scope: ['doc.open', 'doc.render', 'doc.text.select'],
      identity: { displayName: 'Ada Lovelace' },
    });`,
  ),
  '/sync.html': shell(
    '<div id="viewer"></div>',
    `${SYNC_AS}
    window.element = EmbedPDF.init({
      target: '#viewer',
      documents: [{ src: '/sample.pdf', id: 'contract-42' }],
      sync: window.syncAs('first'),
      annotationNamePrefix: 'dana:',
    });`,
  ),
  // The document is the config's `src`, which a running viewer follows as it follows `sync`.
  '/sync-src.html': shell(
    '<div id="viewer"></div>',
    `${SYNC_AS}
    window.pdfNamed = async (name) =>
      new File([await (await fetch('/sample.pdf')).arrayBuffer()], name);
    window.element = EmbedPDF.init({
      target: '#viewer',
      src: '/sample.pdf',
      sync: window.syncAs('first'),
    });`,
  ),
};

declare global {
  interface Window {
    element: HTMLElement & Record<string, unknown> & { viewer: any; config: any };
    readies: unknown[];
    kernelOf(viewer: unknown): unknown;
    SearchToken: unknown;
    /** The app-state page's review, and how many times Approve ran. */
    review(done: string[], status?: string): unknown;
    approved: number;
    /** The sync page's connections: one that says what it does, and what they all said. */
    clientSync: typeof import('@embedpdf/core').clientSync;
    initialChanges: import('@embedpdf/engine-core/runtime').SyncChange[];
    syncAs(label: string): unknown;
    pdfNamed(name: string): Promise<File>;
    heard: string[];
  }
}

async function open(browser: Browser, url: string): Promise<Page> {
  const tab = await browser.newPage({ viewport: { width: 1200, height: 800 } });
  const errors: string[] = [];
  tab.on('pageerror', (error) => errors.push(error.message));
  await tab.goto(url);
  await waitForDocument(tab);
  await tab.waitForFunction(() => window.readies.length === 1);
  expect(errors).toEqual([]);
  return tab;
}

/** The viewer and its kernel are still the first ones: nothing mounted again. */
const sameViewer = (tab: Page) =>
  tab.evaluate(() => {
    const [first] = window.readies;
    return (
      window.readies.length === 1 &&
      window.element.viewer === first &&
      window.kernelOf(window.element.viewer) === window.kernelOf(first)
    );
  });

const isDark = (tab: Page) =>
  tab.evaluate(() =>
    window.element.shadowRoot!.querySelector('[data-embedpdf-root]')!.classList.contains('dark'),
  );

/** The documents' names and states, in tab order. */
const tabs = (tab: Page) =>
  tab.evaluate(() =>
    (window.element.viewer.documents.list() as Array<{ name: string; status: string }>).map(
      (document) => `${document.name}:${document.status}`,
    ),
  );

const waitForTabs = (tab: Page, expected: readonly string[]) =>
  tab.waitForFunction(
    (want) =>
      JSON.stringify(
        (window.element.viewer.documents.list() as Array<{ name: string; status: string }>).map(
          (document) => `${document.name}:${document.status}`,
        ),
      ) === JSON.stringify(want),
    expected,
    { timeout: 30_000 },
  );

describe('a running viewer follows its live config', () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;

  beforeAll(async () => {
    expect(existsSync(join(dist, 'embedpdf.js')), 'run `pnpm build` first').toBe(true);
    host = await serveViewer(PAGES);
    browser = await launchChromium();
    tab = await open(browser, `${host.origin}/init.html`);
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  it('switches the theme and its tokens in place', async () => {
    expect(await isDark(tab)).toBe(false);
    await tab.evaluate(() => (window.element.theme = 'dark'));
    await frames(tab);
    expect(await isDark(tab)).toBe(true);

    await tab.evaluate(
      () => (window.element.theme = { preference: 'light', tokens: { accent: '#0f6e56' } }),
    );
    await frames(tab);
    expect(await isDark(tab)).toBe(false);
    const accent = await tab.evaluate(() =>
      getComputedStyle(window.element.shadowRoot!.querySelector('[data-embedpdf-root]')!)
        .getPropertyValue('--epdf-accent')
        .trim(),
    );
    expect(accent).toBe('#0f6e56');
    expect(await sameViewer(tab)).toBe(true);
  });

  it('switches the language in place', async () => {
    await tab.evaluate(() => (window.element.locale = 'es'));
    await tab.waitForFunction(
      () => window.element.shadowRoot!.querySelector('[aria-label="Página siguiente"]') !== null,
    );
    await tab.evaluate(() => (window.element.locale = 'en'));
    await tab.waitForFunction(
      () => window.element.shadowRoot!.querySelector('[aria-label="Next Page"]') !== null,
    );
    expect(await sameViewer(tab)).toBe(true);
  });

  it('turns features on and off again in place, and single commands from disable', async () => {
    const settings = () =>
      tab.evaluate(() => {
        const { disabledCategories, disabledCommands } =
          window.element.viewer.commands.getSettings();
        return { disabledCategories, disabledCommands };
      });
    const shows = (id: string) =>
      tab.evaluate((id) => window.element.viewer.commands.resolveCommand(id)?.visible, id);
    expect(await settings()).toEqual({ disabledCategories: START_OFF, disabledCommands: [] });
    expect(await shows('mode:measure')).toBe(false);

    await tab.evaluate(() => (window.element.features = { search: false, measurement: true }));
    expect(await settings()).toEqual({
      disabledCategories: [
        'forms.building',
        'signatures.statusBar',
        'redaction',
        'snapshots',
        'search',
      ],
      disabledCommands: [],
    });
    expect(await shows('panel:search')).toBe(false);
    expect(await shows('mode:measure')).toBe(true);

    // `disable`, from 3.0, still turns a single command off.
    await tab.evaluate(() => (window.element.disable = ['tool:highlight']));
    expect((await settings()).disabledCommands).toEqual(['tool:highlight']);

    await tab.evaluate(() => {
      window.element.features = {};
      window.element.disable = [];
    });
    expect(await settings()).toEqual({ disabledCategories: START_OFF, disabledCommands: [] });
    expect(await shows('panel:search')).toBe(true);
    expect(await shows('mode:measure')).toBe(false);
    expect(await sameViewer(tab)).toBe(true);
  });

  it('makes the viewer read-only and back in place, and the plugins keep working for code', async () => {
    const categories = () =>
      tab.evaluate(() => window.element.viewer.commands.getSettings().disabledCategories);
    await tab.evaluate(() => (window.element.readOnly = true));
    expect(await categories()).toEqual(expect.arrayContaining(['annotations', 'forms', 'pages']));

    // The interface is read-only; the app's code is not.
    const rotated = await tab.evaluate(async () => {
      const pageEdit = window.element.viewer.get('pageEdit');
      await pageEdit.rotateBy([0], 90);
      return window.element.viewer.get('documents').getPage(0).rotation;
    });
    expect(rotated).toBe(90);

    await tab.evaluate(() => (window.element.readOnly = { except: ['forms.filling'] }));
    const kept = await categories();
    expect(kept).toContain('forms.building');
    expect(kept).not.toContain('forms');

    await tab.evaluate(() => (window.element.readOnly = false));
    expect(await categories()).toEqual(START_OFF);
    expect(await sameViewer(tab)).toBe(true);
  });

  it('opens a new src in place of the old one: a URL, a File, bytes, then none', async () => {
    expect(await tabs(tab)).toEqual(['sample:ready']);
    const bytes = await tab.evaluate(async () =>
      Array.from(new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer())),
    );

    await tab.evaluate(
      (data) => (window.element.src = new File([new Uint8Array(data)], 'picked.pdf')),
      bytes,
    );
    await waitForTabs(tab, ['picked:ready']);

    await tab.evaluate((data) => (window.element.src = new Uint8Array(data)), bytes);
    await waitForTabs(tab, ['Document:ready']);

    await tab.evaluate(() => (window.element.src = '/sample.pdf?again'));
    await waitForTabs(tab, ['sample:ready']);

    await tab.evaluate(() => (window.element.src = null));
    await waitForTabs(tab, []);
    expect(await sameViewer(tab)).toBe(true);
  });

  it('follows the live keys from .config too, and builds a new viewer for any other change', async () => {
    await tab.evaluate(() => {
      window.element.config = { ...window.element.config, src: '/sample.pdf', theme: 'dark' };
    });
    await waitForTabs(tab, ['sample:ready']);
    await frames(tab);
    expect(await isDark(tab)).toBe(true);
    expect(await sameViewer(tab)).toBe(true);

    await tab.evaluate(() => {
      window.element.config = {
        ...window.element.config,
        commands: [{ id: 'acme:hello', label: 'Hello', run: () => {} }],
      };
    });
    await tab.waitForFunction(() => window.readies.length === 2);
    await waitForTabs(tab, ['sample:ready']);
    const remounted = await tab.evaluate(() => ({
      viewer: window.element.viewer === window.readies[1],
      kernel: window.kernelOf(window.readies[1]) !== window.kernelOf(window.readies[0]),
      command: window.element.viewer.commands.hasCommand('acme:hello'),
    }));
    expect(remounted).toEqual({ viewer: true, kernel: true, command: true });
  });
});

describe("a running viewer follows your app's state", () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;

  beforeAll(async () => {
    host = await serveViewer(PAGES);
    browser = await launchChromium();
    tab = await open(browser, `${host.origin}/app-state.html`);
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  /** The Approve button in the toolbar: whether it's greyed out, and whether it shows pressed. */
  const approveButton = () =>
    tab.evaluate(() => {
      const button = window.element.shadowRoot!.querySelector<HTMLButtonElement>(
        'button[aria-label="Approve"]',
      );
      return button && { disabled: button.disabled, pressed: button.ariaPressed === 'true' };
    });

  it("greys a button out and back as the commands read the app's state, in place", async () => {
    await tab.waitForFunction(() =>
      window.element.shadowRoot!.querySelector('button[aria-label="Approve"]'),
    );
    expect(await approveButton()).toEqual({ disabled: true, pressed: false });
    await tab.evaluate(() => (window.element.appState = window.review(['a', 'b', 'c', 'd'])));
    await tab.waitForFunction(
      () =>
        !window.element.shadowRoot!.querySelector<HTMLButtonElement>(
          'button[aria-label="Approve"]',
        )!.disabled,
    );
    expect(await approveButton()).toEqual({ disabled: false, pressed: false });
    expect(await sameViewer(tab)).toBe(true);
  });

  it("runs with the app's state, and shows what the run changed", async () => {
    await tab.evaluate(() =>
      window.element
        .shadowRoot!.querySelector<HTMLButtonElement>('button[aria-label="Approve"]')!
        .click(),
    );
    await tab.waitForFunction(() => window.approved === 1);
    await tab.waitForFunction(
      () =>
        window.element.shadowRoot!.querySelector('button[aria-label="Approve"]')!.ariaPressed ===
        'true',
    );
    expect(await approveButton()).toEqual({ disabled: false, pressed: true });
    expect(await sameViewer(tab)).toBe(true);
  });
});

describe('a declarative viewer follows its attributes', () => {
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

  it('changes src, theme and locale in place', async () => {
    const tab = await open(browser, `${host.origin}/declarative.html`);
    await tab.evaluate(() => window.element.setAttribute('theme', 'dark'));
    await frames(tab);
    expect(await isDark(tab)).toBe(true);

    await tab.evaluate(() => window.element.setAttribute('locale', 'es'));
    await tab.waitForFunction(
      () => window.element.shadowRoot!.querySelector('[aria-label="Página siguiente"]') !== null,
    );

    await tab.evaluate(() => window.element.setAttribute('src', '/sample.pdf?second'));
    await waitForTabs(tab, ['sample:ready']);
    const id = await tab.evaluate(() => window.element.viewer.documents.getActiveId());
    expect(id).toBe('/sample.pdf?second');
    expect(await sameViewer(tab)).toBe(true);
    expect(
      await tab.evaluate(
        () => window.element.shadowRoot!.querySelector('[aria-label="Página siguiente"]') !== null,
      ),
    ).toBe(true);
  });

  it('replaces what the properties set with .config, and keeps the attributes', async () => {
    const tab = await open(browser, `${host.origin}/declarative.html`);
    await tab.evaluate(() => {
      window.element.theme = 'dark';
      window.element.readOnly = true;
    });
    await frames(tab);
    expect(await isDark(tab)).toBe(true);
    await tab.evaluate(() => (window.element.config = { locale: 'es' }));
    await tab.waitForFunction(
      () => window.element.shadowRoot!.querySelector('[aria-label="Página siguiente"]') !== null,
    );
    expect(await isDark(tab)).toBe(false);
    expect(
      await tab.evaluate(() => ({
        readOnly: window.element.readOnly ?? null,
        src: window.element.config.src,
        theme: window.element.theme,
      })),
    ).toEqual({ readOnly: null, src: '/sample.pdf', theme: 'light' });
    expect(await sameViewer(tab)).toBe(true);
  });

  it('takes a property over its attribute, and the attribute back for undefined', async () => {
    const tab = await open(browser, `${host.origin}/declarative.html`);
    await tab.evaluate(() => (window.element.theme = 'dark'));
    await frames(tab);
    expect(await isDark(tab)).toBe(true);
    await tab.evaluate(() => (window.element.theme = undefined));
    await frames(tab);
    expect(await isDark(tab)).toBe(false);
    expect(await sameViewer(tab)).toBe(true);
  });
});

describe('the viewer in code', () => {
  let host: ViewerHost;
  let browser: Browser;
  let tab: Page;

  beforeAll(async () => {
    host = await serveViewer(PAGES);
    browser = await launchChromium();
    tab = await open(browser, `${host.origin}/init.html`);
  });
  afterAll(async () => {
    await browser?.close();
    await host?.close();
  });

  it('gives each plugin by its name, the same object as by its token', async () => {
    const result = await tab.evaluate(() => {
      const viewer = window.element.viewer;
      return {
        search: viewer.get('search') === viewer.get(window.SearchToken),
        documents: viewer.documents === viewer.get('documents'),
        commands: viewer.commands === viewer.get('commands'),
        stage: typeof viewer.get('stage').getCurrentPageIndex,
        tryStage: viewer.tryGet('stage') === viewer.get('stage'),
      };
    });
    expect(result).toEqual({
      search: true,
      documents: true,
      commands: true,
      stage: 'function',
      tryStage: true,
    });
  });

  it('names the plugins it has when asked for one it does not, and tryGet gives null', async () => {
    const { message, tried } = await tab.evaluate(() => {
      const tried = window.element.viewer.tryGet('nope');
      try {
        window.element.viewer.get('nope');
        return { message: null, tried };
      } catch (error) {
        return { message: (error as Error).message, tried };
      }
    });
    expect(message).toContain('no plugin named "nope"');
    expect(message).toContain('search');
    expect(tried).toBeNull();
  });

  it('talks to one document with forDocument, and has no command shortcuts of its own', async () => {
    const result = await tab.evaluate(() => {
      const viewer = window.element.viewer;
      const id = viewer.documents.getActiveId();
      return {
        pages: viewer.forDocument(id).get('stage') === viewer.get('stage'),
        retired: ['on', 'execute', 'resolve', 'watchCommand'].filter((name) => name in viewer),
      };
    });
    expect(result).toEqual({ pages: true, retired: [] });
  });

  it('runs commands through viewer.commands, and follows values with watch', async () => {
    const result = await tab.evaluate(async () => {
      const viewer = window.element.viewer;
      const seen: number[] = [];
      const stop = viewer.watch(
        () => viewer.get('stage').getCurrentPageIndex(),
        (index: number) => seen.push(index),
      );
      const executed: string[] = [];
      const off = viewer.commands.onExecuted(({ commandId }: { commandId: string }) =>
        executed.push(commandId),
      );
      const { status } = await viewer.commands.execute('zoom:in');
      off();
      stop();
      return { status, executed };
    });
    expect(result).toEqual({ status: 'executed', executed: ['zoom:in'] });
  });

  it("changes a plugin's settings for every document, and the stage's for one", async () => {
    const result = await tab.evaluate(async () => {
      const viewer = window.element.viewer;
      const first = viewer.documents.getActiveId();
      const { document } = await viewer.documents.open(
        { kind: 'url', url: '/sample.pdf' },
        { name: 'Second' },
      );
      viewer.get('selection').updateSettings({ color: 'rgb(1 2 3 / 0.3)' });
      viewer.get('stage').updateSettings({ spread: 'odd' });
      const of = (id: string) => viewer.forDocument(id);
      return {
        active: viewer.documents.getActiveId() === document.id,
        selection: [first, document.id].map((id) => of(id).get('selection').getSettings().color),
        spread: [first, document.id].map((id) => of(id).get('stage').getSettings().spread),
      };
    });
    expect(result).toEqual({
      active: true,
      selection: ['rgb(1 2 3 / 0.3)', 'rgb(1 2 3 / 0.3)'],
      spread: ['none', 'odd'],
    });
  });
});

describe('scope and identity from the config', () => {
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

  it('reach the documents: what the scope leaves out is refused, from code too', async () => {
    const tab = await open(browser, `${host.origin}/scoped.html`);
    const result = await tab.evaluate(async () => {
      const pageEdit = window.element.viewer.get('pageEdit');
      const canEdit = pageEdit.canEdit();
      const refusal = await pageEdit.rotateBy([0], 90).then(
        () => null,
        (error: { code?: string }) => error.code ?? 'rejected',
      );
      return { canEdit, refusal };
    });
    expect(result).toEqual({ canEdit: false, refusal: 'permission-denied' });
  });
});

describe('sync from the config', () => {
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

  const heard = (tab: Page) => tab.evaluate(() => window.heard);
  const waitForHeard = (tab: Page, count: number) =>
    tab.waitForFunction((want) => window.heard.length >= want, count, { timeout: 30_000 });

  it('opens a copy only after applying the initial history, including a deleted comment', async () => {
    const tab = await open(browser, `${host.origin}/sync.html`);
    const states = await tab.evaluate(async () => {
      const viewer = window.element.viewer;
      const annotation = viewer.get('annotation');
      const rect = { x: 120, y: 160, width: 160, height: 100 };
      const { annotation: old } = await annotation.create(0, {
        subtype: 'square',
        rect,
        contents: 'old',
      });
      await annotation.update(old.ref, { rect: { ...rect, x: 250 } });
      await annotation.delete(old.ref);
      await annotation.create(0, { subtype: 'square', rect, contents: 'kept' });

      const bytes = new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer());
      const states: string[] = [];
      await viewer.documents.open(
        { kind: 'bytes', id: 'copy', bytes },
        {
          sync: window.clientSync(async ({ sync }) => {
            for (const change of window.initialChanges) {
              const result = await sync.apply(change);
              if (result.dropped.length) throw new Error('History refused');
              await new Promise(requestAnimationFrame);
              states.push(viewer.documents.get('copy').status);
              if (viewer.tryGet('annotation'))
                throw new Error('Annotation tools exposed during replay');
            }
            sync.onChange(() => void window.heard.push('copy sends'));
          }),
        },
      );
      return states;
    });
    expect(states).toEqual(['loading', 'loading', 'loading', 'loading']);
    await tab.waitForFunction(
      () => window.element.viewer.get('annotation').getStatus() === 'ready',
    );
    const shown = await tab.evaluate(() =>
      window.element.viewer
        .get('annotation')
        .list()
        .map((item: { contents: string }) => item.contents),
    );
    expect(shown).toEqual(['kept']);
    const sends = await tab.evaluate(async () => {
      await window.element.viewer.get('annotation').create(0, {
        subtype: 'square',
        rect: { x: 50, y: 50, width: 40, height: 40 },
        contents: 'first local edit',
      });
      return window.heard.filter((event) => event === 'copy sends');
    });
    expect(sends).toHaveLength(1);
    await tab.close();
  });

  it('connects each document as it opens, with the latest connection, in the same viewer', async () => {
    const tab = await open(browser, `${host.origin}/sync.html`);
    expect(await heard(tab)).toEqual(['first connects contract-42']);

    // A new connection of the same order: the same viewer, and the same setting in its kernel.
    const kept = await tab.evaluate(async () => {
      const kernel = window.kernelOf(window.element.viewer) as {
        getSettings(): { sync: unknown };
      };
      const before = kernel.getSettings().sync;
      window.element.sync = window.syncAs('second');
      await new Promise((resolve) => requestAnimationFrame(resolve));
      return kernel.getSettings().sync === before;
    });
    expect(kept).toBe(true);
    expect(await sameViewer(tab)).toBe(true);

    // The open document keeps the connection it opened with, and its new annotation's name
    // starts with the viewer's prefix.
    await tab.evaluate(async () => {
      await window.element.viewer.get('annotation').create(0, {
        subtype: 'square',
        box: { x: 120, y: 160, width: 160, height: 100 },
      });
    });
    await waitForHeard(tab, 2);
    expect((await heard(tab))[1]).toMatch(/^first hears dana:\S+$/);

    // The next document connects with the latest connection.
    await tab.evaluate(async () => {
      const bytes = new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer());
      await window.element.viewer.documents.open({ kind: 'bytes', id: 'copy', bytes });
    });
    await waitForHeard(tab, 3);
    expect((await heard(tab))[2]).toBe('second connects copy');

    // Without sync, the next one opens unconnected: still the same viewer. The document opens
    // in the task that took the connection away, so the setting holds as its setter returns.
    await tab.evaluate(async () => {
      const bytes = new Uint8Array(await (await fetch('/sample.pdf')).arrayBuffer());
      window.element.sync = null;
      await window.element.viewer.documents.open({ kind: 'bytes', id: 'plain', bytes });
    });
    expect(await heard(tab)).toHaveLength(3);
    expect(await sameViewer(tab)).toBe(true);

    // A document that closes ends its own connection.
    await tab.evaluate(() => window.element.viewer.documents.close('contract-42'));
    await waitForHeard(tab, 4);
    expect((await heard(tab))[3]).toBe('first leaves contract-42');
    await tab.close();
  });

  it('opens a new src with the sync and the fetch set in the same task, whichever is set first', async () => {
    const tab = await open(browser, `${host.origin}/sync-src.html`);
    /** The connection that connected each document, in order. */
    const connects = async () =>
      (await heard(tab))
        .filter((entry) => entry.includes(' connects '))
        .map((entry) => entry.split(' ')[0]);
    expect(await connects()).toEqual(['first']);

    // `src` first, as a wrapper sets the element's keys one by one: the document opens with the
    // connection that came with it.
    await tab.evaluate(async () => {
      const shared = await window.pdfNamed('shared.pdf');
      window.element.src = shared;
      window.element.sync = window.syncAs('second');
    });
    await waitForTabs(tab, ['shared:ready']);
    expect(await connects()).toEqual(['first', 'second']);

    // And without sync, when none came with it.
    await tab.evaluate(async () => {
      const own = await window.pdfNamed('private.pdf');
      window.element.src = own;
      window.element.sync = null;
    });
    await waitForTabs(tab, ['private:ready']);
    expect(await connects()).toEqual(['first', 'second']);

    // A download uses the `fetch` that came with its URL.
    const asked = await tab.evaluate(async () => {
      const urls: string[] = [];
      window.element.src = '/sample.pdf?version=2';
      window.element.fetch = (url: string, init?: RequestInit) => {
        urls.push(new URL(url, location.href).search);
        return fetch(url, init);
      };
      const { documents } = window.element.viewer;
      while (!documents.list().some((document: { name: string }) => document.name === 'sample'))
        await new Promise((resolve) => setTimeout(resolve, 20));
      return urls;
    });
    expect(asked).toEqual(['?version=2']);
    expect(await sameViewer(tab)).toBe(true);
    await tab.close();
  });
});

describe('a change before the viewer is ready', () => {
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

  it('takes a change made before the viewer was ready', async () => {
    const tab = await browser.newPage({ viewport: { width: 1200, height: 800 } });
    await tab.goto(`${host.origin}/early.html`);
    // Spanish, so the pager's next page button reads "Página siguiente".
    await tab.waitForFunction(
      () => window.element.shadowRoot?.querySelector('[aria-label="Página siguiente"]') != null,
      null,
      { timeout: 60_000 },
    );
    const disabled = await tab.evaluate(
      () => window.element.viewer.commands.getSettings().disabledCategories,
    );
    expect(disabled).toEqual([...START_OFF, 'search']);
    expect(await sameViewer(tab)).toBe(true);
  });
});
