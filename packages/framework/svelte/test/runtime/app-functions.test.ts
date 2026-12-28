import { flushSync } from 'svelte';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformToken, type Kernel } from '@embedpdf/core';
import { ActionsToken as ActionsHostToken } from '@embedpdf/plugin-actions/contract/host';
import { ActionsToken, actionsPlugin, useActionsUiAdapter } from '../../src/actions';
import type { ActionContext, ActionsUiHandlers, PdfActionTree } from '../../src/actions';
import { bytesInput } from '../fixtures/counter-plugin';
import Probes from '../fixtures/Probes.svelte';
import Toggled from '../fixtures/Toggled.svelte';
import { viewerWith } from '../fixtures/viewer';

/**
 * The functions an app gives the `<Viewer>` in place of the viewer's own way (`openUri`,
 * `saveFile`, `pickFile`, `alert`, `printer`, `fetch`): followed as props are, without a change at
 * each update. Links open and messages show with nothing else installed, and `useActionsUiAdapter()`
 * puts one document's own handlers before them.
 */

afterEach(() => {
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

/** A link to a website, clicked: the default rules let it open. */
const websiteLink: PdfActionTree = {
  root: { type: 'uri', subtype: 'URI', uri: 'https://example.com/', isMap: false, next: [] },
  incomplete: false,
  warnings: [],
};
const click: ActionContext = {
  origin: 'user',
  source: { kind: 'api' },
  event: { type: 'activate' },
};
/** Click the link in the document `documentId`. */
const follow = (kernel: Kernel, documentId: string) =>
  kernel.capability(ActionsToken, documentId).execute(websiteLink, click);
/** A script in the document `documentId` shows `messages`, as after a click on a button. */
const say = (kernel: Kernel, documentId: string, ...messages: string[]) =>
  kernel.capability(ActionsHostToken, documentId).surfaceScriptResult({
    uiEffects: messages.map((message) => ({ type: 'alert', message, icon: 0 })),
    diagnostics: [],
    origin: 'user',
    phase: 'user',
    realm: 'document',
  });

describe('<Viewer openUri saveFile pickFile alert printer fetch>', () => {
  it('calls the latest one, and an update that brings new ones changes nothing', async () => {
    const opened: string[] = [];
    const inline = (update: number) => ({
      openUri: (uri: string) => opened.push(`${update} ${uri}`),
      saveFile: (file: File) => opened.push(`${update} ${file.name}`),
      pickFile: ({ kind }: { kind: string }) => {
        opened.push(`${update} ${kind}`);
        return null;
      },
      alert: (message: string) => opened.push(`${update} ${message}`),
      printer: {
        stage: async () => {
          opened.push(`${update} print`);
          return { print: async () => {}, destroy: () => {} };
        },
      },
      fetch: async () => new Response(`file ${update}`),
    });
    const nothing = { probes: [] };
    const { kernel, view } = await viewerWith([], Probes, nothing, undefined, inline(0));
    let changes = 0;
    kernel.onSettingsChanged(() => (changes += 1));
    for (let update = 1; update <= 100; update += 1) await view.rerender(inline(update));

    expect(changes).toBe(0);
    const platform = kernel.capability(PlatformToken);
    platform.openUri('https://example.com/');
    await platform.saveFile(new File([], 'a.pdf'), { kind: 'pages' });
    await platform.pickFile({ kind: 'stamp' });
    platform.alert('Hello', { title: null });
    await kernel.getSettings().printer!.stage([], { name: 'a' });
    expect(opened).toEqual([
      '100 https://example.com/',
      '100 a.pdf',
      '100 stamp',
      '100 Hello',
      '100 print',
    ]);
    const download = kernel.getSettings().fetch!;
    const { signal } = new AbortController();
    const file = await (await download('https://example.com/a.pdf', { signal })).arrayBuffer();
    expect(new TextDecoder().decode(file)).toBe('file 100');
  });

  it('appears and goes while the viewer runs', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const openUri = vi.fn();
    const { kernel, view } = await viewerWith([], Probes, { probes: [] });
    const platform = kernel.capability(PlatformToken);
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('www.example.com');
    expect(open).toHaveBeenCalledWith('https://www.example.com', '_blank', 'noopener,noreferrer');

    await view.rerender({ openUri });
    expect(platform.isReplaced('openUri')).toBe(true);
    platform.openUri('www.example.com');
    expect(openUri).toHaveBeenCalledWith('https://www.example.com', { documentId: null });

    await view.rerender({ openUri: null });
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('https://example.com/');
    expect(open).toHaveBeenCalledTimes(2);
    expect(openUri).toHaveBeenCalledTimes(1);
  });

  it('saves the document with the app’s saveFile, and downloads it without one', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const saveFile = vi.fn();
    const { kernel, view } = await viewerWith([], Probes, { probes: [] }, undefined, { saveFile });
    await kernel.documents.open(bytesInput('doc'), { name: 'Contract' });
    expect(await kernel.documents.save()).toEqual({ status: 'saved' });
    expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Contract.pdf' }), {
      documentId: 'doc',
      kind: 'document',
    });
    expect(click).not.toHaveBeenCalled();

    await view.rerender({ saveFile: undefined });
    expect(await kernel.documents.save()).toEqual({ status: 'saved' });
    expect(click).toHaveBeenCalledTimes(1);
    expect(saveFile).toHaveBeenCalledTimes(1);
  });

  it('asks for a file with the app’s pickFile, and with the file dialog without one', async () => {
    const dialogs: string[] = [];
    vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (this: HTMLElement) {
      dialogs.push((this as HTMLInputElement).accept);
      this.dispatchEvent(new Event('cancel'));
    });
    const file = new File(['%PDF'], 'contract.pdf');
    const pickFile = vi.fn(() => file);
    const { kernel, view } = await viewerWith([], Probes, { probes: [] }, undefined, {
      pickFile,
    });
    const platform = kernel.capability(PlatformToken);
    expect(await platform.pickFile({ kind: 'document', accept: '.pdf' })).toBe(file);
    expect(pickFile.mock.calls).toEqual([
      [{ kind: 'document', accept: '.pdf', documentId: null, tool: null }],
    ]);
    expect(dialogs).toEqual([]);

    await view.rerender({ pickFile: null });
    expect(await platform.pickFile({ kind: 'document', accept: '.pdf' })).toBeNull();
    expect(dialogs).toEqual(['.pdf']);
    expect(pickFile).toHaveBeenCalledTimes(1);
  });
});

