/**
 * The functions an app gives the viewer in place of the viewer's own way (`openUri`, `saveFile`,
 * `printer`, `fetch`): each may use `inject()` when it's called, changes with the viewer's settings, and goes before
 * the browser's defaults that `withActionsUi()` installs.
 */
import { inject, Injectable } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  ActionsToken,
  withActions,
  withActionsUi,
  type ActionContext,
  type ActionsUiHandlers,
  type PdfActionTree,
} from '@embedpdf/angular/actions';
import {
  EpdfDocuments,
  EpdfViewer,
  PlatformToken,
  type EmbedPdfConfig,
  type Engine,
  type HostPrinter,
} from '@embedpdf/angular/runtime';
import { bytesInput, fakeEngine, kernelOf, mount, viewerHost } from './fixtures';

/** A service of the app's, which its functions inject. */
@Injectable({ providedIn: 'root' })
class Journal {
  readonly lines: string[] = [];
}

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
});

describe('provideEmbedPdf({ openUri, saveFile, printer, fetch })', () => {
  it('calls each in an injection context', async () => {
    const fixture = await mount(
      viewerHost({
        template: '',
        config: {
          openUri: (uri, { documentId }) => inject(Journal).lines.push(`${documentId}: ${uri}`),
          fetch: async (url) => {
            inject(Journal).lines.push(`download ${url}`);
            return new Response('%PDF-1.7');
          },
        },
      }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'));

    kernel.capability(PlatformToken, 'a').openUri('www.example.com');
    await kernel.documents.open({ kind: 'url', id: 'c', url: 'https://example.com/c.pdf' });
    expect(TestBed.inject(Journal).lines).toEqual([
      'a: https://www.example.com',
      'download https://example.com/c.pdf',
    ]);
  });

  it('calls one given while the viewer runs in an injection context too', async () => {
    const fixture = await mount(viewerHost({ template: '' }));
    const viewer = fixture.debugElement.injector.get(EpdfViewer);
    const kernel = kernelOf(fixture);
    viewer.updateSettings({
      openUri: (uri) => inject(Journal).lines.push(uri),
      fetch: async (url) => {
        inject(Journal).lines.push(`download ${url}`);
        return new Response('%PDF-1.7');
      },
    });

    kernel.capability(PlatformToken).openUri('www.example.com');
    await kernel.documents.open({ kind: 'url', id: 'c', url: 'https://example.com/c.pdf' });
    expect(TestBed.inject(Journal).lines).toEqual([
      'https://www.example.com',
      'download https://example.com/c.pdf',
    ]);
  });

  it('calls one given before the viewer starts in an injection context too', async () => {
    let arrive!: (engine: Engine) => void;
    const loading = new Promise<Engine>((resolve) => (arrive = resolve));
    const fixture = await mount(viewerHost({ template: '', config: { engine: () => loading } }));
    fixture.debugElement.injector
      .get(EpdfViewer)
      .updateSettings({ openUri: (uri) => inject(Journal).lines.push(uri) });

    arrive(fakeEngine().engine);
    await vi.waitFor(() => kernelOf(fixture).capability(PlatformToken).openUri('www.example.com'));
    expect(TestBed.inject(Journal).lines).toEqual(['https://www.example.com']);
  });

  it('is no change when the app gives the viewer the function it has', async () => {
    const openUri = vi.fn();
    const later = vi.fn();
    const fixture = await mount(viewerHost({ template: '', config: { openUri } }));
    const viewer = fixture.debugElement.injector.get(EpdfViewer);
    const kernel = kernelOf(fixture);
    let changes = 0;
    kernel.onSettingsChanged(() => (changes += 1));

    viewer.updateSettings({ openUri });
    viewer.updateSettings({ openUri: viewer.settings().openUri });
    expect(changes).toBe(0);

    viewer.updateSettings({ openUri: later });
    viewer.updateSettings({ openUri: later });
    expect(changes).toBe(1);

    viewer.resetSettings();
    kernel.capability(PlatformToken).openUri('www.example.com');
    expect([openUri, later].map((way) => way.mock.calls.length)).toEqual([1, 0]);
  });

  it('appears and goes while the viewer runs', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const openUri = vi.fn();
    const fixture = await mount(viewerHost({ template: '' }));
    const viewer = fixture.debugElement.injector.get(EpdfViewer);
    const platform = kernelOf(fixture).capability(PlatformToken);
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('www.example.com');
    expect(open).toHaveBeenCalledWith('https://www.example.com', '_blank', 'noopener,noreferrer');

    viewer.updateSettings({ openUri });
    expect(platform.isReplaced('openUri')).toBe(true);
    platform.openUri('www.example.com');
    expect(openUri).toHaveBeenCalledWith('https://www.example.com', { documentId: null });

    viewer.updateSettings({ openUri: null });
    expect(platform.isReplaced('openUri')).toBe(false);
    platform.openUri('https://example.com/');
    expect(open).toHaveBeenCalledTimes(2);
    expect(openUri).toHaveBeenCalledTimes(1);
  });
});

describe('provideEmbedPdf({ saveFile })', () => {
  const picture = new File(['png'], 'p1.png', { type: 'image/png' });

  it('saves in an injection context, with what the file is and whose', async () => {
    const fixture = await mount(
      viewerHost({
        template: '',
        config: {
          saveFile: (file, { purpose, documentId }) =>
            inject(Journal).lines.push(`${documentId}: ${purpose} ${file.name}`),
        },
      }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'), { name: 'Contract' });
    const documents = fixture.debugElement.injector.get(EpdfDocuments);

    expect(await documents.save()).toEqual({ status: 'saved' });
    await kernel.capability(PlatformToken, 'a').saveFile(picture, { purpose: 'snapshot:save' });
    expect(TestBed.inject(Journal).lines).toEqual([
      'a: document:download Contract.pdf',
      'a: snapshot:save p1.png',
    ]);
  });

  it('is a download when it goes while the viewer runs', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const saveFile = vi.fn();
    const fixture = await mount(viewerHost({ template: '', config: { saveFile } }));
    const platform = kernelOf(fixture).capability(PlatformToken);
    await platform.saveFile(picture, { purpose: 'page:extract' });
    fixture.debugElement.injector.get(EpdfViewer).updateSettings({ saveFile: null });
    await platform.saveFile(picture, { purpose: 'page:extract' });
    expect([saveFile, click].map((way) => way.mock.calls.length)).toEqual([1, 1]);
  });
});

describe('provideEmbedPdf({ printer })', () => {
  const staged = { print: async () => {}, destroy: () => {} };

  it('prints in an injection context, as what the printer can do', async () => {
    const printer: HostPrinter = {
      needsTap: true,
      stage: async () => (inject(Journal).lines.push('pictures'), staged),
      stagePdf: async () => (inject(Journal).lines.push('pdf'), staged),
    };
    const fixture = await mount(viewerHost({ template: '', config: { printer } }));
    const given = kernelOf(fixture).getSettings().printer!;
    await given.stage([], { name: 'a' });
    await given.stagePdf!(new Uint8Array(), { name: 'a' });
    expect(TestBed.inject(Journal).lines).toEqual(['pictures', 'pdf']);
    expect(given.needsTap).toBe(true);
  });

  it('is replaced whole, and no change when the app gives the viewer the one it has', async () => {
    const first: HostPrinter = { stage: async () => staged, stagePdf: async () => staged };
    const second: HostPrinter = { stage: async () => staged };
    const fixture = await mount(viewerHost({ template: '', config: { printer: first } }));
    const viewer = fixture.debugElement.injector.get(EpdfViewer);
    const kernel = kernelOf(fixture);
    let changes = 0;
    kernel.onSettingsChanged(() => (changes += 1));

    viewer.updateSettings({ printer: first });
    viewer.updateSettings({ printer: viewer.settings().printer });
    expect(changes).toBe(0);
    viewer.updateSettings({ printer: second });
    expect(changes).toBe(1);
    expect(kernel.getSettings().printer!.stagePdf).toBeUndefined();
  });
});

describe('withActionsUi()', () => {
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

  /** Follow the website link in a viewer with `handlers` and `config`. */
  async function follow(handlers: ActionsUiHandlers | undefined, config: Partial<EmbedPdfConfig>) {
    const fixture = await mount(
      viewerHost({
        template: '',
        config,
        features: [withActions({ openSequence: 'off' }), withActionsUi(handlers)],
      }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('doc'));
    await kernel.capability(ActionsToken, 'doc').execute(websiteLink, click);
    fixture.destroy();
    TestBed.resetTestingModule();
  }

  it('opens a website with its own handler, then the viewer’s openUri, then the browser', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const openUri = vi.fn();
    const own = vi.fn();

    await follow({ openUri: own }, { openUri });
    expect(own).toHaveBeenCalledWith('https://example.com/', { isMap: false, origin: 'user' });

    await follow({ alert: () => {} }, { openUri });
    expect(openUri).toHaveBeenCalledWith('https://example.com/', { documentId: 'doc' });

    await follow(undefined, {});
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 1]);
  });
});
