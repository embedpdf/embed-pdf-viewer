/**
 * What the viewer does outside itself: opening a website, an email address or a phone number,
 * saving a file, asking the user for one, and showing a message of the document's. Two sides give a
 * way to do each. The host's (`createKernel({ platform })`, `browserPlatform()` from
 * `@embedpdf/web`) also says which addresses may open at all. The app's own is a setting of the
 * viewer (`ViewerSettings.openUri`, `saveFile`, `pickFile`, `alert`), and wins over the host's.
 *
 * Plugins, commands and an app's own components ask {@link PlatformToken}, which every kernel
 * has, and never choose between the two themselves.
 */
import type { PagePoint, PageRef } from '@embedpdf/engine-core/runtime';

import { PluginError, toPluginError } from './errors';
import type { CapabilityToken } from './types';

/** Which document something the viewer asks the app to do comes from. */
export interface AppContext {
  /** The document's id, or null when it comes from none. */
  readonly documentId: string | null;
}

/**
 * Opens an address from a document: a website (`https:`, `http:`), an email address (`mailto:`)
 * or a phone number (`tel:`). Any other address in a PDF never gets here. What it returns is
 * ignored; when it throws or its promise rejects, the kernel's `report` gets the error.
 */
export type OpenUri = (uri: string, context: AppContext) => unknown;

/**
 * What a file the viewer saves is. Only `'document'` is the document itself:
 *
 * - `'document'`: the document, with every change.
 * - `'snapshot'`: a picture of a part of a page.
 * - `'attachment'`: a file the document carries.
 * - `'pages'`: some of the document's pages, as a PDF.
 * - `'signed-revision'`: the document as it was when it was signed.
 * - `'stamp-library'`: a stamp library, as a PDF.
 * - `'signature'`: a saved signature, as a PDF.
 *
 * A plugin of your own may name its own, and a later version may add one.
 */
export type SaveFileKind =
  | 'document'
  | 'snapshot'
  | 'attachment'
  | 'pages'
  | 'signed-revision'
  | 'stamp-library'
  | 'signature'
  | (string & {});

/** What a file is, and the document it comes from. */
export interface SaveFileContext extends AppContext {
  /**
   * What the file is. An attachment and a snapshot come from a document too: store a file as the
   * document only when this is `'document'`.
   */
  readonly kind: SaveFileKind;
}

/**
 * Saves a file the viewer made: the document, or something out of it. The file has its name and
 * type. A promise is waited for. Reject with an `AbortError` when the user cancelled (what
 * `showSaveFilePicker()` does by itself); any other error is a save that failed.
 */
export type SaveFile = (file: File, context: SaveFileContext) => unknown;

/**
 * What a file the user picks is for:
 *
 * - `'document'`: a document to open.
 * - `'pages'`: a PDF whose pages go into the document.
 * - `'attachment'`: a file the document will carry.
 * - `'stamp'`: a picture to place on a page.
 * - `'stamp-library'`: a stamp library to add.
 * - `'signature'`: a picture of a signature or initials to save.
 *
 * A plugin of your own may name its own, and a later version may add one.
 */
export type PickFileKind =
  | 'document'
  | 'pages'
  | 'attachment'
  | 'stamp'
  | 'stamp-library'
  | 'signature'
  | (string & {});

/** The tool that asks for a file, and where the user clicked with it. */
export interface PickFileTool {
  /** The tool's id, such as `'stamp'`. */
  readonly id: string;
  /** The page that was clicked: the file is placed there. */
  readonly page: PageRef;
  /** Where on the page, in its own space: points from the top left, y down. */
  readonly point: PagePoint;
}

/** What a file is for, and which files make sense. */
export interface PickFileRequest extends AppContext {
  /**
   * The id of the document the file goes into, or null when it goes into none: a document to open,
   * a stamp library, a signature.
   */
  readonly documentId: string | null;
  /** What the file is for. */
  readonly kind: PickFileKind;
  /**
   * Which files make sense, as an `<input accept>` says it (`'.pdf,application/pdf'`), or null for
   * any. A hint for your dialog: the viewer looks at the file itself.
   */
  readonly accept: string | null;
  /** The tool that asks, or null when no tool does. */
  readonly tool: PickFileTool | null;
}

