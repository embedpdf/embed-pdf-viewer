/**
 * The browser's way out of the viewer, for the kernel:
 * `createKernel({ platform: browserPlatform() })`. It says which addresses in a document may open
 * (`sanitizeExternalUri`), and opens one in a new tab; an app's own `openUri` gets the same
 * addresses. Structurally `HostPlatform` from `@embedpdf/core`, declared here so this package
 * stays dependency-free.
 */
import { openExternalUri, sanitizeExternalUri } from './external-uri';

/** Structural twin of `HostPlatform` (`@embedpdf/core`). */
export interface WebPlatform {
  addressOf(uri: string): string | null;
  openUri(address: string): void;
}

/** The browser's platform: websites, email addresses and phone numbers, each in a new tab. */
export function browserPlatform(): WebPlatform {
  return {
    addressOf: (uri) => sanitizeExternalUri(uri),
    openUri: (address) => void openExternalUri(address),
  };
}
