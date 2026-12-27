import type { Engine } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { createAppFunctionsFollower } from '../src/app-functions';
import { createKernel } from '../src/kernel';
import { PlatformToken, type HostPlatform, type OpenUri } from '../src/platform';
import type { DeepPartial } from '../src/settings';
import { createTestContext } from '../src/testing';
import type { HostFetch } from '../src/types';
import { VIEWER_DEFAULTS, viewerSettingsOf, type ViewerSettings } from '../src/viewer-settings';
import { bytesInput, immediateEngine } from './helpers';

/**
 * What the viewer does outside itself: the app's own function (a viewer setting) when it gave
 * one, the host's way otherwise, and always with an address the host has checked.
 */

/** A host that opens only `https:` addresses, and completes a bare `www.` one, as a browser's does. */
function hostPlatform() {
  const opened: string[] = [];
  const platform: HostPlatform = {
    addressOf: (uri) =>
      uri.startsWith('www.') ? `https://${uri}` : uri.startsWith('https:') ? uri : null,
    openUri: (address) => void opened.push(address),
  };
  return { platform, opened };
}

function boot(settings?: DeepPartial<ViewerSettings>, engine: Engine = immediateEngine()) {
  const host = hostPlatform();
  const report = vi.fn();
  const kernel = createKernel({
    engine,
    plugins: [],
    platform: host.platform,
    report,
    ...(settings ? { settings } : {}),
  });
  return { kernel, report, opened: host.opened };
}

describe('opening an address', () => {
  it('is the host’s when the app gives no function of its own', () => {
    const { kernel, opened } = boot();
    const platform = kernel.capability(PlatformToken);

    expect(kernel.getSettings().openUri).toBeNull();
    expect(platform.isReplaced('openUri')).toBe(false);
    expect(platform.openUri('www.acme.com')).toBe(true);
    expect(opened).toEqual(['https://www.acme.com']);
  });

  it('is the app’s function when it gives one, with the address checked and the document', async () => {
    const openUri = vi.fn();
    const { kernel, opened } = boot({ openUri });
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b')); // the active one

    expect(kernel.capability(PlatformToken, 'a').openUri('www.acme.com')).toBe(true);
    expect(kernel.capability(PlatformToken).openUri('https://b.test')).toBe(true);

    expect(openUri.mock.calls).toEqual([
      ['https://www.acme.com', { documentId: 'a' }],
      // Asked for no document: none is named, not the active one.
      ['https://b.test', { documentId: null }],
    ]);
    expect(opened).toEqual([]);
    expect(kernel.capability(PlatformToken, 'a').isReplaced('openUri')).toBe(true);
  });

  it('opens an address that isn’t allowed nowhere: not the app’s function, not the host', () => {
    const openUri = vi.fn();
    const { kernel, opened } = boot({ openUri });
    const platform = kernel.capability(PlatformToken);

    expect(platform.openUri('javascript:alert(1)')).toBe(false);
    expect(platform.addressOf('javascript:alert(1)')).toBeNull();
    kernel.updateSettings({ openUri: null });
    expect(platform.openUri('javascript:alert(1)')).toBe(false);

    expect(openUri).not.toHaveBeenCalled();
    expect(opened).toEqual([]);
  });

  it('follows the setting while the viewer runs, and goes back to the host’s', () => {
    const first = vi.fn();
    const second = vi.fn();
    const { kernel, opened } = boot({ openUri: first });
    const platform = kernel.capability(PlatformToken);

    platform.openUri('https://one.test');
    kernel.updateSettings({ openUri: second });
    platform.openUri('https://two.test');
    kernel.updateSettings({ openUri: null });
    platform.openUri('https://three.test');

    expect(first).toHaveBeenCalledTimes(1);
    expect(second).toHaveBeenCalledTimes(1);
    expect(opened).toEqual(['https://three.test']);
  });

  it('reports what the app’s function throws or rejects with, and answers that it was handled', async () => {
    const thrown = new Error('no dialog');
    const rejected = new Error('the dialog failed');
    const { kernel, report } = boot({
      openUri: () => {
        throw thrown;
      },
    });
    const platform = kernel.capability(PlatformToken);

    expect(platform.openUri('https://a.test')).toBe(true);
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'operation-failed', cause: thrown }),
    );

    kernel.updateSettings({ openUri: () => Promise.reject(rejected) });
    expect(platform.openUri('https://a.test')).toBe(true);
    await vi.waitFor(() =>
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({ code: 'operation-failed', cause: rejected }),
      ),
    );
  });

  it('opens nothing in a kernel whose host gave no platform', () => {
    const openUri = vi.fn();
    const kernel = createKernel({
      engine: immediateEngine(),
      plugins: [],
      settings: { openUri },
    });

    expect(kernel.capability(PlatformToken).openUri('https://a.test')).toBe(false);
    expect(openUri).not.toHaveBeenCalled();
  });

  it('takes a function that returns anything', () => {
    // Checked by `pnpm typecheck`: neither line may need a wrapper.
    const seen: string[] = [];
    const settings: DeepPartial<ViewerSettings>[] = [
      { openUri: (uri) => seen.push(uri) },
      { openUri: async (uri) => seen.length > 0 && uri !== '' },
    ];
    expect(settings).toHaveLength(2);
  });
});

