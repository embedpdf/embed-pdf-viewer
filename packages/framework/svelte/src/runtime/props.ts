/**
 * The props of the runtime's components: `<Viewer>`, `<KernelProvider>`, `<DocumentGate>` and
 * `<DocumentScope>`.
 */
import type { Snippet } from 'svelte';
import type {
  Alert,
  AnyPlugin,
  Engine,
  EngineFactory,
  FailedDocumentInfo,
  HostFetch,
  HostPrinter,
  Identity,
  InitialDocument,
  Kernel,
  LockedDocumentInfo,
  OpenUri,
  PickFile,
  SaveFile,
  ViewerPageSettings,
  ViewerSync,
} from '@embedpdf/core';

export interface ViewerProps {
  /**
   * The engine, as an instance or a function. An instance (`{engine}`) is borrowed: the viewer
   * uses it and never destroys it, so one engine made at module scope serves every viewer; a
   * local engine is warmed up on mount. A function (`engine={() => localEngine()}`) is the
   * viewer's own: called on mount, destroyed on unmount. Read once, when the viewer mounts.
   */
  engine: Engine | EngineFactory;
  /** The plugins. Read once, when the viewer mounts. */
  plugins: AnyPlugin[];
  /** Documents to open on startup, with optional tab names. Read once. */
  initialDocuments?: InitialDocument[];
  /**
   * Called once the viewer has started, before the content mounts and before `initialDocuments`
   * open: the door for code that isn't a component (register commands, subscribe to events).
   */
  onReady?: (kernel: Kernel) => void;
  /**
   * Who the user is, for every document opened without an `identity` of its own. Documents
   * opened after a change use the new value; open ones keep theirs. With the cloud engine the
   * document's token decides, and a share link takes it as the visitor's answers to what the
   * link asks.
   * Left out or `null`: nobody.
   */
  identity?: Identity | null;
  /**
   * What the user may do, as permissions, in every document opened without a `scope` of its own.
   * Left out or `null`, they may do everything. Changes reach the documents opened after them.
   */
  scope?: readonly string[] | null;
  /**
   * Annotation sync for every document opened without a `sync` of its own (which replaces this
   * one): `'client'` or `'server'` for the engine's order alone, or `clientSync(connect)` or
   * `serverSync(connect)` to connect each document to your transport as it opens. Written inline
   * it is fine: each document is connected by the `connect` given as it started to open, and
   * open documents keep their connection. Changing the order reaches the documents opened after
   * it. Left out or `null`: no sync.
   */
  sync?: ViewerSync;
  /**
   * What the names of new annotations start with, in every document opened without an
   * `annotationNamePrefix` of its own: one prefix per author, such as `dana:`. Left out or
   * `null`: no prefix.
   */
  annotationNamePrefix?: string | null;
  /** The color every part without a color of its own follows. CSS `--epdf-accent` wins over it. */
  accent?: string;
  /** How pages look: `background` before the picture arrives, and the `shadow` under each page. */
  page?: Partial<ViewerPageSettings>;
  /**
   * How a link in a document opens: your own function, in place of a new browser tab. It gets the
   * address, already checked (a website, an email address or a phone number), and
   * `{ documentId }`, during the user's click. Written inline it is fine: each link calls the
   * latest one. `openExternalUri` is the viewer's own way, for the links you leave to it. Left
   * out or `null`: a new tab.
   */
  openUri?: OpenUri | null;
  /**
   * How the viewer saves a file: your own function, in place of a browser download. It gets the
   * `File`, and `{ kind, documentId }`: only `'document'` is the document itself, an
   * attachment or a snapshot comes from a document too. A promise is waited for; reject with an
   * `AbortError` when the user cancelled. Written inline it is fine: each save calls the
   * latest one. `saveFile` is the viewer's
   * own way, for the files you leave to it. Left out or `null`: a download.
   */
  saveFile?: SaveFile | null;
  /**
   * How the viewer asks the user for a file: your own function, in place of the browser's file
   * dialog. It gets `{ kind, accept, documentId, tool }`: `kind` says what the file is for, such as
   * `'document'` for one to open and `'stamp'` for a picture to place, and `tool` which tool asks
   * and where the user clicked. Return the `File`, or `null` when the user picks none; a promise is
   * waited for. Written inline it is fine: each time calls the latest one. `pickFile` is the
   * viewer's own way, for the files you leave to it. Left out or `null`: the file dialog.
   */
  pickFile?: PickFile | null;
  /**
   * How the viewer shows a message from the PDF: your own function, in place of the browser's
   * `alert()`. It gets the message, and `{ title, documentId }`. The PDF doesn't wait for it, so
   * keep messages in a list: a second one can come while the first still shows. Only for what
   * the PDF says (a script in it, or why its form refuses a value), not for what the viewer tells the
   * user. Written inline it is fine: each message calls the latest one. Left out or `null`:
   * the browser's `alert()`.
   */
  alert?: Alert | null;
  /**
   * Where prints go: your own printer, in place of the browser's print dialog. Each print uses
   * the latest one.
   * `browserPrinter()` is the viewer's own. Left out or `null`: the browser's
   * print dialog.
   */
  printer?: HostPrinter | null;
  /**
   * How a document at a URL downloads: your own `fetch`, to add headers or cookies. It gets the
   * URL and an `init` with the document's cancel `signal`, to pass on. Each download calls the
   * latest one. Left out or `null`: the browser's.
   */
  fetch?: HostFetch | null;
  /** Shown while the viewer starts. */
  fallback?: Snippet;
  /** Shown when the viewer couldn't start, with why. Without it, a failed start shows nothing. */
  error?: Snippet<[error: unknown]>;
  children?: Snippet;
}

export interface KernelProviderProps {
  /** The kernel everything inside reads. Read once: a new kernel takes a new provider. */
  kernel: Kernel;
  children?: Snippet;
}

export interface DocumentGateProps {
  /** Shown while this subtree has no document: none is open, or it's still opening. */
  fallback?: Snippet;
  /** Shown while the document waits for its password; `fallback` without it. */
  locked?: Snippet<[document: LockedDocumentInfo]>;
  /** Shown when the document couldn't be opened, with why; `fallback` without it. */
  error?: Snippet<[document: FailedDocumentInfo]>;
  children?: Snippet;
}

export interface DocumentScopeProps {
  /** The document everything inside talks to. */
  id: string;
  children?: Snippet;
}
