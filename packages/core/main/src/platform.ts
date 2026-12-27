/**
 * What the viewer does outside itself: opening a website, an email address or a phone number,
 * saving a file, and showing a message of the document's. Two sides give a way to do each. The
 * host's (`createKernel({ platform })`, `browserPlatform()` from `@embedpdf/web`) also says which
 * addresses may open at all. The app's own is a setting of the viewer (`ViewerSettings.openUri`,
 * `saveFile`, `alert`), and wins over the host's.
 *
 * Plugins, commands and an app's own components ask {@link PlatformToken}, which every kernel
 * has, and never choose between the two themselves.
 */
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
   * Show a message of the document's with the app's `alert` when it gave one, and the host's way
   * otherwise. Nothing waits for it.
   */
  alert(message: string, options: { readonly title: string | null }): void;
  /** Whether the app gave the viewer a function of its own in place of the host's way. */
  isReplaced(name: 'openUri' | 'saveFile' | 'alert'): boolean;
}

/**
 * The platform, in every kernel. Resolved for a document (`kernel.capability(PlatformToken,
 * documentId)`, a document plugin's `ctx.get`, a `<DocumentScope>`), it names that document to
 * the app's functions.
 */
export const PlatformToken: CapabilityToken<PlatformCapability> = { name: 'platform' };

/** The app's functions the platform chooses from. */
interface PlatformFunctions {
  readonly openUri: OpenUri | null;
  readonly saveFile: SaveFile | null;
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
      handOver(saverOf(host, functions().saveFile), file, { documentId, kind }),
    alert(message, { title }) {
      const { alert } = functions();
      callAndReport('alert', () =>
        alert ? alert(message, { documentId, title }) : host?.alert?.(message),
      );
    },
    isReplaced: (name) => functions()[name] !== null,
  };
}
