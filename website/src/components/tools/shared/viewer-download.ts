import type { Viewer } from '@embedpdf/viewer-react';

/**
 * The viewer's document as a file, written whole (`'rewrite'`), so pages and content removed in
 * the viewer are really gone. A signed file refuses a rewrite (it would void the signature), so
 * it's saved incrementally instead, the way {@link downloadWhole} saves an engine document.
 */
export function downloadViewerWhole(viewer: Viewer): Promise<Uint8Array> {
  return viewer.documents
    .download(undefined, { mode: 'rewrite' })
    .catch(() => viewer.documents.download(undefined, { mode: 'incremental' }));
}
