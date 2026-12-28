import type { Engine } from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import { createAppFunctionsFollower } from '../src/app-functions';
import { createKernel } from '../src/kernel';
import { PlatformToken, type HostPlatform, type OpenUri } from '../src/platform';
import type { DeepPartial } from '../src/settings';
import { createTestContext } from '../src/testing';
import type { HostFetch, HostPrinter } from '../src/types';
import { VIEWER_DEFAULTS, viewerSettingsOf, type ViewerSettings } from '../src/viewer-settings';
import { bytesInput, immediateEngine } from './helpers';

/**
 * What the viewer does outside itself: the app's own function (a viewer setting) when it gave
 * one, the host's way otherwise, and always with an address the host has checked.
 */

/**
 * A host that opens only `https:` addresses, and completes a bare `www.` one, as a browser's does;
 * a file it saves and a message it shows are kept.
 */
function hostPlatform() {
  const opened: string[] = [];
  const saved: File[] = [];
  const shown: string[] = [];
  const platform: HostPlatform = {
    addressOf: (uri) =>
      uri.startsWith('www.') ? `https://${uri}` : uri.startsWith('https:') ? uri : null,
    openUri: (address) => void opened.push(address),
    saveFile: (file) => void saved.push(file),
    alert: (message) => void shown.push(message),
  };
  return { platform, opened, saved, shown };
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
  return { kernel, report, opened: host.opened, saved: host.saved, shown: host.shown };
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

describe('a message of the document', () => {
  it('is the host’s to show when the app gives no function of its own', () => {
    const { kernel, shown } = boot();
    const platform = kernel.capability(PlatformToken);

    expect(kernel.getSettings().alert).toBeNull();
    expect(platform.isReplaced('alert')).toBe(false);
    platform.alert('Fill in your name.', { title: 'Form' });
    expect(shown).toEqual(['Fill in your name.']);
  });

  it('is the app’s when it gives one, with its title and its document', async () => {
    const alert = vi.fn();
    const { kernel, shown } = boot({ alert });
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b')); // the active one

    kernel.capability(PlatformToken, 'a').alert('One', { title: 'Form' });
    kernel.capability(PlatformToken).alert('Two', { title: null });

    expect(alert.mock.calls).toEqual([
      ['One', { documentId: 'a', title: 'Form' }],
      ['Two', { documentId: null, title: null }],
    ]);
    expect(shown).toEqual([]);
    expect(kernel.capability(PlatformToken, 'a').isReplaced('alert')).toBe(true);
  });

  it('goes to the app one after another, and never waits for the one before', () => {
    const seen: string[] = [];
    const { kernel } = boot({
      alert: (message) => {
        seen.push(message);
        return new Promise(() => {}); // the app's dialog, still open
      },
    });
    const platform = kernel.capability(PlatformToken);
    for (const message of ['one', 'two', 'three']) platform.alert(message, { title: null });
    expect(seen).toEqual(['one', 'two', 'three']);
  });

  it('follows the setting while the viewer runs, and goes back to the host’s', () => {
    const alert = vi.fn();
    const { kernel, shown } = boot({ alert });
    const platform = kernel.capability(PlatformToken);

    platform.alert('to the app', { title: null });
    kernel.updateSettings({ alert: null });
    platform.alert('to the host', { title: null });

    expect(alert).toHaveBeenCalledTimes(1);
    expect(shown).toEqual(['to the host']);
  });

  it('reports what the app’s function throws or rejects with', async () => {
    const thrown = new Error('no dialog');
    const rejected = new Error('the dialog failed');
    const { kernel, report } = boot({
      alert: () => {
        throw thrown;
      },
    });
    const platform = kernel.capability(PlatformToken);

    platform.alert('Hello', { title: null });
    expect(report).toHaveBeenLastCalledWith(
      expect.objectContaining({ code: 'operation-failed', cause: thrown }),
    );
    kernel.updateSettings({ alert: () => Promise.reject(rejected) });
    platform.alert('Hello', { title: null });
    await vi.waitFor(() =>
      expect(report).toHaveBeenLastCalledWith(
        expect.objectContaining({ code: 'operation-failed', cause: rejected }),
      ),
    );
  });

  it('is shown nowhere by a host without an alert, or without a platform', () => {
    const { platform } = hostPlatform();
    const { alert: _alert, ...silent } = platform;
    for (const host of [silent, undefined]) {
      const report = vi.fn();
      const kernel = createKernel({
        engine: immediateEngine(),
        plugins: [],
        report,
        ...(host ? { platform: host } : {}),
      });
      kernel.capability(PlatformToken).alert('Hello', { title: null });
      expect(report).not.toHaveBeenCalled();
    }
  });

  it('still reaches the app’s function in a kernel whose host gave no platform', () => {
    const alert = vi.fn();
    const kernel = createKernel({
      engine: immediateEngine(),
      plugins: [],
      settings: { alert },
    });
    kernel.capability(PlatformToken).alert('Hello', { title: null });
    expect(alert).toHaveBeenCalledTimes(1);
  });
});

describe('saving a file', () => {
  const picture = () => new File(['png'], 'Contract p1.png', { type: 'image/png' });

  it('is the host’s when the app gives no function of its own', async () => {
    const { kernel, saved } = boot();
    const platform = kernel.capability(PlatformToken);
    const file = picture();

    expect(platform.isReplaced('saveFile')).toBe(false);
    expect(await platform.saveFile(file, { kind: 'snapshot' })).toEqual({
      status: 'saved',
    });
    expect(saved).toEqual([file]);
  });

  it('is the app’s function when it gives one, with the kind and the document', async () => {
    const saveFile = vi.fn();
    const { kernel, saved } = boot({ saveFile });
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b')); // the active one
    const file = picture();

    await kernel.capability(PlatformToken, 'a').saveFile(file, { kind: 'snapshot' });
    await kernel.capability(PlatformToken).saveFile(file, { kind: 'stamp-library' });

    expect(saveFile.mock.calls).toEqual([
      [file, { documentId: 'a', kind: 'snapshot' }],
      [file, { documentId: null, kind: 'stamp-library' }],
    ]);
    expect(saved).toEqual([]);
    expect(kernel.capability(PlatformToken, 'a').isReplaced('saveFile')).toBe(true);
  });

  it('calls the app’s function at once, so its dialog has the user’s click', () => {
    const saveFile = vi.fn();
    const { kernel } = boot({ saveFile });
    void kernel.capability(PlatformToken).saveFile(picture(), { kind: 'snapshot' });
    expect(saveFile).toHaveBeenCalledTimes(1);
  });

  it('says when the user cancelled, and rejects with what else went wrong', async () => {
    const { kernel, report } = boot({
      saveFile: () => Promise.reject(new DOMException('Closed.', 'AbortError')),
    });
    const platform = kernel.capability(PlatformToken);
    const saving = () => platform.saveFile(picture(), { kind: 'snapshot' });

    expect(await saving()).toEqual({ status: 'cancelled' });
    const failure = new Error('the disk is full');
    kernel.updateSettings({
      saveFile: () => {
        throw failure;
      },
    });
    await expect(saving()).rejects.toMatchObject({ code: 'operation-failed', cause: failure });
    expect(report).not.toHaveBeenCalled();
  });

  it('is refused when neither the app nor the host saves files', async () => {
    const kernel = createKernel({ engine: immediateEngine(), plugins: [] });
    await expect(
      kernel.capability(PlatformToken).saveFile(picture(), { kind: 'snapshot' }),
    ).rejects.toMatchObject({ code: 'unsupported' });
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
    const none = { openUri: null, saveFile: null, alert: null, printer: null, fetch: null };
    expect(follow({})).toEqual(none);
    expect(follow(none)).toEqual(none);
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

  it('save a file with the latest saveFile given', async () => {
    const { kernel } = boot();
    const follow = createAppFunctionsFollower();
    const seen: string[] = [];
    for (const count of [1, 2]) {
      const saveFile = (file: File) => seen.push(`${count} ${file.name}`);
      kernel.updateSettings(viewerSettingsOf(follow({ saveFile })));
    }
    const file = new File([], 'a.pdf');
    await kernel.capability(PlatformToken).saveFile(file, { kind: 'pages' });
    expect(seen).toEqual(['2 a.pdf']);
  });

  it('are null in the viewer’s defaults', () => {
    const none = { openUri: null, saveFile: null, alert: null, printer: null, fetch: null };
    expect(VIEWER_DEFAULTS).toMatchObject(none);
    expect(viewerSettingsOf({})).toMatchObject(none);
  });
});

describe('a printer that follows a prop', () => {
  const staged = { print: async () => {}, destroy: () => {} };
  /** A printer as an app writes it inline: a new object at every render. */
  const inline = (log: string[], name: string, more: Partial<HostPrinter> = {}): HostPrinter => ({
    stage: async () => (log.push(name), staged),
    ...more,
  });

  it('is one printer while it can do the same, which prints with the latest one given', async () => {
    const { kernel } = boot();
    const follow = createAppFunctionsFollower();
    const changed = vi.fn();
    const log: string[] = [];
    kernel.onSettingsChanged(changed);
    for (let count = 0; count < 100; count += 1) {
      kernel.updateSettings(viewerSettingsOf(follow({ printer: inline(log, `${count}`) })));
    }

    expect(changed).toHaveBeenCalledTimes(1);
    await kernel.getSettings().printer!.stage([], { name: 'Contract' });
    expect(log).toEqual(['99']);
  });

  it('is another one once it can do something else, and the old one still works', async () => {
    const follow = createAppFunctionsFollower();
    const log: string[] = [];
    const pictures = follow({ printer: inline(log, 'pictures') }).printer!;
    const stagePdf = async () => (log.push('pdf'), staged);
    const pdf = follow({ printer: inline(log, 'both', { stagePdf }) }).printer!;
    const onATap = follow({ printer: inline(log, 'tap', { needsTap: true }) }).printer!;

    expect(pictures.stagePdf).toBeUndefined();
    expect(pdf).not.toBe(pictures);
    expect(onATap).toMatchObject({ needsTap: true });
    expect(onATap.stagePdf).toBeUndefined();
    await pdf.stagePdf!(new Uint8Array(), { name: 'Contract' });
    await pictures.stage([], { name: 'Contract' });
    expect(log).toEqual(['pdf', 'pictures']);
  });

  it('keeps a class instance’s own `this`', async () => {
    class Kiosk implements HostPrinter {
      readonly names: string[] = [];
      async stage(_sheets: unknown, { name }: { readonly name: string }) {
        this.names.push(name);
        return staged;
      }
    }
    const kiosk = new Kiosk();
    await createAppFunctionsFollower()({ printer: kiosk }).printer!.stage([], { name: 'Contract' });
    expect(kiosk.names).toEqual(['Contract']);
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

  it('gets a platform in a test context that opens the addresses a browser does, nowhere', async () => {
    const platform = createTestContext().get(PlatformToken);

    expect(platform.openUri('https://a.test')).toBe(true);
    expect(platform.openUri('mailto:dana@a.test')).toBe(true);
    expect(platform.openUri('javascript:alert(1)')).toBe(false);
    expect(platform.isReplaced('openUri')).toBe(false);
    expect(() => platform.alert('Hello', { title: null })).not.toThrow();
    const file = new File([], 'a.pdf');
    expect(await platform.saveFile(file, { kind: 'pages' })).toEqual({ status: 'saved' });
  });
});