/**
 * Asks the user for a file the viewer needs, and answers it, or null when the user picks none. It
 * is called while the user's click is handled. Rejecting with an `AbortError` counts as picking
 * none too (what `showOpenFilePicker()` does by itself); any other error is a failure.
 */
export type PickFile = (request: PickFileRequest) => File | null | Promise<File | null>;

/** What a message is called, and the document it comes from. */
export interface AlertContext extends AppContext {
  /** The title the document gives its message, or null when it gives none. */
  readonly title: string | null;
}

/**
 * Shows a message of the document's: what a script in it says, or why its form refuses a value.
 * The document doesn't wait for it, so what it returns is ignored, and a second message can come
 * while the first one still shows. When it throws or its promise rejects, the kernel's `report`
 * gets the error.
 */
export type Alert = (message: string, context: AlertContext) => unknown;

/** How saving a file ended. `'saved'` from a browser's download: the browser has the file. */
export interface SaveFileResult {
  readonly status: 'saved' | 'cancelled';
}

/** The host's way out of the viewer. A browser passes `browserPlatform()` from `@embedpdf/web`. */
export interface HostPlatform {
  /**
   * The absolute address to open for `uri` as a document writes it (`www.acme.com` is
   * `https://www.acme.com`), or null for one that must not open, such as a `javascript:` or a
   * `file:` address. An app's own `openUri` gets this address too.
   */
  addressOf(uri: string): string | null;
  /** Open an address that {@link addressOf} gave. */
  openUri(address: string): void;
  /** Give the user the file, under its name: a browser downloads it. */
  saveFile(file: File): void | Promise<void>;
  /**
   * Ask the user for a file, and answer it, or null when they pick none: a browser opens its file
   * dialog. A host without it asks for none.
   */
  pickFile?(request: PickFileRequest): Promise<File | null>;
  /** Show the user a message of the document's. A host without it shows none. */
  alert?(message: string): void;
}

/** What the viewer does outside itself, for plugins, commands and an app's components. */
export interface PlatformCapability {
  /** The absolute address that opens for `uri`, or null for one that must not open. */
  addressOf(uri: string): string | null;
  /**
   * Open `uri` with the app's `openUri` when it gave one, and the host's way otherwise. Call it
   * while the user's click is handled: a browser opens a tab only then. Answers false, and opens
   * nothing, for an address that must not open.
   */
  openUri(uri: string): boolean;
  /**
   * Save `file` with the app's `saveFile` when it gave one, and the host's way otherwise.
   * `kind` tells the app what the file is. Resolves `'cancelled'` when the user closed the
   * app's dialog; rejects when saving failed, and `unsupported` when nobody saves files. The
   * document itself is saved by `documents.save()`, which also runs its save actions.
   */
  saveFile(file: File, options: { readonly kind: SaveFileKind }): Promise<SaveFileResult>;
  /**
   * Ask the user for a file with the app's `pickFile` when it gave one, and the host's way
   * otherwise. `kind` tells the app what the file is for. Call it while the user's click is
   * handled, before anything is awaited: a browser opens its dialog only then. Resolves null when
   * the user picked none; rejects when picking failed, and `unsupported` when nobody picks files.
   */
  pickFile(options: {
    readonly kind: PickFileKind;
    /** Which files make sense, as an `<input accept>` says it. Left out or null: any. */
    readonly accept?: string | null;
    /** The tool that asks, and where the user clicked with it. Left out or null: none does. */
    readonly tool?: PickFileTool | null;
  }): Promise<File | null>;
  /**
   * Show a message of the document's with the app's `alert` when it gave one, and the host's way
   * otherwise. Nothing waits for it.
   */
  alert(message: string, options: { readonly title: string | null }): void;
  /** Whether the app gave the viewer a function of its own in place of the host's way. */
  isReplaced(name: 'openUri' | 'saveFile' | 'pickFile' | 'alert'): boolean;
}

/**
 * The platform, in every kernel. Resolved for a document (`kernel.capability(PlatformToken,
 * documentId)`, a document plugin's `ctx.get`, a `<DocumentScope>`), it names that document to
 * the app's functions, except for a file that belongs to none, such as a stamp library.
 */
