import type { DocumentHandle, Engine } from '@embedpdf/engine';

/** A picture of a page as a blob URL; `revoke` frees it when it goes. */
export interface Thumbnail {
  readonly url: string;
  readonly revoke: () => void;
}

/** A file held open while its pages are shown: how many there are, and a picture of each. */
export interface PageSource {
  readonly pageCount: number;
  thumbnail(index: number): Promise<Thumbnail | null>;
  close(): Promise<void>;
}

/** The pages of a page grid: wide enough to stay sharp at twice the size they're shown. */
const GRID_THUMBNAIL_WIDTH = 180;

/** Pictures of the pages of `doc`, an open document. `close` closes it when `owned`. */
export async function pageSourceOf(doc: DocumentHandle, owned: boolean): Promise<PageSource> {
  const { pages, pageCount } = await doc.pages.list();
  return {
    pageCount,
    thumbnail: (index) => {
      const page = pages[index];
      if (!page) return Promise.resolve(null);
      return doc
        .page(page.ref)
        .render.image({
          viewport: { kind: 'width', width: GRID_THUMBNAIL_WIDTH },
          // Turned the way PDF apps show the page: an image is the page as stored.
          rotation: page.rotation,
          format: 'webp',
        })
        .then((image) => image.objectUrl())
        .catch(() => null);
    },
    close: () => (owned ? doc.close().catch(() => {}) : Promise.resolve()),
  };
}

/**
 * Open a file for a page grid; close it when the grid closes. The engine takes over the buffer
 * it's given, so it gets a copy and the caller keeps the bytes.
 */
export async function openPageSource(
  engine: Engine,
  bytes: Uint8Array,
  password?: string,
): Promise<PageSource> {
  const doc = await engine.open(
    { kind: 'bytes', bytes: bytes.slice() },
    password ? { password } : undefined,
  );
  return pageSourceOf(doc, true);
}
