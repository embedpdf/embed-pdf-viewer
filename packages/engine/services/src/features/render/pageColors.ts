import type { PageRaster, PageRenderMatrix } from '@embedpdf/engine-core/runtime';
import type { PdfRuntimeModule, Ptr } from '@embedpdf/engine-runtime';

import { withScratchN } from '../../runtime/memory/scratch';
import { F32_BYTES, I32_BYTES, MATRIXF_BYTES } from '../../runtime/memory/structs';

/**
 * Page colours: a page drawn in two colours of the reader's choosing, for a
 * dark or a tinted theme. Every pixel's lightness is mapped onto the line
 * from `foreground` (what black becomes) to `background` (what white
 * becomes), so text, lines and fills keep their contrast with each other.
 * The page's pictures (its image objects) are left exactly as they are: a
 * photograph in two colours is no longer the photograph.
 *
 * It is done on the picture's pixels, after PDFium has drawn them, in the
 * thread that drew them: nothing in the PDF is changed, and a print picture
 * is never recoloured.
 */
export interface PageColors {
  /** What white becomes: red, green and blue, each 0 to 255. */
  readonly background: readonly [number, number, number];
  /** What black becomes: red, green and blue, each 0 to 255. */
  readonly foreground: readonly [number, number, number];
}

/** A picture's four corners in the page's display space: points from the page box's top-left corner, y down. */
export type PictureQuad = readonly [number, number, number, number, number, number, number, number];

const FPDF_PAGEOBJ_IMAGE = 3;
const FPDF_PAGEOBJ_FORM = 5;
/** Forms inside forms are followed this deep; a picture deeper than that is recoloured with the rest. */
const MAX_FORM_DEPTH = 6;
/** Objects looked at on one page; a page with more keeps the pictures found until then. */
const MAX_OBJECTS = 250_000;
/**
 * `FPDF_PageToDevice` answers in whole device units. The page is mapped onto
 * a box this many times its size, so a corner is known to a 32nd of a point.
 */
const DEVICE_UNITS_PER_POINT = 32;

type Matrix = readonly [number, number, number, number, number, number];
const IDENTITY: Matrix = [1, 0, 0, 1, 0, 0];

/** `outer` after `inner`: a point goes through `inner` first. */
const concat = (inner: Matrix, outer: Matrix): Matrix => [
  inner[0] * outer[0] + inner[1] * outer[2],
  inner[0] * outer[1] + inner[1] * outer[3],
  inner[2] * outer[0] + inner[3] * outer[2],
  inner[2] * outer[1] + inner[3] * outer[3],
  inner[4] * outer[0] + inner[5] * outer[2] + outer[4],
  inner[4] * outer[1] + inner[5] * outer[3] + outer[5],
];

interface PagePictures {
  readonly pagePtr: Ptr;
  readonly objectCount: number;
  readonly quads: readonly PictureQuad[];
}

/**
 * Per owner (a document session), per page: its pictures as last read. A
 * page is drawn many times (tiles, zoom levels), and its pictures are the
 * same until the page is parsed again, which gives it a new pointer.
 */
const cache = new WeakMap<object, Map<number, PagePictures>>();

/**
 * Where the pictures of a parsed page are, in its display space. `owner` and
 * `pageObjectNumber` key what is remembered between pictures of the same page.
 */
export function picturesOf(
  runtime: PdfRuntimeModule,
  owner: object,
  pageObjectNumber: number,
  pagePtr: Ptr,
): readonly PictureQuad[] {
  const { fn } = runtime;
  const objectCount = fn.FPDFPage_CountObjects(pagePtr);
  let pages = cache.get(owner);
  if (!pages) cache.set(owner, (pages = new Map()));
  const known = pages.get(pageObjectNumber);
  if (known && known.pagePtr === pagePtr && known.objectCount === objectCount) return known.quads;
  const quads = readPictures(runtime, pagePtr, objectCount);
  pages.set(pageObjectNumber, { pagePtr, objectCount, quads });
  return quads;
}

