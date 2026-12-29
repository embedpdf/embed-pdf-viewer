/**
 * What `provideEmbedPdf(config, ...features)` takes: the config (the engine, the documents to
 * open, the viewer's settings, or a kernel someone else made) and one feature per plugin
 * (`withStage()`, `withSearch()`). Both are read once, when the viewer starts.
 */
import type { Provider, Type } from '@angular/core';
import type {
  AnyPlugin,
  Engine,
  HostFetch,
  HostPrinter,
  Alert,
  Identity,
  InitialDocument,
  Kernel,
  OpenUri,
  PickFile,
  SaveFile,
  ViewerPageSettings,
  ViewerSync,
} from '@embedpdf/core';

/**
 * The engine: an instance, or a function that makes one.
 *
 * - An instance is borrowed: the viewer uses it and never destroys it, so one engine made at
 *   module scope can serve every viewer and route.
 * - A function is the viewer's own: the viewer calls it in the browser when it starts, and
 *   destroys the engine when the component or route that provides the viewer goes away. It may
 *   return a promise, so `() => import('@embedpdf/engine').then((m) => m.localEngine())` keeps
 *   the engine out of the page's first download.
 */
export type EngineSource = Engine | (() => Engine | Promise<Engine>);

export interface EmbedPdfConfig {
  readonly engine: EngineSource;
  /**
   * Documents to open when the viewer starts. Every tab appears at once; the one marked
   * `active`, else the first, becomes the active document. One that fails shows `error` in its
   * tab and doesn't stop the others.
   */
  readonly initialDocuments?: readonly InitialDocument[];
  /**
   * Who the user is, for every document opened without an `identity` of its own. With the
   * cloud engine the document's token decides, and a share link takes it as the visitor's
   * answers to what the link asks. Change it later with
   * `inject(EpdfViewer).updateSettings({ identity })`.
   * Left out or `null`: nobody.
   */
  readonly identity?: Identity | null;
  /**
   * What the user may do, as permissions, in every document opened without a `scope` of its
   * own. Left out or `null`, they may do everything.
   */
  readonly scope?: readonly string[] | null;
  /**
   * Annotation sync for every document opened without a `sync` of its own: `'client'` or
   * `'server'` for the engine's order alone, or `clientSync(connect)` or `serverSync(connect)`
   * to connect each document to your transport as it opens. Change it later with
   * `inject(EpdfViewer).updateSettings({ sync })`: the documents opened after it use the new
   * one, and open documents keep their connection. Left out or `null`: no sync.
   */
  readonly sync?: ViewerSync;
  /**
   * What the names of new annotations start with, in every document opened without an
   * `annotationNamePrefix` of its own: one prefix per author, such as `dana:`. Left out or
   * `null`: no prefix.
   */
  readonly annotationNamePrefix?: string | null;
  /** The color every part without a color of its own follows. CSS `--epdf-accent` wins over it. */
  readonly accent?: string;
  /** How pages look: `background` before the picture arrives, and the `shadow` under each page. */
  readonly page?: Partial<ViewerPageSettings>;
  /**
   * How a link in a document opens: your own function, in place of a new browser tab. It gets the
   * address, already checked (a website, an email address or a phone number), and
   * `{ documentId }`, during the user's click. It may use `inject()`. `openExternalUri` is the
   * viewer's own way, for the links you leave to it. Change it later with
   * `inject(EpdfViewer).updateSettings({ openUri })`. Left out or `null`: a new tab.
   */
  readonly openUri?: OpenUri | null;
  /**
   * How the viewer saves a file: your own function, in place of a browser download. It gets the
   * `File`, and `{ kind, documentId }`: only `'document'` is the document itself, an
   * attachment or a snapshot comes from a document too. A promise is waited for; reject with an
   * `AbortError` when the user cancelled. It may use `inject()` before its first `await`.
   * `saveFile` is the viewer's own way, for the files you leave to it. Change it later with
   * `inject(EpdfViewer).updateSettings({ saveFile })`. Left out or `null`: a download.
   */
  readonly saveFile?: SaveFile | null;
  /**
   * How the viewer asks the user for a file: your own function, in place of the browser's file
   * dialog. It gets `{ kind, accept, documentId, tool }`: `kind` says what the file is for, such as
   * `'document'` for one to open and `'stamp'` for a picture to place, and `tool` which tool asks
   * and where the user clicked. Return the `File`, or `null` when the user picks none; a promise is
   * waited for. It may use `inject()` before its first `await`. `pickFile` is the viewer's own way,
   * for the files you leave to it. Change it later with
   * `inject(EpdfViewer).updateSettings({ pickFile })`. Left out or `null`: the file dialog.
   */
  readonly pickFile?: PickFile | null;
  /**
   * How the viewer shows a message from the PDF: your own function, in place of the browser's
   * `alert()`. It gets the message, and `{ title, documentId }`. The PDF doesn't wait for it, so
   * keep messages in a list: a second one can come while the first still shows. Only for what
   * the PDF says (a script in it, or why its form refuses a value), not for what the viewer tells the
   * user. It may use `inject()` before its first `await`. Change it later with
   * `inject(EpdfViewer).updateSettings({ alert })`. Left out or `null`: the browser's `alert()`.
   */
  readonly alert?: Alert | null;
  /**
   * Where prints go: your own printer, in place of the browser's print dialog. Its methods may
   * use `inject()` before their first `await`. `browserPrinter()` is the viewer's own. Change it
   * later with `inject(EpdfViewer).updateSettings({ printer })`. Left out or `null`: the
   * browser's print dialog.
   */
  readonly printer?: HostPrinter | null;
  /**
   * How a document at a URL downloads: your own `fetch`, to add headers or cookies. It gets the
   * URL and an `init` with the document's cancel `signal`, to pass on, and may use `inject()`
   * before its first `await`. Change it later with
   * `inject(EpdfViewer).updateSettings({ fetch })`. Left out or `null`: the browser's.
   */
  readonly fetch?: HostFetch | null;
}

/**
 * A kernel someone else created and owns, for `provideEmbedPdf({ kernel })`: every service,
 * component and directive under that injector works against it, and the injector neither starts
 * nor destroys it. The full viewer's Angular wrapper gives the templates you put in it one of
 * these, with the viewer's kernel. Its plugins are the kernel's: a feature's `plugins` are not
 * registered again, while its services, providers and `setup` work as with a kernel of its own.
 */
export interface EmbedPdfKernelConfig {
  readonly kernel: Kernel;
}

/**
 * One feature of `provideEmbedPdf()`: the plugins it registers, and the Angular side of them.
 * A plugin's entry point exports its feature as `withX(options)`.
 */
export interface EmbedPdfFeature {
  readonly plugins: readonly AnyPlugin[];
  /**
   * The plugin's services (`EpdfSearch`). They are provided next to the viewer, and again
   * under every `[epdfDocumentScope]`, where they act on that document.
   */
  readonly services?: readonly Type<unknown>[];
  /** Anything else the feature puts next to the viewer. */
  readonly providers?: readonly Provider[];
  /**
   * Runs once in the browser, right after the viewer is created, in the injection context of
   * the providers: it may `inject()` services and create effects, which live as long as the
   * viewer.
   */
  readonly setup?: () => void;
}

/** What the viewer is doing: starting, running, or failed to start (see `EpdfViewer.error()`). */
export type EpdfViewerStatus = 'starting' | 'ready' | 'error';
