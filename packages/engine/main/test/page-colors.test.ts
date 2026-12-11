/**
 * Page colours: an engine made with `pageColors` draws every page for the screen in two
 * colours of the reader's choosing, and leaves the page's pictures exactly as they are.
 *
 * Mock-free: the real wasm runtime, pixels read from the rasters. The page has a black and a
 * grey rectangle, a red picture, and the same picture inside a form; a second page is the
 * same, turned a quarter (`/Rotate 90`).
 */
import { describe, expect, test } from 'vitest';
import { createLocalEngine } from '../src/index';
import { pdf } from './helpers/miniPdf';

const stream = (dict: string, body: string) =>
  `<< ${dict} /Length ${body.length} >>\nstream\n${body}\nendstream`;

// Page space is 200 x 200 points. In PDF coordinates (y up):
//   black 20..60 x 150..180, grey 80..120 x 150..180,
//   the picture 20..60 x 60..100, the picture in the form 120..160 x 60..100.
const CONTENT = [
  '0 g 20 150 40 30 re f',
  '0.5 g 80 150 40 30 re f',
  'q 40 0 0 40 20 60 cm /Im Do Q',
  'q 1 0 0 1 100 0 cm /Fm Do Q',
].join('\n');
const RESOURCES = '/Resources << /XObject << /Im 5 0 R /Fm 6 0 R >> >>';
const DOCUMENT = pdf({
  1: '<< /Type /Catalog /Pages 2 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R 7 0 R] /Count 2 >>',
  3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] ${RESOURCES} /Contents 4 0 R >>`,
  4: stream('', CONTENT),
  5: stream(
    '/Type /XObject /Subtype /Image /Width 1 /Height 1 /ColorSpace /DeviceRGB /BitsPerComponent 8',
    '\xff\x00\x00',
  ),
  6: stream(
    '/Type /XObject /Subtype /Form /BBox [0 0 200 200] /Resources << /XObject << /Im 5 0 R >> >>',
    'q 40 0 0 40 20 60 cm /Im Do Q',
  ),
  7: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Rotate 90 ${RESOURCES} /Contents 4 0 R >>`,
});

const BACKGROUND = [16, 24, 40] as const;
const FOREGROUND = [220, 230, 240] as const;
const RED = [255, 0, 0] as const;
const SCALE = 2;

interface Raster {
  width: number;
  height: number;
  data: ArrayBuffer;
  transform: { pageToPixels(point: { x: number; y: number }): { x: number; y: number } };
}

const pixelAt = (raster: Raster, point: { x: number; y: number }): number[] => {
  const { x, y } = raster.transform.pageToPixels(point);
  const at = (Math.floor(y) * raster.width + Math.floor(x)) * 4;
  return [...new Uint8Array(raster.data, at, 3)];
};
const near = (pixel: readonly number[], color: readonly number[], by = 2): boolean =>
  pixel.every((part, i) => Math.abs(part - color[i]!) <= by);
const count = (raster: Raster, color: readonly number[], by = 0): number => {
  const data = new Uint8Array(raster.data);
  let found = 0;
  for (let at = 0; at < data.length; at += 4) {
    if (
      Math.abs(data[at]! - color[0]!) <= by &&
      Math.abs(data[at + 1]! - color[1]!) <= by &&
      Math.abs(data[at + 2]! - color[2]!) <= by
    ) {
      found++;
    }
  }
  return found;
};

async function withDocument<T>(
  pageColors: { background: readonly number[]; foreground: readonly number[] } | undefined,
  run: (pages: { render: { raw(options?: object): Promise<Raster> } }[]) => Promise<T>,
): Promise<T> {
  const engine = createLocalEngine({
    runtime: { prefer: 'wasm' },
    ...(pageColors
      ? {
          pageColors: pageColors as {
            background: readonly [number, number, number];
            foreground: readonly [number, number, number];
          },
        }
      : {}),
  });
  try {
    const doc = await engine.open({ kind: 'bytes', id: 'page-colors', bytes: DOCUMENT.slice() });
    const { pages } = await doc.pages.list();
    const result = await run(
      pages.map((page) => doc.page(page.ref) as unknown as { render: { raw(): Promise<Raster> } }),
    );
    await doc.close();
    return result;
  } finally {
    await engine.destroy();
  }
}

