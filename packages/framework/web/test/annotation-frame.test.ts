import { describe, expect, it } from 'vitest';

import {
  frameInPixels,
  lookFrameOf,
  pictureInFrame,
  rasterInFrame,
  type PictureFrameItem,
} from '../src/annotation-frame';
import type { AppearanceUrl } from '../src/object-urls';

/** A page layer at 2 pixels per point and 150% zoom, its top-left 10 pixels in, turned a quarter. */
const page = {
  toPixels: (point: { x: number; y: number }) => ({ x: 10 + point.x * 2, y: 10 + point.y * 2 }),
  rotation: 90,
  zoom: 1.5,
};

describe('an annotation frame in pixels', () => {
  it('places and sizes the frame, and turns it with its own turn only', () => {
    const frame = { box: { x: 100, y: 50, width: 40, height: 20 }, rotation: 30, scale: 1 };
    expect(frameInPixels(frame, page)).toMatchObject({
      left: 210,
      top: 110,
      width: 80,
      height: 40,
      transform: 'rotate(30deg)',
      rotationOnScreen: 120, // its turn and the page's
    });
  });

  it('a look is drawn at the annotation’s 100% size and scaled with the zoom', () => {
    const frame = { box: { x: 100, y: 50, width: 40, height: 20 }, rotation: 0, scale: 1 };
    expect(frameInPixels(frame, page)).toMatchObject({
      scale: 1.5,
      design: { width: 80 / 1.5, height: 40 / 1.5 },
    });
  });

  it('a body that keeps its size on screen is drawn at its own size from 100% up', () => {
    // Zoomed in to 150%, the page draws the note at two thirds: on screen it stays its size.
    const note = { box: { x: 0, y: 0, width: 16, height: 16 }, rotation: 270, scale: 1 / 1.5 };
    const pixels = frameInPixels(note, page);
    expect(pixels.scale).toBeCloseTo(1);
    expect(pixels.design.width).toBeCloseTo(32);
    expect(pixels.rotationOnScreen).toBe(0); // its turn undoes the page's: upright
  });

  it('turns nothing for no turn', () => {
    const upright = { box: { x: 0, y: 0, width: 24, height: 24 }, rotation: 0, scale: 1 };
    expect(frameInPixels(upright, page).transform).toBeUndefined();
  });

  it('places a raster in its frame as percentages, so it fits the frame at any size', () => {
    const frame = { box: { x: 100, y: 50, width: 40, height: 20 }, rotation: 30 };
    const raster = { box: { x: -2, y: -1, width: 44, height: 22 }, rotation: 0 };
    const placed = rasterInFrame(raster, frame);
    const percent = (value: string) => parseFloat(value);
    expect(percent(placed.left)).toBeCloseTo(-5);
    expect(percent(placed.top)).toBeCloseTo(-5);
    expect(percent(placed.width)).toBeCloseTo(110);
    expect(percent(placed.height)).toBeCloseTo(110);
    expect(placed.transform).toBeUndefined();
  });
});

describe('lookFrameOf', () => {
  const pixels = {
    left: 0,
    top: 0,
    width: 40,
    height: 20,
    transform: undefined,
    rotationOnScreen: 90,
    scale: 2,
    design: { width: 20, height: 10 },
  };

  it('draws a scaled look at the annotation’s 100% size, an unscaled one at its size on screen', () => {
    expect(lookFrameOf(pixels, true)).toEqual({ width: 20, height: 10, rotation: 90, scale: 2 });
    expect(lookFrameOf(pixels, false)).toEqual({ width: 40, height: 20, rotation: 90, scale: 2 });
  });
});