function readPictures(
  runtime: PdfRuntimeModule,
  pagePtr: Ptr,
  objectCount: number,
): readonly PictureQuad[] {
  const { fn, mem } = runtime;
  const quads: PictureQuad[] = [];
  if (objectCount <= 0) return quads;
  const width = Math.max(1, Math.round(fn.FPDF_GetPageWidthF(pagePtr) * DEVICE_UNITS_PER_POINT));
  const height = Math.max(1, Math.round(fn.FPDF_GetPageHeightF(pagePtr) * DEVICE_UNITS_PER_POINT));
  let seen = 0;

  withScratchN(
    mem,
    [F32_BYTES, F32_BYTES, F32_BYTES, F32_BYTES, MATRIXF_BYTES, I32_BYTES, I32_BYTES],
    ([leftPtr, bottomPtr, rightPtr, topPtr, matrixPtr, xPtr, yPtr]) => {
      /** A point of the page's own space, in its display space. */
      const toDisplay = (x: number, y: number): [number, number] | null => {
        if (!fn.FPDF_PageToDevice(pagePtr, 0, 0, width, height, 0, x, y, xPtr, yPtr)) return null;
        return [
          Number(mem.peek(xPtr, 'i32')) / DEVICE_UNITS_PER_POINT,
          Number(mem.peek(yPtr, 'i32')) / DEVICE_UNITS_PER_POINT,
        ];
      };
      const matrixOf = (objectPtr: Ptr): Matrix | null => {
        if (!fn.FPDFPageObj_GetMatrix(objectPtr, matrixPtr)) return null;
        return [0, 1, 2, 3, 4, 5].map((i) =>
          Number(mem.peek(matrixPtr, 'f32', i * F32_BYTES)),
        ) as unknown as Matrix;
      };
      /** An object's box, which is in the space of what holds it, as a quad of the page's display space. */
      const quadOf = (objectPtr: Ptr, toPage: Matrix): PictureQuad | null => {
        if (!fn.FPDFPageObj_GetBounds(objectPtr, leftPtr, bottomPtr, rightPtr, topPtr)) return null;
        const left = Number(mem.peek(leftPtr, 'f32'));
        const bottom = Number(mem.peek(bottomPtr, 'f32'));
        const right = Number(mem.peek(rightPtr, 'f32'));
        const top = Number(mem.peek(topPtr, 'f32'));
        const quad: number[] = [];
        for (const [x, y] of [
          [left, bottom],
          [right, bottom],
          [right, top],
          [left, top],
        ] as const) {
          const point = toDisplay(
            x * toPage[0] + y * toPage[2] + toPage[4],
            x * toPage[1] + y * toPage[3] + toPage[5],
          );
          if (!point) return null;
          quad.push(point[0], point[1]);
        }
        return quad as unknown as PictureQuad;
      };
      const visit = (objectPtr: Ptr, toPage: Matrix, depth: number): void => {
        if (!objectPtr || seen++ >= MAX_OBJECTS) return;
        const type = fn.FPDFPageObj_GetType(objectPtr);
        if (type === FPDF_PAGEOBJ_IMAGE) {
          const quad = quadOf(objectPtr, toPage);
          if (quad) quads.push(quad);
          return;
        }
        if (type !== FPDF_PAGEOBJ_FORM || depth >= MAX_FORM_DEPTH) return;
        const own = matrixOf(objectPtr);
        if (!own) return;
        const inner = concat(own, toPage);
        const count = fn.FPDFFormObj_CountObjects(objectPtr);
        for (let i = 0; i < count && seen < MAX_OBJECTS; i++) {
          visit(fn.FPDFFormObj_GetObject(objectPtr, i), inner, depth + 1);
        }
      };
      for (let i = 0; i < objectCount && seen < MAX_OBJECTS; i++) {
        visit(fn.FPDFPage_GetObject(pagePtr, i), IDENTITY, 0);
      }
    },
  );
  return quads;
}

/**
 * Recolour a picture of a page in place, leaving the page's pictures as they
 * are. `matrix` is the one the picture was drawn with (display space to
 * pixels), `quads` the page's pictures in display space.
 */
export function recolorRaster(
  raster: PageRaster,
  colors: PageColors,
  matrix: PageRenderMatrix,
  quads: readonly PictureQuad[],
): void {
  const { width, height, stride } = raster;
  const data = new Uint8Array(raster.data);

  // The pictures' boxes on this raster: 1 where a pixel stays as drawn.
  let keep: Uint8Array | null = null;
  for (const quad of quads) {
    let left = Infinity;
    let top = Infinity;
    let right = -Infinity;
    let bottom = -Infinity;
    for (let i = 0; i < 8; i += 2) {
      const x = quad[i] * matrix[0] + quad[i + 1] * matrix[2] + matrix[4];
      const y = quad[i] * matrix[1] + quad[i + 1] * matrix[3] + matrix[5];
      left = Math.min(left, x);
      right = Math.max(right, x);
      top = Math.min(top, y);
      bottom = Math.max(bottom, y);
    }
    const x0 = Math.max(0, Math.floor(left));
    const y0 = Math.max(0, Math.floor(top));
    const x1 = Math.min(width, Math.ceil(right));
    const y1 = Math.min(height, Math.ceil(bottom));
    if (!(x1 > x0 && y1 > y0)) continue;
    keep ??= new Uint8Array(width * height);
    for (let y = y0; y < y1; y++) keep.fill(1, y * width + x0, y * width + x1);
  }

  // Lightness (0 to 255) to each channel of the line from foreground to background.
  const tables = [0, 1, 2].map((channel) => {
    const table = new Uint8Array(256);
    const from = clampByte(colors.foreground[channel]);
    const to = clampByte(colors.background[channel]);
    for (let light = 0; light < 256; light++) {
      table[light] = Math.round(from + ((to - from) * light) / 255);
    }
    return table;
  });
  const [red, green, blue] = tables;

  for (let y = 0; y < height; y++) {
    let at = y * stride;
    const row = y * width;
    for (let x = 0; x < width; x++, at += 4) {
      if (keep !== null && keep[row + x] === 1) continue;
      // Rec. 709 weights, as 8-bit fractions that add up to 256.
      const light = (data[at] * 54 + data[at + 1] * 183 + data[at + 2] * 19) >> 8;
      data[at] = red[light];
      data[at + 1] = green[light];
      data[at + 2] = blue[light];
    }
  }
}

const clampByte = (value: number): number =>
  Number.isFinite(value) ? Math.max(0, Math.min(255, Math.round(value))) : 0;

/** Whether `value` is usable page colours: two colours of three numbers each. */
export function isPageColors(value: unknown): value is PageColors {
  const isColor = (color: unknown): boolean =>
    Array.isArray(color) && color.length === 3 && color.every((part) => Number.isFinite(part));
  if (typeof value !== 'object' || value === null) return false;
  const colors = value as { background?: unknown; foreground?: unknown };
  return isColor(colors.background) && isColor(colors.foreground);
}
