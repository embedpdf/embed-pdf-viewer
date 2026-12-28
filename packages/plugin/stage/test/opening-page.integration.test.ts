/**
 * The page a PDF opens on, on a real engine: it shows as soon as the Stage places its first view,
 * with nothing installed, and it counts only while neither the app nor the user chose a page. A
 * reader who is somewhere else is never thrown back to it.
 */
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { createKernel, toPageRef } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { actionsPlugin, type ActionsConfig } from '@embedpdf/plugin-actions';
import {
  ActionsToken as ActionsHostToken,
  type ActionContext,
  type ActionsHostCapability,
} from '@embedpdf/plugin-actions/contract/host';

import { StageToken, type StageHostCapability } from '../src/host-contract';
import { stagePlugin } from '../src/stage.plugin';

const PAGE_COUNT = 6;
/** The object number of the page at `index`: the catalog is object 1, the page tree object 2. */
const pageObject = (index: number) => index + 3;

/** A PDF of six pages whose catalog has `entries`. */
function sixPages(entries: string): Uint8Array {
  const pages = Array.from({ length: PAGE_COUNT }, (_, index) => pageObject(index));
  const objects = [
    `<< /Type /Catalog /Pages 2 0 R ${entries} >>`,
    `<< /Type /Pages /Count ${PAGE_COUNT} /Kids [${pages.map((page) => `${page} 0 R`).join(' ')}] >>`,
    ...pages.map(() => '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>'),
  ];
  let text = '%PDF-1.7\n';
  const offsets = objects.map((body, index) => {
    const offset = text.length;
    text += `${index + 1} 0 obj\n${body}\nendobj\n`;
    return offset;
  });
  const start = text.length;
  text += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) text += `${String(offset).padStart(10, '0')} 00000 n \n`;
  text += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${start}\n%%EOF\n`;
  return new TextEncoder().encode(text);
}
/** Opens on its third page. */
const OPENS_ON_PAGE_3 = `/OpenAction [${pageObject(2)} 0 R /XYZ 0 792 1]`;

const CLICK: ActionContext = {
  origin: 'user',
  source: { kind: 'api' },
  event: { type: 'activate' },
};
type ActionTree = Parameters<ActionsHostCapability['execute']>[0];
const treeOf = (root: ActionTree['root']): ActionTree => ({
  root,
  incomplete: false,
  warnings: [],
});
/** What a click on a website link runs. */
const WEBSITE = treeOf({
  type: 'uri',
  subtype: 'URI',
  uri: 'https://a.test/',
  isMap: false,
  next: [],
});

describe('the page a PDF opens on', () => {
  let engine: Awaited<ReturnType<typeof createLocalEngine>>;
  beforeAll(async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(() => engine.destroy());

  /** Opens `entries`' PDF; `onOpened` is what the app does with the Stage as it opens. */
  async function boot(
    entries: string,
    {
      config,
      onOpened,
    }: { config?: ActionsConfig; onOpened?: (stage: StageHostCapability) => void } = {},
  ) {
    const opened: string[] = [];
    const kernel = createKernel({
      engine,
      plugins: [actionsPlugin(config), stagePlugin()],
      platform: {
        addressOf: (uri) => uri,
        openUri: (uri) => void opened.push(uri),
        saveFile: () => {},
      },
    });
    if (onOpened) kernel.documents.onOpened(() => onOpened(kernel.capability(StageToken)));
    await kernel.documents.open({ kind: 'bytes', id: 'six-pages', bytes: sixPages(entries) });
    const stage = kernel.capability(StageToken);
    const actions = kernel.capability(ActionsHostToken);
    const completed = vi.fn();
    actions.onOpenSequenceCompleted(completed);
    const statuses: string[] = [];
    actions.onExecuted(({ result }) => statuses.push(result.nodes[0]?.status ?? 'none'));
    return {
      stage,
      pages: Array.from({ length: PAGE_COUNT }, (_, index) => toPageRef(pageObject(index))),
      actions,
      opened,
      completed,
      /** How each action that ran ended, in order. */
      statuses,
      show: () => stage.setViewportSize({ width: 800, height: 600 }),
      clickWebsite: () => actions.execute(WEBSITE, CLICK),
      /** Wait for everything queued so far. */
      settle: () => actions.dispatch({ type: 'document', event: 'open' }),
      async [Symbol.asyncDispose]() {
        await kernel.destroy();
      },
    };
  }

  it('shows once the Stage does, with nothing installed', async () => {
    await using booted = await boot(OPENS_ON_PAGE_3);
    expect(booted.completed).not.toHaveBeenCalled();
    booted.show();
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalledTimes(1));
    expect(booted.stage.getCurrentPageIndex()).toBe(2);
    // At once: the document says where it starts, so nothing scrolls there.
    const arrived = booted.stage.getCamera();
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect(booted.stage.getCamera()).toEqual(arrived);
  });

  it('shows a spot it asks for as it opens, until the app or the user chose a place', async () => {
    await using booted = await boot('');
    const [, second, third] = booted.pages;
    const spot = { rect: { x: 50, y: 700, width: 200, height: 20 } };
    const opening = { origin: 'lifecycle', view: 'opening' } as const;
    // Before the first view too: it is where the view starts.
    expect(booted.stage.revealFor(opening, second!, spot)).toBe(true);
    booted.show();
    expect(booted.stage.getCurrentPageIndex()).toBe(1);
    expect(booted.stage.revealFor(opening, third!, spot)).toBe(true);
    expect(booted.stage.getCurrentPageIndex()).toBe(2);
    booted.stage.goToPage(4, { behavior: 'instant' });
    expect(booted.stage.revealFor(opening, second!, spot)).toBe(false);
    expect(booted.stage.revealFor({ ...opening, view: 'stays' }, second!, spot)).toBe(false);
    expect(booted.stage.getCurrentPageIndex()).toBe(4);
    // What the user started moves the view whatever was chosen.
    expect(booted.stage.revealFor({ origin: 'user' }, second!, spot)).toBe(true);
    expect(booted.stage.getCurrentPageIndex()).toBe(1);
  });

  it('never moves a reader who is somewhere else, whatever they click first', async () => {
    await using booted = await boot(OPENS_ON_PAGE_3);
    booted.show();
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalled());
    booted.stage.goToPage(4, { behavior: 'instant' });
    await booted.clickWebsite();
    await booted.settle();
    expect(booted.opened).toEqual(['https://a.test/']);
    expect(booted.stage.getCurrentPageIndex()).toBe(4);
    expect(booted.completed).toHaveBeenCalledTimes(1);
  });

  it.each([
    ['as the document opens', (stage: StageHostCapability) => stage.goToPage(5)],
    ['by a page of its own', (stage: StageHostCapability) => stage.goToLastPage()],
  ])('gives way to a page the app went to %s', async (_when, onOpened) => {
    await using booted = await boot(OPENS_ON_PAGE_3, { onOpened });
    booted.show();
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalled());
    expect(booted.stage.getCurrentPageIndex()).toBe(5);
    expect(booted.statuses).toContain('inert');
  });

  it('gives way to a page the app went to right after the first one showed', async () => {
    await using booted = await boot(OPENS_ON_PAGE_3);
    booted.show();
    booted.stage.goToPage(5, { behavior: 'instant' });
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalled());
    expect(booted.stage.getCurrentPageIndex()).toBe(5);
  });

  it('gives way to a view that was restored', async () => {
    await using booted = await boot(OPENS_ON_PAGE_3, {
      onOpened: (stage) =>
        void stage.provideInitialView(0, () => ({ ...stage.getViewState(), pageIndex: 4 })),
    });
    booted.show();
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalled());
    expect(booted.stage.getCurrentPageIndex()).toBe(4);
  });

  it('is the first page of the document when the app only zoomed', async () => {
    await using booted = await boot(OPENS_ON_PAGE_3);
    booted.show();
    booted.stage.zoomTo(2);
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalled());
    expect(booted.stage.getCurrentPageIndex()).toBe(2);
  });

  it('can be a page a script names, with the same rule', async () => {
    for (const chosen of [false, true]) {
      await using booted = await boot('');
      booted.show();
      if (chosen) booted.stage.goToPage(1, { behavior: 'instant' });
      booted.actions.surfaceScriptResult({
        uiEffects: [{ type: 'goToPage', pageIndex: 3 }],
        diagnostics: [],
        origin: 'lifecycle',
        phase: 'user',
        realm: 'document',
        view: 'opening',
      });
      expect(booted.stage.getCurrentPageIndex()).toBe(chosen ? 1 : 3);
    }
  });

  it("doesn't count when the opening actions are off", async () => {
    await using booted = await boot(OPENS_ON_PAGE_3, { config: { openSequence: 'off' } });
    booted.show();
    await booted.clickWebsite();
    await booted.settle();
    expect(booted.stage.getCurrentPageIndex()).toBe(0);
    expect(booted.opened).toEqual(['https://a.test/']);
  });

  it("doesn't count when the document's own actions are off", async () => {
    await using booted = await boot(OPENS_ON_PAGE_3, {
      config: { triggers: { document: false } },
    });
    booted.show();
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalled());
    expect(booted.statuses).toEqual([]);
    expect(booted.stage.getCurrentPageIndex()).toBe(0);
  });

  it.each([
    ['resetView()', (stage: StageHostCapability) => stage.resetView()],
    ['goToFirstPage()', (stage: StageHostCapability) => stage.goToFirstPage()],
  ])('gives way to a %s asked for before the first page shows', async (_verb, go) => {
    await using booted = await boot(OPENS_ON_PAGE_3);
    // An adapter starts the opening actions at once: the page they ask for waits for the Stage.
    booted.actions.setUiAdapter({});
    await vi.waitFor(() => expect(booted.completed).toHaveBeenCalled());
    go(booted.stage);
    booted.show();
    expect(booted.stage.getCurrentPageIndex()).toBe(0);
  });

  it('is where an action goes later, even though someone chose a page', async () => {
    await using booted = await boot('');
    booted.show();
    booted.stage.goToPage(1, { behavior: 'instant' });
    await booted.actions.execute(
      treeOf({ type: 'named', subtype: 'Named', name: 'LastPage', next: [] }),
      CLICK,
    );
    await vi.waitFor(() => expect(booted.stage.getCurrentPageIndex()).toBe(5));
  });
});
