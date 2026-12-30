// @vitest-environment happy-dom
import * as React from 'react';
import { act, cleanup, render, waitFor } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformToken, type Kernel } from '@embedpdf/core';
import { ActionsToken as ActionsHostToken } from '@embedpdf/plugin-actions/contract/host';

import { ActionsToken, actionsPlugin, useActionsUiAdapter } from '../src/actions';
import type { ActionContext, ActionsUiHandlers, PdfActionTree } from '../src/actions';
import { Viewer } from '../src/runtime';
import { bytesInput, counterEngine, viewerWith } from './counter-plugin';

/**
 * The functions an app gives the `<Viewer>` in place of the viewer's own way (`openUri`,
 * `saveFile`, `pickFile`, `alert`, `printer`, `fetch`): followed as props are, without a change at
 * each render. Links open and messages show with nothing else installed, and `useActionsUiAdapter()`
 * puts one document's own handlers before them.
 */

afterEach(() => {
  cleanup();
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
  it('calls the latest one, and a render that brings new ones changes nothing', async () => {
    const opened: string[] = [];
    const inline = (render: number) => ({
      openUri: (uri: string) => opened.push(`${render} ${uri}`),
      saveFile: (file: File) => opened.push(`${render} ${file.name}`),
      pickFile: ({ kind }: { kind: string }) => {
        opened.push(`${render} ${kind}`);
        return null;
      },
      alert: (message: string) => opened.push(`${render} ${message}`),
      printer: {
        stage: async () => {
          opened.push(`${render} print`);
          return { print: async () => {}, destroy: () => {} };
        },
      },
      fetch: async () => new Response(`file ${render}`),
    });
    const { kernel, rerender } = await viewerWith([], null, undefined, inline(0));
    let changes = 0;
    kernel.onSettingsChanged(() => (changes += 1));
    for (let render = 1; render <= 100; render += 1) rerender(null, inline(render));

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
    const { kernel, rerender } = await viewerWith([], null);
    const platform = kernel.capability(PlatformToken);
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('www.example.com');
    expect(open).toHaveBeenCalledWith('https://www.example.com', '_blank', 'noopener,noreferrer');

    rerender(null, { openUri });
    expect(platform.isReplaced('openUri')).toBe(true);
    platform.openUri('www.example.com');
    expect(openUri).toHaveBeenCalledWith('https://www.example.com', { documentId: null });

    rerender(null, { openUri: null });
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('https://example.com/');
    expect(open).toHaveBeenCalledTimes(2);
    expect(openUri).toHaveBeenCalledTimes(1);
  });

  it('saves the document with the app’s saveFile, and downloads it without one', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const saveFile = vi.fn();
    const { kernel, rerender } = await viewerWith([], null, undefined, { saveFile });
    await kernel.documents.open(bytesInput('doc'), { name: 'Contract' });
    expect(await kernel.documents.save()).toEqual({ status: 'saved' });
    expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Contract.pdf' }), {
      documentId: 'doc',
      kind: 'document',
    });
    expect(click).not.toHaveBeenCalled();

    rerender(null, {});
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
    const { kernel, rerender } = await viewerWith([], null, undefined, { pickFile });
    const platform = kernel.capability(PlatformToken);
    expect(await platform.pickFile({ kind: 'document', accept: '.pdf' })).toBe(file);
    expect(pickFile.mock.calls).toEqual([
      [{ kind: 'document', accept: '.pdf', documentId: null, tool: null }],
    ]);
    expect(dialogs).toEqual([]);

    rerender(null, { pickFile: null });
    expect(await platform.pickFile({ kind: 'document', accept: '.pdf' })).toBeNull();
    expect(dialogs).toEqual(['.pdf']);
    expect(pickFile).toHaveBeenCalledTimes(1);
  });
});

describe('a PDF’s links and messages, with nothing installed', () => {
  const plugins = () => [actionsPlugin()];

  it('open in a tab and show in the browser, for a document in view or not', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const { kernel } = await viewerWith(plugins(), null);
    await act(() => kernel.documents.open(bytesInput('a')));
    await act(() => kernel.documents.open(bytesInput('b')));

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
    const { kernel } = await viewerWith(plugins(), null, undefined, { alert, openUri });
    await act(() => kernel.documents.open(bytesInput('a')));
    await act(() => kernel.documents.open(bytesInput('b')));
    act(() => kernel.documents.setActive('a'));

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
    const own = plugins();
    let kernel: Kernel | null = null;
    /** An app that lists the messages in its own state, as a dialog of its would. */
    function App() {
      const [messages, setMessages] = React.useState<readonly string[]>([]);
      return (
        <>
          <output data-testid="messages">{messages.join(', ')}</output>
          <Viewer
            engine={counterEngine}
            plugins={own}
            onReady={(ready) => (kernel = ready)}
            alert={(message) => setMessages((shown) => [...shown, message])}
          />
        </>
      );
    }
    const { getByTestId } = render(<App />);
    await waitFor(() => expect(kernel).not.toBeNull());
    await act(() => kernel!.documents.open(bytesInput('a')));

    act(() => say(kernel!, 'a', 'one', 'two', 'three'));
    expect(getByTestId('messages').textContent).toBe('one, two, three');
  });

  it('are off with a function that does nothing', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const nothing = { openUri: () => {}, alert: () => {} };
    const { kernel } = await viewerWith(plugins(), null, undefined, nothing);
    await act(() => kernel.documents.open(bytesInput('a')));
    await follow(kernel, 'a');
    say(kernel, 'a', 'Hello');
    expect(open).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('happen once when the app still calls useActionsUiAdapter() without handlers', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    function Hook() {
      useActionsUiAdapter();
      return null;
    }
    const { kernel } = await viewerWith(plugins(), <Hook />);
    await act(() => kernel.documents.open(bytesInput('a')));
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
    function Adapter({ handlers }: { handlers?: ActionsUiHandlers }) {
      useActionsUiAdapter(handlers);
      return null;
    }
    const { kernel, rerender } = await viewerWith(
      [actionsPlugin({ openSequence: 'off' })],
      <Adapter handlers={{ openUri: own }} />,
      undefined,
      { openUri },
    );
    await act(() => kernel.documents.open(bytesInput('doc')));

    await follow(kernel, 'doc');
    expect(own).toHaveBeenCalledWith('https://example.com/', { isMap: false, origin: 'user' });

    rerender(<Adapter handlers={{ alert: () => {} }} />);
    await follow(kernel, 'doc');
    expect(openUri).toHaveBeenCalledWith('https://example.com/', { documentId: 'doc' });

    rerender(<Adapter />, {});
    await follow(kernel, 'doc');
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 1]);

    // Gone with its component: the viewer opens it, as it does without the hook.
    rerender(<Adapter handlers={{ openUri: own }} />, {});
    rerender(null, {});
    await follow(kernel, 'doc');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 2]);
  });
});