/** Display space is from the top-left corner, y down: PDF y 150..180 is display y 20..50. */
const SPOTS = {
  paper: { x: 180, y: 180 },
  black: { x: 40, y: 35 },
  grey: { x: 100, y: 35 },
  picture: { x: 40, y: 120 },
  pictureInForm: { x: 140, y: 120 },
};
const viewport = { kind: 'scale', scale: SCALE } as const;
/** Two pictures of 40 x 40 points. */
const PICTURE_PIXELS = 2 * 40 * 40 * SCALE * SCALE;

describe('page colours', () => {
  test('without them a page is drawn as it is', async () => {
    await withDocument(undefined, async ([page]) => {
      const raster = await page!.render.raw({ viewport });
      expect(pixelAt(raster, SPOTS.paper)).toEqual([255, 255, 255]);
      expect(pixelAt(raster, SPOTS.black)).toEqual([0, 0, 0]);
      expect(near(pixelAt(raster, SPOTS.picture), RED)).toBe(true);
    });
  });

  test('white becomes the background, black the foreground, grey what lies between', async () => {
    await withDocument({ background: BACKGROUND, foreground: FOREGROUND }, async ([page]) => {
      const raster = await page!.render.raw({ viewport });
      expect(pixelAt(raster, SPOTS.paper)).toEqual([...BACKGROUND]);
      expect(pixelAt(raster, SPOTS.black)).toEqual([...FOREGROUND]);
      const middle = FOREGROUND.map((from, i) => from + ((BACKGROUND[i]! - from) * 128) / 255);
      expect(near(pixelAt(raster, SPOTS.grey), middle, 3)).toBe(true);
      expect(count(raster, [255, 255, 255])).toBe(0);
    });
  });

  test("the page's pictures are left as they are, the one inside a form too", async () => {
    await withDocument({ background: BACKGROUND, foreground: FOREGROUND }, async ([page]) => {
      const raster = await page!.render.raw({ viewport });
      expect(near(pixelAt(raster, SPOTS.picture), RED)).toBe(true);
      expect(near(pixelAt(raster, SPOTS.pictureInForm), RED)).toBe(true);
      const red = count(raster, RED, 2);
      expect(red).toBeGreaterThan(PICTURE_PIXELS * 0.95);
      expect(red).toBeLessThan(PICTURE_PIXELS * 1.05);
    });
  });

  test('on a page turned in the file, and in a view turned by the reader, the same holds', async () => {
    await withDocument(
      { background: BACKGROUND, foreground: FOREGROUND },
      async ([page, turned]) => {
        for (const raster of [
          await turned!.render.raw({ viewport }),
          await page!.render.raw({ viewport, rotation: 90 }),
          await turned!.render.raw({ viewport, rotation: 270 }),
        ]) {
          const red = count(raster, RED, 2);
          expect(red).toBeGreaterThan(PICTURE_PIXELS * 0.95);
          expect(red).toBeLessThan(PICTURE_PIXELS * 1.05);
          expect(count(raster, [255, 255, 255])).toBe(0);
          expect(count(raster, BACKGROUND)).toBeGreaterThan(raster.width * raster.height * 0.7);
          expect(count(raster, FOREGROUND)).toBeGreaterThan(40 * 30 * SCALE * SCALE * 0.9);
        }
      },
    );
  });

  test('a tile of the page keeps the part of a picture it shows', async () => {
    await withDocument({ background: BACKGROUND, foreground: FOREGROUND }, async ([page]) => {
      // Display x 30..90, y 90..150: the right three quarters of the first picture (30..60 x 100..140).
      const raster = await page!.render.raw({
        viewport: { kind: 'scale', scale: 3 },
        target: { kind: 'rect', rect: { x: 30, y: 90, width: 60, height: 60 } },
      });
      const expected = 30 * 40 * 3 * 3;
      const red = count(raster, RED, 2);
      expect(red).toBeGreaterThan(expected * 0.95);
      expect(red).toBeLessThan(expected * 1.05);
      expect(count(raster, [255, 255, 255])).toBe(0);
    });
  });

  test('a print picture is the page as printed', async () => {
    await withDocument({ background: BACKGROUND, foreground: FOREGROUND }, async ([page]) => {
      const raster = await page!.render.raw({
        usage: 'print',
        viewport: { kind: 'dpi', dpi: 150 },
      });
      expect(count(raster, [255, 255, 255])).toBeGreaterThan(raster.width * raster.height * 0.7);
      expect(count(raster, BACKGROUND)).toBe(0);
    });
  });
});
