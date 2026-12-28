/**
 * The browser's way out of the viewer, for the kernel:
 * `createKernel({ platform: browserPlatform() })`. It says which addresses in a document may open
 * (`sanitizeExternalUri`), and opens one in a new tab; an app's own `openUri` gets the same
 * addresses. It saves a file as a download, and shows a document's message with `alert()`.
 * Structurally `HostPlatform` from `@embedpdf/core`, declared here so this package stays
 * dependency-free.
 */
import { openExternalUri, sanitizeExternalUri } from './external-uri';
import { saveFile } from './file-picker';

/** Structural twin of `HostPlatform` (`@embedpdf/core`). */
export interface WebPlatform {
  addressOf(uri: string): string | null;
  openUri(address: string): void;
  saveFile(file: File): void;
  alert(message: string): void;
}

/**
 * The browser's platform: an address opens in a new tab, a file downloads, and a document's
 * message shows in the browser's `alert()`.
 */
export function browserPlatform(): WebPlatform {
  return {
    addressOf: (uri) => sanitizeExternalUri(uri),
    openUri: (address) => void openExternalUri(address),
    saveFile: (file) => saveFile(file),
    alert: (message) => globalThis.alert(message),
  };
}
