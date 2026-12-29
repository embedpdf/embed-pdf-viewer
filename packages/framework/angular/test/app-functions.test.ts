/**
 * The functions an app gives the viewer in place of the viewer's own way (`openUri`, `saveFile`,
 * `pickFile`, `alert`, `printer`, `fetch`): each may use `inject()` when it's called, and changes
 * with the viewer's settings. Links open and messages show with nothing else installed, and
 * `withActionsUi()` puts the active document's own handlers before them.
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
  type EmbedPdfFeature,
  type Engine,
  type HostPrinter,
  type Kernel,
} from '@embedpdf/angular/runtime';
import { ActionsToken as ActionsHostToken } from '@embedpdf/plugin-actions/contract/host';
import { bytesInput, fakeEngine, kernelOf, mount, viewerHost } from './fixtures';

/** A service of the app's, which its functions inject. */
@Injectable({ providedIn: 'root' })
class Journal {
  readonly lines: string[] = [];
}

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

afterEach(() => {
  TestBed.resetTestingModule();
  vi.restoreAllMocks();
  vi.unstubAllGlobals();
});

describe('provideEmbedPdf({ openUri, saveFile, pickFile, alert, printer, fetch })', () => {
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
          saveFile: (file, { kind, documentId }) =>
            inject(Journal).lines.push(`${documentId}: ${kind} ${file.name}`),
        },
      }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'), { name: 'Contract' });
    const documents = fixture.debugElement.injector.get(EpdfDocuments);

    expect(await documents.save()).toEqual({ status: 'saved' });
    await kernel.capability(PlatformToken, 'a').saveFile(picture, { kind: 'snapshot' });
    expect(TestBed.inject(Journal).lines).toEqual([
      'a: document Contract.pdf',
      'a: snapshot p1.png',
    ]);
  });

  it('is a download when it goes while the viewer runs', async () => {
    const click = vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(() => {});
    const saveFile = vi.fn();
    const fixture = await mount(viewerHost({ template: '', config: { saveFile } }));
    const platform = kernelOf(fixture).capability(PlatformToken);
    await platform.saveFile(picture, { kind: 'pages' });
    fixture.debugElement.injector.get(EpdfViewer).updateSettings({ saveFile: null });
    await platform.saveFile(picture, { kind: 'pages' });
    expect([saveFile, click].map((way) => way.mock.calls.length)).toEqual([1, 1]);
  });
});

describe('provideEmbedPdf({ pickFile })', () => {
  const file = new File(['%PDF'], 'contract.pdf');

  it('asks in an injection context, with what the file is for and whose', async () => {
    const fixture = await mount(
      viewerHost({
        template: '',
        config: {
          pickFile: ({ kind, documentId }) => {
            inject(Journal).lines.push(`${documentId}: ${kind}`);
            return file;
          },
        },
      }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));

    expect(await kernel.capability(PlatformToken, 'a').pickFile({ kind: 'attachment' })).toBe(file);
    expect(await kernel.capability(PlatformToken).pickFile({ kind: 'document' })).toBe(file);
    expect(TestBed.inject(Journal).lines).toEqual(['a: attachment', 'null: document']);
  });

  it('is the file dialog when it goes while the viewer runs', async () => {
    const dialogs: string[] = [];
    vi.spyOn(HTMLElement.prototype, 'click').mockImplementation(function (this: HTMLElement) {
      dialogs.push((this as HTMLInputElement).accept);
      this.dispatchEvent(new Event('cancel'));
    });
    const pickFile = vi.fn(() => file);
    const fixture = await mount(viewerHost({ template: '', config: { pickFile } }));
    const platform = kernelOf(fixture).capability(PlatformToken);
    await platform.pickFile({ kind: 'document', accept: '.pdf' });
    fixture.debugElement.injector.get(EpdfViewer).updateSettings({ pickFile: null });
    expect(await platform.pickFile({ kind: 'document', accept: '.pdf' })).toBeNull();
    expect(pickFile).toHaveBeenCalledTimes(1);
    expect(dialogs).toEqual(['.pdf']);
  });
});