describe('a PDF’s links and messages, with nothing installed', () => {
  const plugins = () => [actionsPlugin()];
  const nobody = { probes: [] };

  it('open in a tab and show in the browser, for a document in view or not', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const { kernel } = await viewerWith(plugins(), Probes, nobody);
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'));

    for (const id of ['a', 'b']) {
      await follow(kernel, id);
      say(kernel, id, `from ${id}`);
    }
    expect(open.mock.calls).toEqual([
      ['https://example.com/', '_blank', 'noopener,noreferrer'],
      ['https://example.com/', '_blank', 'noopener,noreferrer'],
    ]);
    expect(alert.mock.calls).toEqual([['from a'], ['from b']]);
  });

  it('go to the app’s functions, each with its document, also after a tab switch', async () => {
    const browser = vi.fn();
    vi.stubGlobal('alert', browser);
    const alert = vi.fn();
    const openUri = vi.fn();
    const own = { alert, openUri };
    const { kernel } = await viewerWith(plugins(), Probes, nobody, undefined, own);
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'));
    kernel.documents.setActive('a');
    flushSync();

    say(kernel, 'a', 'one');
    say(kernel, 'b', 'two');
    await follow(kernel, 'b');
    expect(alert.mock.calls).toEqual([
      ['one', { documentId: 'a', title: null }],
      ['two', { documentId: 'b', title: null }],
    ]);
    expect(openUri).toHaveBeenCalledWith('https://example.com/', { documentId: 'b' });
    expect(browser).not.toHaveBeenCalled();
  });

  it('keep every message in order when a script shows three at once', async () => {
    let messages: readonly string[] = [];
    const alert = (message: string) => (messages = [...messages, message]);
    const { kernel } = await viewerWith(plugins(), Probes, nobody, undefined, { alert });
    await kernel.documents.open(bytesInput('a'));
    say(kernel, 'a', 'one', 'two', 'three');
    expect(messages).toEqual(['one', 'two', 'three']);
  });

  it('are off with a function that does nothing', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const nothing = { openUri: () => {}, alert: () => {} };
    const { kernel } = await viewerWith(plugins(), Probes, nobody, undefined, nothing);
    await kernel.documents.open(bytesInput('a'));
    await follow(kernel, 'a');
    say(kernel, 'a', 'Hello');
    expect(open).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('happen once when the app still calls useActionsUiAdapter() without handlers', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const hook = { read: () => useActionsUiAdapter(), pick: () => 0, seen: [] };
    const { kernel } = await viewerWith(plugins(), Probes, { probes: [hook] });
    await kernel.documents.open(bytesInput('a'));
    flushSync();
    await follow(kernel, 'a');
    say(kernel, 'a', 'Hello');
    expect(open).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
  });
});

describe('useActionsUiAdapter()', () => {
  it('opens a website with its own handler, then the viewer’s openUri, then the browser', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const openUri = vi.fn();
    const own = vi.fn();
    let handlers: ActionsUiHandlers | undefined = { openUri: own };
    const adapter = { read: () => useActionsUiAdapter(() => handlers), pick: () => 0, seen: [] };
    const control: { hide?: () => void } = {};
    const { kernel, view } = await viewerWith(
      [actionsPlugin({ openSequence: 'off' })],
      Toggled,
      { probes: [adapter], control },
      undefined,
      { openUri },
    );
    await kernel.documents.open(bytesInput('doc'));
    flushSync();

    await follow(kernel, 'doc');
    expect(own).toHaveBeenCalledWith('https://example.com/', { isMap: false, origin: 'user' });

    handlers = { alert: () => {} };
    await follow(kernel, 'doc');
    expect(openUri).toHaveBeenCalledWith('https://example.com/', { documentId: 'doc' });

    handlers = undefined;
    await view.rerender({ openUri: undefined });
    await follow(kernel, 'doc');
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 1]);

    // Gone with its component, its own handler too: the viewer opens it, as without the hook.
    handlers = { openUri: own };
    control.hide!();
    flushSync();
    await follow(kernel, 'doc');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 2]);
  });
});
