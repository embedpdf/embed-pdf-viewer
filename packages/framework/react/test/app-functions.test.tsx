// @vitest-environment happy-dom
import * as React from 'react';
import { act, cleanup } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformToken } from '@embedpdf/core';

import { ActionsToken, actionsPlugin, useActionsUiAdapter } from '../src/actions';
import type { ActionContext, ActionsUiHandlers, PdfActionTree } from '../src/actions';
import { bytesInput, viewerWith } from './counter-plugin';

/**
 * The functions an app gives the `<Viewer>` in place of the viewer's own way (`openUri`,
 * `saveFile`, `printer`, `fetch`): followed as props are, without a change at each render, and before the browser's
 * defaults that `useActionsUiAdapter()` installs.
 */

afterEach(() => {
  cleanup();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('<Viewer openUri saveFile printer fetch>', () => {
  it('calls the latest one, and a render that brings new ones changes nothing', async () => {
    const opened: string[] = [];
    const inline = (render: number) => ({
      openUri: (uri: string) => opened.push(`${render} ${uri}`),
      saveFile: (file: File) => opened.push(`${render} ${file.name}`),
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
    await platform.saveFile(new File([], 'a.pdf'), { purpose: 'page:extract' });
    await kernel.getSettings().printer!.stage([], { name: 'a' });
    expect(opened).toEqual(['100 https://example.com/', '100 a.pdf', '100 print']);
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
      purpose: 'document:download',
    });
    expect(click).not.toHaveBeenCalled();

    rerender(null, {});
    expect(await kernel.documents.save()).toEqual({ status: 'saved' });
    expect(click).toHaveBeenCalledTimes(1);
    expect(saveFile).toHaveBeenCalledTimes(1);
  });
});

describe('useActionsUiAdapter()', () => {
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
    const follow = () => kernel.capability(ActionsToken, 'doc').execute(websiteLink, click);

    await follow();
    expect(own).toHaveBeenCalledWith('https://example.com/', { isMap: false, origin: 'user' });

    rerender(<Adapter handlers={{ alert: () => {} }} />);
    await follow();
    expect(openUri).toHaveBeenCalledWith('https://example.com/', { documentId: 'doc' });

    rerender(<Adapter />, {});
    await follow();
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 1]);

    // Gone with its component, and no `openUri`: nothing opens.
    rerender(null, {});
    await follow();
    expect(open).toHaveBeenCalledTimes(1);
  });
});
