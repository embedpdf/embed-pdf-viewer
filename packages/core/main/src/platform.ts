/**
 * What the viewer does outside itself: opening a website, an email address or a phone number.
 * Two sides give a way to do it. The host's (`createKernel({ platform })`, `browserPlatform()`
 * from `@embedpdf/web`) also says which addresses may open at all. The app's own is a setting of
 * the viewer (`ViewerSettings.openUri`), and wins over the host's.
 *
 * Plugins, commands and an app's own components ask {@link PlatformToken}, which every kernel
 * has, and never choose between the two themselves.
 */
import { PluginError } from './errors';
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
  /** Whether the app gave the viewer a function of its own in place of the host's way. */
  isReplaced(name: 'openUri'): boolean;
}

/**
 * The platform, in every kernel. Resolved for a document (`kernel.capability(PlatformToken,
 * documentId)`, a document plugin's `ctx.get`, a `<DocumentScope>`), it names that document to
 * the app's functions.
 */
export const PlatformToken: CapabilityToken<PlatformCapability> = { name: 'platform' };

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
  functions: () => { readonly openUri: OpenUri | null };
  report: (error: unknown) => void;
  documentId: string | null;
}): PlatformCapability {
  const addressOf = (uri: string): string | null => host?.addressOf(uri) ?? null;
  const failed = (cause: unknown) =>
    report(new PluginError('operation-failed', 'platform', 'openUri failed', { cause }));
  return {
    addressOf,
    openUri(uri) {
      const address = addressOf(uri);
      if (address === null) return false;
      const { openUri } = functions();
      try {
        if (openUri) void Promise.resolve(openUri(address, { documentId })).catch(failed);
        else host?.openUri(address);
      } catch (error) {
        failed(error);
      }
      return true;
    },
    isReplaced: (name) => functions()[name] !== null,
  };
}