describe('how a URL downloads', () => {
  const pdf = async () => ({
    ok: true,
    status: 200,
    arrayBuffer: async () => new TextEncoder().encode('%PDF-1.7').buffer as ArrayBuffer,
  });

  it('is the app’s fetch before the host’s, the latest one, and the host’s once it goes', async () => {
    const calls: string[] = [];
    const as =
      (name: string): HostFetch =>
      (url) => {
        calls.push(`${name} ${url}`);
        return pdf();
      };
    const kernel = createKernel({
      engine: immediateEngine(),
      plugins: [],
      fetch: as('host'),
      settings: { fetch: as('app') },
    });

    await kernel.documents.open({ kind: 'url', id: 'a', url: '/a.pdf' });
    kernel.updateSettings({ fetch: as('later') });
    await kernel.documents.open({ kind: 'url', id: 'b', url: '/b.pdf' });
    kernel.updateSettings({ fetch: null });
    await kernel.documents.open({ kind: 'url', id: 'c', url: '/c.pdf' });

    expect(calls).toEqual(['app /a.pdf', 'later /b.pdf', 'host /c.pdf']);
  });
});

describe('functions that follow props', () => {
  it('are one function for as long as the viewer lives, which calls the latest one given', () => {
    const { kernel } = boot();
    const follow = createAppFunctionsFollower();
    const changed = vi.fn();
    const seen: string[] = [];
    const render = (count: number) =>
      kernel.updateSettings(
        viewerSettingsOf({ ...follow({ openUri: (uri) => seen.push(`${count} ${uri}`) }) }),
      );

    kernel.onSettingsChanged(changed);
    for (let count = 0; count < 100; count += 1) render(count);

    expect(changed).toHaveBeenCalledTimes(1);
    kernel.capability(PlatformToken).openUri('https://a.test');
    expect(seen).toEqual(['99 https://a.test']);
  });

  it('are none when a prop is left out or null, and the same function when it comes back', () => {
    const follow = createAppFunctionsFollower();
    const openUri: OpenUri = () => {};

    const given = follow({ openUri }).openUri;
    expect(follow({})).toEqual({ openUri: null, fetch: null });
    expect(follow({ openUri: null, fetch: null })).toEqual({ openUri: null, fetch: null });
    expect(follow({ openUri: () => {} }).openUri).toBe(given);
  });

  it('call the app’s function without a `this`, as the browser’s own fetch needs', async () => {
    const follow = createAppFunctionsFollower();
    const receivers: unknown[] = [];
    const fetch = function (this: unknown) {
      receivers.push(this);
      return pdfless();
    } as HostFetch;
    const pdfless = async () => ({
      ok: false,
      status: 404,
      arrayBuffer: async () => new ArrayBuffer(0),
    });

    await follow({ fetch }).fetch!('/a.pdf', { signal: new AbortController().signal });

    expect(receivers).toEqual([undefined]);
  });

  it('are null in the viewer’s defaults', () => {
    expect(VIEWER_DEFAULTS).toMatchObject({ openUri: null, fetch: null });
    expect(viewerSettingsOf({})).toMatchObject({ openUri: null, fetch: null });
  });
});

describe('a plugin', () => {
  it.each([
    ['without declaring it', {}],
    ['also when it requires it', { requires: [PlatformToken] }],
    ['also when it declares it as optional', { optional: [PlatformToken] }],
  ])('resolves the platform for its own document, %s', async (_how, declared) => {
    const openUri = vi.fn();
    const host = hostPlatform();
    const kernel = createKernel({
      engine: immediateEngine(),
      plugins: [
        {
          id: 'website',
          scope: 'document',
          ...declared,
          create: (ctx) => ({
            api: undefined,
            connect: () => void ctx.get(PlatformToken).openUri('https://a.test'),
          }),
        },
      ],
      platform: host.platform,
      settings: { openUri },
    });
    await kernel.start();
    await kernel.documents.open(bytesInput('a'));

    expect(openUri).toHaveBeenCalledWith('https://a.test', { documentId: 'a' });
    await kernel.destroy();
  });

  it('gets a platform in a test context that opens the addresses a browser does, nowhere', () => {
    const platform = createTestContext().get(PlatformToken);

    expect(platform.openUri('https://a.test')).toBe(true);
    expect(platform.openUri('mailto:dana@a.test')).toBe(true);
    expect(platform.openUri('javascript:alert(1)')).toBe(false);
    expect(platform.isReplaced('openUri')).toBe(false);
  });
});
