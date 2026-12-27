import { h, shallowRef } from 'vue';
import { enableAutoUnmount } from '@vue/test-utils';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { PlatformToken } from '@embedpdf/core';

import { ActionsToken, actionsPlugin, useActionsUiAdapter } from '../src/actions';
import type { ActionContext, ActionsUiHandlers, PdfActionTree } from '../src/actions';
import { bytesInput, probe, settle, viewerWith } from './counter-plugin';

/**
 * The functions an app gives the `<Viewer>` in place of the viewer's own way (`openUri`,
 * `saveFile`, `printer`, `fetch`): followed as props are, without a change at each render, and before the browser's
 * defaults that `useActionsUiAdapter()` installs.
 */

enableAutoUnmount(afterEach);
afterEach(() => vi.restoreAllMocks());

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
    const { kernel, wrapper } = await viewerWith([], () => null, undefined, inline(0));
    let changes = 0;
    kernel.onSettingsChanged(() => (changes += 1));
    for (let render = 1; render <= 100; render += 1) await wrapper.setProps(inline(render));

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
    const { kernel, wrapper } = await viewerWith([], () => null);
    const platform = kernel.capability(PlatformToken);
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('www.example.com');
    expect(open).toHaveBeenCalledWith('https://www.example.com', '_blank', 'noopener,noreferrer');

    await wrapper.setProps({ openUri });
    expect(platform.isReplaced('openUri')).toBe(true);
    platform.openUri('www.example.com');
    expect(openUri).toHaveBeenCalledWith('https://www.example.com', { documentId: null });

    await wrapper.setProps({ openUri: null });
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('https://example.com/');
    expect(open).toHaveBeenCalledTimes(2);
    expect(openUri).toHaveBeenCalledTimes(1);
  });

  it('saves the document with the app’s saveFile, and downloads it without one', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const saveFile = vi.fn();
    const { kernel, wrapper } = await viewerWith([], () => null, undefined, { saveFile });
    await kernel.documents.open(bytesInput('doc'), { name: 'Contract' });
    expect(await kernel.documents.save()).toEqual({ status: 'saved' });
    expect(saveFile).toHaveBeenCalledWith(expect.objectContaining({ name: 'Contract.pdf' }), {
      documentId: 'doc',
      purpose: 'document:download',
    });
    expect(click).not.toHaveBeenCalled();

    await wrapper.setProps({ saveFile: undefined });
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
    const handlers = shallowRef<ActionsUiHandlers | undefined>({ openUri: own });
    const shown = shallowRef(true);
    const Adapter = probe(() => useActionsUiAdapter(handlers));
    const Host = probe(() => () => (shown.value ? h(Adapter) : null));
    const { kernel, wrapper } = await viewerWith(
      [actionsPlugin({ openSequence: 'off' })],
      () => h(Host),
      undefined,
      { openUri },
    );
    await kernel.documents.open(bytesInput('doc'));
    await settle();
    const follow = () => kernel.capability(ActionsToken, 'doc').execute(websiteLink, click);

    await follow();
    expect(own).toHaveBeenCalledWith('https://example.com/', { isMap: false, origin: 'user' });

    handlers.value = { alert: () => {} };
    await follow();
    expect(openUri).toHaveBeenCalledWith('https://example.com/', { documentId: 'doc' });

    handlers.value = undefined;
    await wrapper.setProps({ openUri: undefined });
    await follow();
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 1]);

    // Gone with its component, its own handler too, and no `openUri`: nothing opens.
    handlers.value = { openUri: own };
    shown.value = false;
    await settle();
    await follow();
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 1]);
  });
});