export const PlatformToken: CapabilityToken<PlatformCapability> = { name: 'platform' };

/** The app's functions the platform chooses from. */
interface PlatformFunctions {
  readonly openUri: OpenUri | null;
  readonly saveFile: SaveFile | null;
  readonly pickFile: PickFile | null;
  readonly alert: Alert | null;
}

/** Who saves a file: the app's function, else the host. Rejects `unsupported` with neither. */
export function saverOf(host: HostPlatform | undefined, saveFile: SaveFile | null): SaveFile {
  if (saveFile) return saveFile;
  if (host) return (file) => host.saveFile(file);
  throw new PluginError(
    'unsupported',
    'platform',
    'nobody saves files: pass createKernel({ platform }), such as browserPlatform() from @embedpdf/web, or a saveFile',
  );
}

/**
 * Give `file` to who saves it and wait until that's done. The saver is called before this
 * returns, so a dialog it opens still has the user's click.
 */
export async function handOver(
  save: SaveFile,
  file: File,
  context: SaveFileContext,
): Promise<SaveFileResult> {
  try {
    await save(file, context);
    return { status: 'saved' };
  } catch (error) {
    const failure = toPluginError('platform', error);
    if (failure.code === 'operation-cancelled') return { status: 'cancelled' };
    throw failure;
  }
}

/** Who asks the user for a file: the app's function, else the host. Throws `unsupported` with neither. */
function pickerOf(host: HostPlatform | undefined, pickFile: PickFile | null): PickFile {
  if (pickFile) return pickFile;
  if (host?.pickFile) return (request) => host.pickFile!(request);
  throw new PluginError(
    'unsupported',
    'platform',
    'nobody picks files: pass createKernel({ platform }), such as browserPlatform() from @embedpdf/web, or a pickFile',
  );
}

/** What belongs to the viewer and not to a document, whichever document it is asked from. */
const OF_NO_DOCUMENT: ReadonlySet<string> = new Set(['stamp-library', 'signature']);

/**
 * The platform as one document sees it, or the viewer (`documentId: null`). `functions` reads the
 * app's functions at each call. Without a `host` no address may open.
 */
export function createPlatform({
  host,
  functions,
  report,
  documentId,
}: {
  host: HostPlatform | undefined;
  functions: () => PlatformFunctions;
  report: (error: unknown) => void;
  documentId: string | null;
}): PlatformCapability {
  const addressOf = (uri: string): string | null => host?.addressOf(uri) ?? null;
  /** The document a file comes from or goes into. */
  const documentOf = (kind: string): string | null =>
    OF_NO_DOCUMENT.has(kind) ? null : documentId;
  /** Call what nobody waits for, and report it when it fails, now or later. */
  const callAndReport = (name: 'openUri' | 'alert', call: () => unknown): void => {
    const failed = (cause: unknown) =>
      report(new PluginError('operation-failed', 'platform', `${name} failed`, { cause }));
    try {
      void Promise.resolve(call()).catch(failed);
    } catch (error) {
      failed(error);
    }
  };
  return {
    addressOf,
    openUri(uri) {
      const address = addressOf(uri);
      if (address === null) return false;
      const { openUri } = functions();
      callAndReport('openUri', () =>
        openUri ? openUri(address, { documentId }) : host?.openUri(address),
      );
      return true;
    },
    saveFile: async (file, { kind }) =>
      handOver(saverOf(host, functions().saveFile), file, { documentId: documentOf(kind), kind }),
    async pickFile({ kind, accept = null, tool = null }) {
      const pick = pickerOf(host, functions().pickFile);
      try {
        // A document to open doesn't go into the one that shows, from which the user opens it.
        const goesInto = kind === 'document' ? null : documentOf(kind);
        return (await pick({ documentId: goesInto, kind, accept, tool })) ?? null;
      } catch (error) {
        const failure = toPluginError('platform', error);
        if (failure.code === 'operation-cancelled') return null;
        throw failure;
      }
    },
    alert(message, { title }) {
      const { alert } = functions();
      callAndReport('alert', () =>
        alert ? alert(message, { documentId, title }) : host?.alert?.(message),
      );
    },
    isReplaced: (name) => functions()[name] !== null,
  };
}
