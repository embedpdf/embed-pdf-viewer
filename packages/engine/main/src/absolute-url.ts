/**
 * Resolve against the page now, as the browser resolves a URL the page gives it: against its
 * base, which in an `about:srcdoc` frame is the parent's. A relative URL like
 * `/assets/embedpdf.wasm` cannot be resolved inside a `blob:` worker (blob URLs are not
 * hierarchical), so the absolute form must cross the postMessage boundary. Throws where the page
 * has no address to resolve against (a `data:` page).
 */
export function toAbsoluteUrl(url: string): string {
  if (typeof document !== 'undefined') return new URL(url, document.baseURI).href;
  if (typeof location !== 'undefined') return new URL(url, location.href).href;
  return url;
}