describe('a PDF’s links and messages, with nothing but withActions()', () => {
  const viewer = (config: Partial<EmbedPdfConfig> = {}, features: EmbedPdfFeature[] = []) =>
    mount(viewerHost({ template: '', config, features: [withActions(), ...features] }));

  it('open in a tab and show in the browser, for a document in view or not', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const kernel = kernelOf(await viewer());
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

  it('go to the app’s functions, which may inject(), each with its document', async () => {
    const browser = vi.fn();
    vi.stubGlobal('alert', browser);
    const fixture = await viewer({
      openUri: (uri, { documentId }) => inject(Journal).lines.push(`${documentId}: ${uri}`),
      alert: (message, { documentId, title }) =>
        inject(Journal).lines.push(`${documentId}: ${title ?? 'no title'}, ${message}`),
    });
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));
    await kernel.documents.open(bytesInput('b'));
    kernel.documents.setActive('a');

    say(kernel, 'a', 'one', 'two', 'three');
    await follow(kernel, 'b');
    expect(TestBed.inject(Journal).lines).toEqual([
      'a: no title, one',
      'a: no title, two',
      'a: no title, three',
      'b: https://example.com/',
    ]);
    expect(browser).not.toHaveBeenCalled();
  });

  it('go to a function given while the viewer runs, and back to the browser', async () => {
    const browser = vi.fn();
    vi.stubGlobal('alert', browser);
    const fixture = await viewer();
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('a'));
    const settings = fixture.debugElement.injector.get(EpdfViewer);
    settings.updateSettings({ alert: (message) => inject(Journal).lines.push(message) });
    say(kernel, 'a', 'to the app');
    settings.updateSettings({ alert: null });
    say(kernel, 'a', 'to the browser');
    expect(TestBed.inject(Journal).lines).toEqual(['to the app']);
    expect(browser.mock.calls).toEqual([['to the browser']]);
  });

  it('are off with a function that does nothing', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const kernel = kernelOf(await viewer({ openUri: () => {}, alert: () => {} }));
    await kernel.documents.open(bytesInput('a'));
    await follow(kernel, 'a');
    say(kernel, 'a', 'Hello');
    expect(open).not.toHaveBeenCalled();
    expect(alert).not.toHaveBeenCalled();
  });

  it('happen once when the app still has withActionsUi() without handlers', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const alert = vi.fn();
    vi.stubGlobal('alert', alert);
    const kernel = kernelOf(await viewer({}, [withActionsUi()]));
    await kernel.documents.open(bytesInput('a'));
    await follow(kernel, 'a');
    say(kernel, 'a', 'Hello');
    expect(open).toHaveBeenCalledTimes(1);
    expect(alert).toHaveBeenCalledTimes(1);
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
  /** Follow the website link in a viewer with `handlers` and `config`. */
  async function followWith(
    handlers: ActionsUiHandlers | undefined,
    config: Partial<EmbedPdfConfig>,
  ) {
    const fixture = await mount(
      viewerHost({
        template: '',
        config,
        features: [withActions({ openSequence: 'off' }), withActionsUi(handlers)],
      }),
    );
    const kernel = kernelOf(fixture);
    await kernel.documents.open(bytesInput('doc'));
    await follow(kernel, 'doc');
    fixture.destroy();
    TestBed.resetTestingModule();
  }

  it('opens a website with its own handler, then the viewer’s openUri, then the browser', async () => {
    const open = vi.spyOn(window, 'open').mockReturnValue(null);
    const openUri = vi.fn();
    const own = vi.fn();

    await followWith({ openUri: own }, { openUri });
    expect(own).toHaveBeenCalledWith('https://example.com/', { isMap: false, origin: 'user' });

    await followWith({ alert: () => {} }, { openUri });
    expect(openUri).toHaveBeenCalledWith('https://example.com/', { documentId: 'doc' });

    await followWith(undefined, {});
    expect(open).toHaveBeenCalledWith('https://example.com/', '_blank', 'noopener,noreferrer');
    expect([own, openUri, open].map((way) => way.mock.calls.length)).toEqual([1, 1, 1]);
  });
});