describe('pictureInFrame', () => {
  const percent = (value: string) => parseFloat(value);
  const makeItem = (
    width: number,
    height: number,
    overrides: Partial<PictureFrameItem> = {},
  ): PictureFrameItem => ({
    frame: { box: { x: 10, y: 20, width, height }, rotation: 0, scale: 1 },
    raster: { box: { x: 0, y: 0, width, height }, rotation: 0 },
    pictureVersion: 2,
    annotation: { subtype: 'stamp', fit: 'contain' },
    ...overrides,
  });
  const makePicture = (
    version: number,
    width: number,
    height: number,
    drawingSize?: { width: number; height: number },
  ): AppearanceUrl => ({
    url: 'blob:picture',
    box: { x: 10, y: 20, width, height },
    version,
    ...(drawingSize ? { drawingSize } : {}),
  });

  it('returns null when item.raster is null', () => {
    expect(pictureInFrame(makeItem(100, 50, { raster: null }), makePicture(2, 100, 50))).toBeNull();
  });

  it('passes through rasterInFrame untouched at rest even when drawingSize differs from picture.box', () => {
    const item = makeItem(400, 100, {
      raster: { box: { x: 5, y: 3, width: 400, height: 100 }, rotation: 0 },
    });
    const picture = makePicture(2, 400, 100, { width: 200, height: 100 });
    expect(pictureInFrame(item, picture)).toEqual(rasterInFrame(item.raster!, item.frame));
  });

  it('centers a stale contain stamp at its drawing proportions during the first resize release window', () => {
    const item = makeItem(400, 100);
    const picture = makePicture(1, 200, 100, { width: 200, height: 100 });
    const placed = pictureInFrame(item, picture)!;
    expect(percent(placed.left)).toBeCloseTo(25);
    expect(percent(placed.top)).toBeCloseTo(0);
    expect(percent(placed.width)).toBeCloseTo(50);
    expect(percent(placed.height)).toBeCloseTo(100);
  });

  it('scales a letterboxed contain stamp by drawingSize when dragged narrower back toward artwork ratio', () => {
    // Previously widened to 400×100 (200×100 visible artwork centered inside 400×100 canvas);
    // dragging back to 200×100 must keep ratio=1 so the inner 200×100 fills 0%..100%.
    const item = makeItem(200, 100);
    const picture = makePicture(2, 400, 100, { width: 200, height: 100 });
    const placed = pictureInFrame(item, picture)!;
    expect(percent(placed.left)).toBeCloseTo(-50);
    expect(percent(placed.top)).toBeCloseTo(0);
    expect(percent(placed.width)).toBeCloseTo(200);
    expect(percent(placed.height)).toBeCloseTo(100);
  });

  it('scales a letterboxed contain stamp by drawingSize when dragged taller', () => {
    // 400×100 canvas with 200×100 artwork dragged to 400×200 -> ratio=2, canvas=800×200.
    const item = makeItem(400, 200);
    const picture = makePicture(2, 400, 100, { width: 200, height: 100 });
    const placed = pictureInFrame(item, picture)!;
    expect(percent(placed.left)).toBeCloseTo(-50);
    expect(percent(placed.top)).toBeCloseTo(0);
    expect(percent(placed.width)).toBeCloseTo(200);
    expect(percent(placed.height)).toBeCloseTo(100);
  });

  it('scales a letterboxed contain stamp by drawingSize when dragged narrower than artwork aspect', () => {
    // 400×100 canvas with 200×100 artwork dragged to 100×100 -> ratio=0.5, canvas=200×50.
    const item = makeItem(100, 100);
    const picture = makePicture(2, 400, 100, { width: 200, height: 100 });
    const placed = pictureInFrame(item, picture)!;
    expect(percent(placed.left)).toBeCloseTo(-50);
    expect(percent(placed.top)).toBeCloseTo(25);
    expect(percent(placed.width)).toBeCloseTo(200);
    expect(percent(placed.height)).toBeCloseTo(50);
  });

  it('preserves raster.rotation during resize', () => {
    const item = makeItem(400, 100, {
      frame: { box: { x: 10, y: 20, width: 400, height: 100 }, rotation: 30, scale: 1 },
      raster: { box: { x: 0, y: 0, width: 400, height: 100 }, rotation: 15 },
    });
    const picture = makePicture(1, 200, 100, { width: 200, height: 100 });
    expect(pictureInFrame(item, picture)!.transform).toBe('rotate(15deg)');
  });

  it('falls back to picture.box when stale without drawingSize, and rasterInFrame when not stale', () => {
    const staleItem = makeItem(60, 40);
    const stalePic = makePicture(1, 100, 50);
    const placed = pictureInFrame(staleItem, stalePic)!;
    // 100×50 fit contain in 60×40 -> 60×30 centered (top: 12.5%, height: 75%)
    expect(percent(placed.left)).toBeCloseTo(0);
    expect(percent(placed.top)).toBeCloseTo(12.5);
    expect(percent(placed.width)).toBeCloseTo(100);
    expect(percent(placed.height)).toBeCloseTo(75);

    const liveItem = makeItem(60, 40, {
      raster: { box: { x: 0, y: 5, width: 60, height: 30 }, rotation: 0 },
    });
    expect(pictureInFrame(liveItem, makePicture(2, 100, 50))).toEqual(
      rasterInFrame(liveItem.raster!, liveItem.frame),
    );
  });

  it('falls back to rasterInFrame for non-contain stamps, non-stamps, and non-positive or non-finite sizes', () => {
    const fillStamp = makeItem(400, 100, { annotation: { subtype: 'stamp', fit: 'fill' } });
    expect(
      pictureInFrame(fillStamp, makePicture(1, 200, 100, { width: 200, height: 100 })),
    ).toEqual(rasterInFrame(fillStamp.raster!, fillStamp.frame));

    const square = makeItem(400, 100, { annotation: { subtype: 'square', fit: 'contain' } });
    expect(pictureInFrame(square, makePicture(1, 200, 100))).toEqual(
      rasterInFrame(square.raster!, square.frame),
    );

    const zeroPicture = makeItem(400, 100);
    expect(pictureInFrame(zeroPicture, makePicture(1, 0, 100))).toEqual(
      rasterInFrame(zeroPicture.raster!, zeroPicture.frame),
    );

    const nanFrame = makeItem(Number.NaN, 100);
    expect(pictureInFrame(nanFrame, makePicture(1, 200, 100))).toEqual(
      rasterInFrame(nanFrame.raster!, nanFrame.frame),
    );
  });
});
