/**
 * The selection's chrome and the hit test read one layout for a box's
 * handles, from the chrome settings and the page's scale: a box that is small
 * on screen shows its four corner handles outside its corners and is moved
 * by its inside. The plugin hands the core the drawn handle size
 * (`chrome.handles.size`) in page units, the same for a mouse and a finger.
 */
import type { AnnotationFlags, AnnotationRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it } from 'vitest';

import { annotationHarness, PAGE, type FileAnnotation } from '../harness';

const NO_FLAGS: AnnotationFlags = {
  invisible: false,
  hidden: false,
  print: true,
  noZoom: false,
  noRotate: false,
  noView: false,
  readOnly: false,
  locked: false,
  toggleNoView: false,
  lockedContents: false,
};

const SQUARE: AnnotationRef = { kind: 'objectNumber', page: PAGE, objectNumber: 20 };

/** A filled square in the file's coordinates (y up): on the page, x 40..60, y 520..530. */
const square = (): FileAnnotation =>
  ({
    ref: SQUARE,
    page: PAGE,
    index: 20,
    hasAppearance: true,
    appearanceState: null,
    nm: null,
    ...NO_FLAGS,
    contents: null,
    subject: null,
    author: null,
    createdAt: null,
    modifiedAt: null,
    blendMode: 'normal',
    subtype: 'square',
    rect: { left: 40, bottom: 270, right: 60, top: 280 },
    box: { left: 40, bottom: 270, right: 60, top: 280 },
    color: '#000000',
    strokeWidth: 1,
    opacity: 1,
    interiorColor: '#ff0000',
  }) as unknown as FileAnnotation;

type Harness = ReturnType<typeof annotationHarness>;

const selected = async (config?: Parameters<typeof annotationHarness>[0]): Promise<Harness> => {
  const harness = annotationHarness(config);
  await harness.load([square()]);
  harness.capability.selection.select([SQUARE]);
  return harness;
};

/** Where the chrome draws the handles, at `scale` pixels per page unit. */
const handlePlaces = (harness: Harness, scale?: number) =>
  harness.capability
    .listChromeNodes(PAGE, scale)
    .flatMap((node) => (node.kind === 'handle' ? [node.at] : []));

describe('the handles of a box that is small on screen', () => {
  it('are its four corners, half a drawn handle outside it', async () => {
    const harness = await selected();
    // No scale: a page unit is a pixel. The square is 20 by 10, the handle 8.
    expect(handlePlaces(harness)).toEqual([
      { x: 36, y: 516 },
      { x: 64, y: 516 },
      { x: 64, y: 534 },
      { x: 36, y: 534 },
    ]);
  });

  it('stand out by the same distance on screen at every zoom', async () => {
    const harness = await selected();
    // At 4 px per unit the square is 80 by 40 px: still small, the handles 1 unit out.
    expect(handlePlaces(harness, 4)).toEqual([
      { x: 39, y: 519 },
      { x: 61, y: 519 },
      { x: 61, y: 531 },
      { x: 39, y: 531 },
    ]);
  });

  it('become all eight on its outline once it is zoomed big', async () => {
    const harness = await selected();
    // At 6 px per unit the square is 120 by 60 px.
    const places = handlePlaces(harness, 6);
    expect(places).toHaveLength(8);
    expect(places[0]).toEqual({ x: 40, y: 520 });
    expect(places[1]).toEqual({ x: 50, y: 520 });
  });

  it('follow the drawn handle size, not the grab size', async () => {
    // A handle of 1 px: six of them are 6 px, and the square's short side is 10.
    const small = await selected({
      config: {
        chrome: { handles: { shape: 'square', size: 1, hitSize: 24, fill: '#fff', stroke: null } },
      },
    });
    expect(handlePlaces(small)).toHaveLength(8);
    // A bigger grab size changes where a handle is grabbed, never where it is.
    const wide = await selected({
      config: {
        chrome: { handles: { shape: 'square', size: 8, hitSize: 60, fill: '#fff', stroke: null } },
      },
    });
    expect(handlePlaces(wide)).toEqual(handlePlaces(await selected()));
  });

  it('are grabbed where they show, and the inside of the box moves it, for a mouse and a finger', async () => {
    const harness = await selected();
    const { getHitKind, claimsTouchAt } = harness.capability;
    for (const touch of [false, true]) {
      expect(getHitKind(PAGE, { x: 50, y: 525 }, 1, 0, 1, touch)).toBe('annot');
      expect(getHitKind(PAGE, { x: 41, y: 521 }, 1, 0, 1, touch)).toBe('annot');
      for (const at of handlePlaces(harness, 1))
        expect(getHitKind(PAGE, at, 1, 0, 1, touch)).toBe('handle');
    }
    // A finger on the box claims the touch to move it; on a handle, to resize it.
    expect(claimsTouchAt(PAGE, { x: 50, y: 525 }, 1, 0, 1)).toBe(true);
    expect(claimsTouchAt(PAGE, { x: 64, y: 534 }, 1, 0, 1)).toBe(true);
  });

  it('a drag of its inside moves it; a drag from a press off its corner handle resizes it by the travel', async () => {
    const harness = await selected();
    const { editPointer } = harness.capability;
    editPointer('down', PAGE, { x: 50, y: 525 }, false, 1);
    editPointer('move', PAGE, { x: 80, y: 545 }, false, 1);
    // Moved 30 right and 20 down: x 70..90, y 540..550.
    expect(handlePlaces(harness, 1)).toEqual([
      { x: 66, y: 536 },
      { x: 94, y: 536 },
      { x: 94, y: 554 },
      { x: 66, y: 554 },
    ]);
    editPointer('up', PAGE, { x: 80, y: 545 }, false, 1);

    // Pressed 3 px right of and 2 px below its bottom right handle, dragged 10 right and 5 down.
    editPointer('down', PAGE, { x: 97, y: 556 }, false, 1);
    editPointer('move', PAGE, { x: 107, y: 561 }, false, 1);
    expect(handlePlaces(harness, 1)).toEqual([
      { x: 66, y: 536 },
      { x: 104, y: 536 },
      { x: 104, y: 559 },
      { x: 66, y: 559 },
    ]);
    editPointer('up', PAGE, { x: 107, y: 561 }, false, 1);
  });
});
