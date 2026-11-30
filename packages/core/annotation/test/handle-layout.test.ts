/**
 * How a box's resize handles are laid out. A small box, one with a side
 * shorter than six handles on screen, shows its four corner handles only,
 * outside its corners; its inside moves it. A big box shows all eight on its
 * outline. The hit test and the chrome read the same layout, which follows
 * the box while it is resized, and a handle moves by the pointer's travel.
 *
 * One page unit is one pixel here: handles are drawn 8 wide and grabbed
 * within 12 of their middle with a mouse, 24 with a finger, as the plugin
 * hands the core its default settings at 100% zoom.
 */
import { toPageRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it } from 'vitest';

import { modelWith, named, recordOf, run, STYLE } from './support';
import { DRAWN_FLAGS } from '../src/flags';
import { DEFAULT_CHROME_GEOMETRY, geomHandleLayout, geomHandles } from '../src/geometry';
import { hitTest } from '../src/hit';
import { shapeOf } from '../src/record';
import { HANDLES_ON_OUTLINE, handleLayoutOf, rotatePoint } from '../src/rect';
import type {
  ChromeGeometry,
  ChromeNode,
  KindName,
  Message,
  Model,
  ModelAnnotation,
  Point,
  Rect,
  Shape,
} from '../src/types';
import { chrome, selectionKnob } from '../src/view';

const PAGE = toPageRef(1);
const PAGE_BOX: Rect = { x: 0, y: 0, width: 600, height: 800 };
const HANDLE = 8;
const MOUSE: ChromeGeometry = { handleTol: 12, knobTol: 12, knobOffset: 32, handleSize: HANDLE };
const TOUCH: ChromeGeometry = { ...MOUSE, handleTol: 24, knobTol: 24 };
/** A chrome geometry that states no drawn handle size. */
const NO_HANDLE_SIZE: ChromeGeometry = { handleTol: 12, knobTol: 12, knobOffset: 32 };

const boxRecord = (name: string, box: Rect, subtype: KindName = 'square', rotation = 0) =>
  recordOf({
    ...named(name, PAGE),
    page: PAGE,
    subtype,
    geometry: { kind: 'box', box, rotation, ellipse: false },
    // Filled, so an unselected box is hit anywhere in it.
    style: { ...STYLE, interiorColor: '#ffffff' },
    flags: DRAWN_FLAGS,
    source: 'vector',
  });

const selecting = (...records: ModelAnnotation[]): Model => ({
  ...modelWith(records),
  selected: records.map((record) => record.id),
});

type HandleNode = Extract<ChromeNode, { kind: 'handle' }>;
const handlesOf = (nodes: ChromeNode[]): HandleNode[] =>
  nodes.filter((node): node is HandleNode => node.kind === 'handle');
const chromeOf = (model: Model, pageBox: Rect | undefined = PAGE_BOX) =>
  chrome(model, PAGE, pageBox, MOUSE.knobOffset, undefined, HANDLE);
const placesOf = (model: Model, pageBox?: Rect): Point[] =>
  handlesOf(chromeOf(model, pageBox)).map((handle) => handle.at);

const hitAt = (model: Model, point: Point, chromeGeometry: ChromeGeometry = MOUSE) =>
  hitTest(model, PAGE, point, chromeGeometry, 2, PAGE_BOX);

const pointer = (
  phase: 'down' | 'move' | 'up',
  point: Point,
  chromeGeometry: ChromeGeometry = MOUSE,
): Message => ({
  type: 'editPointer',
  phase,
  in: { page: PAGE, point, shift: false, pageBox: PAGE_BOX, chrome: chromeGeometry },
});

const boxOf = (model: Model, name: string): Rect => {
  const shape = shapeOf(model.byId[named(name, PAGE).id]!.annotation);
  if (shape.kind !== 'box') throw new Error('not a box');
  return shape.box;
};

const squareAt = (x: number, y: number, side: number): Rect => ({
  x,
  y,
  width: side,
  height: side,
});

/** The four outside corners of `box`: where a small box's corner handles sit, half a handle out. */
const outsideCorners = (box: Rect, out = HANDLE / 2): Point[] => [
  { x: box.x - out, y: box.y - out },
  { x: box.x + box.width + out, y: box.y - out },
  { x: box.x + box.width + out, y: box.y + box.height + out },
  { x: box.x - out, y: box.y + box.height + out },
];

describe('the layout of a box’s handles follows its size on screen', () => {
  it.each([6, 12, 20, 28, 40])('a box %i px wide is small', (side) => {
    const layout = handleLayoutOf(squareAt(100, 100, side), 0, HANDLE);
    expect(layout).toEqual({ small: true, spread: { left: 4, top: 4, right: 4, bottom: 4 } });
  });

  it('a box of six handles, 48 px, and anything bigger shows all eight on its outline', () => {
    expect(handleLayoutOf(squareAt(100, 100, 47.9), 0, HANDLE).small).toBe(true);
    expect(handleLayoutOf(squareAt(100, 100, 48), 0, HANDLE)).toBe(HANDLES_ON_OUTLINE);
    expect(handleLayoutOf(squareAt(100, 100, 100), 0, HANDLE)).toBe(HANDLES_ON_OUTLINE);
  });

  it('a zoom level’s rounding does not make a box of exactly six handles small', () => {
    // A 36 pt box at 4/3 px per point is 48 px; the handle is 8 / (4 / 3) points.
    expect(handleLayoutOf(squareAt(0, 0, 36), 0, 8 / (4 / 3)).small).toBe(false);
    expect(handleLayoutOf(squareAt(0, 0, 0.3), 0, 0.3 / 6).small).toBe(false);
  });

  it('one short side is enough: a long, thin box is small', () => {
    const field = { x: 100, y: 100, width: 200, height: 18 };
    expect(handleLayoutOf(field, 0, HANDLE).small).toBe(true);
    expect(geomHandles({ kind: 'box', box: field, rotation: 0, ellipse: false }).length).toBe(8);
    const places = placesOf(selecting(boxRecord('field', field, 'widget-text')));
    expect(places).toEqual(outsideCorners(field));
  });

  it('a side is measured in the box’s own frame, so a turn changes nothing', () => {
    const field = { x: 100, y: 100, width: 200, height: 18 };
    for (const rotation of [0, 30, 90, 180, 270]) {
      expect(handleLayoutOf(field, rotation, HANDLE).small).toBe(true);
      expect(handleLayoutOf(squareAt(100, 100, 60), rotation, HANDLE).small).toBe(false);
    }
  });

  it('zooming in makes a small box big: the handle is smaller in its units', () => {
    const box = squareAt(100, 100, 28);
    expect(handleLayoutOf(box, 0, HANDLE).small).toBe(true);
    // At 200% a handle of 8 px is 4 units, so 28 units are 56 px.
    expect(handleLayoutOf(box, 0, HANDLE / 2).small).toBe(false);
  });

  it('without a handle size no box is small', () => {
    expect(handleLayoutOf(squareAt(100, 100, 6), 0, undefined)).toBe(HANDLES_ON_OUTLINE);
    expect(handleLayoutOf(squareAt(100, 100, 6), 0, 0)).toBe(HANDLES_ON_OUTLINE);
  });

  it('a shape whose handles are its points has no small layout', () => {
    const line: Shape = {
      kind: 'line',
      linePoints: { start: { x: 100, y: 100 }, end: { x: 108, y: 100 } },
      rotation: 0,
    } as Shape;
    expect(geomHandleLayout(line, HANDLE, PAGE_BOX)).toBe(HANDLES_ON_OUTLINE);
    expect(
      geomHandles(line, geomHandleLayout(line, HANDLE, PAGE_BOX)).map((handle) => handle.id),
    ).toEqual(['v0', 'v1']);
  });
});

describe('where the handles of a small box show', () => {
  it('its four corner handles sit outside its corners, touching them; its outline stays on the box', () => {
    const checkbox = squareAt(100, 100, 24);
    const nodes = chromeOf(selecting(boxRecord('box', checkbox, 'widget-toggle')));
    expect(handlesOf(nodes).map((handle) => [handle.at, handle.role])).toEqual(
      outsideCorners(checkbox).map((at) => [at, 'corner']),
    );
    expect(nodes.find((node) => node.kind === 'outline')).toEqual({
      kind: 'outline',
      rect: checkbox,
    });
  });

  it.each([6, 12, 20, 28, 40])('at %i px no handle covers the box or another handle', (side) => {
    const box = squareAt(100, 100, side);
    const places = placesOf(selecting(boxRecord('box', box)));
    expect(places).toEqual(outsideCorners(box));
    // Each handle is a square of 8 around its place: none reaches into the box.
    for (const at of places) {
      const insideX = at.x + HANDLE / 2 > box.x && at.x - HANDLE / 2 < box.x + side;
      const insideY = at.y + HANDLE / 2 > box.y && at.y - HANDLE / 2 < box.y + side;
      expect(insideX && insideY).toBe(false);
    }
    // Two handles are at least a handle apart on one axis: they never overlap.
    for (const first of places)
      for (const second of places) {
        if (first === second) continue;
        const apart = Math.max(Math.abs(first.x - second.x), Math.abs(first.y - second.y));
        expect(apart).toBeGreaterThanOrEqual(HANDLE);
      }
  });

  it('a big box keeps all eight handles on its outline', () => {
    const big = { x: 100, y: 100, width: 100, height: 60 };
    const nodes = chromeOf(selecting(boxRecord('box', big)));
    expect(handlesOf(nodes).map((handle) => [handle.at, handle.role])).toEqual([
      [{ x: 100, y: 100 }, 'corner'],
      [{ x: 150, y: 100 }, 'side'],
      [{ x: 200, y: 100 }, 'corner'],
      [{ x: 200, y: 130 }, 'side'],
      [{ x: 200, y: 160 }, 'corner'],
      [{ x: 150, y: 160 }, 'side'],
      [{ x: 100, y: 160 }, 'corner'],
      [{ x: 100, y: 130 }, 'side'],
    ]);
  });

  it('turned, the handles stand out along the box’s own sides', () => {
    const box = { x: 100, y: 100, width: 30, height: 20 };
    const middle = { x: 115, y: 110 };
    const places = placesOf(selecting(boxRecord('box', box, 'square', 30)));
    const expected = outsideCorners(box).map((corner) => rotatePoint(corner, middle, 30));
    places.forEach((at, i) => {
      expect(at.x).toBeCloseTo(expected[i]!.x, 9);
      expect(at.y).toBeCloseTo(expected[i]!.y, 9);
    });
  });

  it('the handles are the same for a mouse and a finger', () => {
    const model = selecting(boxRecord('box', squareAt(100, 100, 20)));
    // The chrome takes no grab size at all; a finger's press finds the same four.
    for (const at of placesOf(model)) {
      expect(hitAt(model, at, MOUSE).kind).toBe('handle');
      expect(hitAt(model, at, TOUCH).kind).toBe('handle');
    }
  });
});

describe('a handle that would leave the page comes back onto it', () => {
  const side = 20;
  it.each([
    ['left', squareAt(0, 300, side), { left: 0, top: 4, right: 4, bottom: 4 }],
    ['top', squareAt(300, 0, side), { left: 4, top: 0, right: 4, bottom: 4 }],
    ['right', squareAt(600 - side, 300, side), { left: 4, top: 4, right: 0, bottom: 4 }],
    ['bottom', squareAt(300, 800 - side, side), { left: 4, top: 4, right: 4, bottom: 0 }],
  ] as const)('at the %s edge only that side’s handles move', (_edge, box, spread) => {
    expect(handleLayoutOf(box, 0, HANDLE, PAGE_BOX)).toEqual({ small: true, spread });
    const model = selecting(boxRecord('box', box));
    const places = placesOf(model);
    expect(places).toHaveLength(4);
    for (const at of places) {
      expect(at.x).toBeGreaterThanOrEqual(0);
      expect(at.x).toBeLessThanOrEqual(600);
      expect(at.y).toBeGreaterThanOrEqual(0);
      expect(at.y).toBeLessThanOrEqual(800);
      expect(hitAt(model, at).kind).toBe('handle');
    }
  });

  it('two pixels from the edge it stands out two', () => {
    expect(handleLayoutOf(squareAt(2, 300, side), 0, HANDLE, PAGE_BOX).spread).toEqual({
      left: 2,
      top: 4,
      right: 4,
      bottom: 4,
    });
  });

  it('in the page’s corner both sides give way', () => {
    expect(handleLayoutOf(squareAt(0, 0, side), 0, HANDLE, PAGE_BOX).spread).toEqual({
      left: 0,
      top: 0,
      right: 4,
      bottom: 4,
    });
  });

  it('turned a quarter, the side that faces the page’s edge gives way', () => {
    // Turned 90° clockwise about its middle, the box's own bottom faces left.
    const box = { x: 5, y: 300, width: 30, height: 40 };
    const layout = handleLayoutOf(box, 90, HANDLE, PAGE_BOX);
    expect(layout.spread.bottom).toBeCloseTo(0, 9);
    expect(layout.spread.top).toBeCloseTo(4, 9);
    expect(layout.spread.left).toBeCloseTo(4, 9);
    expect(layout.spread.right).toBeCloseTo(4, 9);
    for (const at of placesOf(selecting(boxRecord('box', box, 'square', 90)))) {
      expect(at.x).toBeGreaterThanOrEqual(-1e-9);
    }
  });

  it('without a page the handles stand out evenly', () => {
    expect(handleLayoutOf(squareAt(0, 0, side), 0, HANDLE).spread).toEqual({
      left: 4,
      top: 4,
      right: 4,
      bottom: 4,
    });
  });
});

describe('a handle the page’s edge keeps over its box is grabbed where it is drawn', () => {
  // A 20 px box in the page's top left corner: its north-west handle is drawn
  // about the corner point, and the quarter of it on the page lies over the box.
  const cornered = () => selecting(boxRecord('box', squareAt(0, 0, 20)));

  it('a press on the drawn handle takes it, with a mouse and with a finger', () => {
    const model = cornered();
    expect(placesOf(model)[0]).toEqual({ x: 0, y: 0 });
    for (const chromeGeometry of [MOUSE, TOUCH]) {
      expect(hitAt(model, { x: 0, y: 0 }, chromeGeometry)).toMatchObject({
        kind: 'handle',
        handle: 'nw',
      });
      expect(hitAt(model, { x: 3.5, y: 3.5 }, chromeGeometry)).toMatchObject({
        kind: 'handle',
        handle: 'nw',
      });
    }
  });

  it('past the drawn handle the inside is still the body', () => {
    const model = cornered();
    for (const chromeGeometry of [MOUSE, TOUCH]) {
      // The handle is drawn 4 px each way from its middle, its edge left out.
      expect(hitAt(model, { x: 4, y: 4 }, chromeGeometry)).toMatchObject({ kind: 'annot' });
      expect(hitAt(model, { x: 3.5, y: 5 }, chromeGeometry)).toMatchObject({ kind: 'annot' });
      expect(hitAt(model, { x: 10, y: 10 }, chromeGeometry)).toMatchObject({ kind: 'annot' });
    }
  });

  it('a drag from there resizes the box by the travel', () => {
    let model = cornered();
    model = run(model, [
      pointer('down', { x: 2, y: 2 }),
      pointer('move', { x: 8, y: 7 }),
      pointer('up', { x: 8, y: 7 }),
    ]);
    expect(boxOf(model, 'box')).toEqual({ x: 6, y: 5, width: 14, height: 15 });
  });

  it('one pixel in from both edges, the handle is taken on the box and beside it', () => {
    const model = selecting(boxRecord('box', squareAt(1, 1, 20)));
    expect(placesOf(model)[0]).toEqual({ x: 0, y: 0 });
    expect(hitAt(model, { x: 3, y: 3 })).toMatchObject({ kind: 'handle', handle: 'nw' });
    expect(hitAt(model, { x: 0.5, y: 0.5 })).toMatchObject({ kind: 'handle', handle: 'nw' });
    expect(hitAt(model, { x: 5, y: 5 })).toMatchObject({ kind: 'annot' });
  });

  it('against one edge only, the handle stands past the other side and no part of it is over the box', () => {
    const model = selecting(boxRecord('box', squareAt(0, 100, 20)));
    expect(placesOf(model)[0]).toEqual({ x: 0, y: 96 });
    expect(hitAt(model, { x: 2, y: 96 })).toMatchObject({ kind: 'handle', handle: 'nw' });
    expect(hitAt(model, { x: 2, y: 100 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(model, { x: 2, y: 102 })).toMatchObject({ kind: 'annot' });
  });

  it('a box away from the edges has no handle over it: its corner point is its body', () => {
    const model = selecting(boxRecord('box', squareAt(100, 100, 20)));
    for (const chromeGeometry of [MOUSE, TOUCH]) {
      expect(hitAt(model, { x: 100, y: 100 }, chromeGeometry)).toMatchObject({ kind: 'annot' });
      expect(hitAt(model, { x: 120, y: 120 }, chromeGeometry)).toMatchObject({ kind: 'annot' });
    }
    const turned = selecting(boxRecord('box', squareAt(100, 100, 20), 'square', 30));
    const shape = shapeOf(turned.byId[named('box', PAGE).id]!.annotation);
    for (const corner of geomHandles(shape)) {
      if (!['nw', 'ne', 'se', 'sw'].includes(corner.id)) continue;
      expect(hitAt(turned, corner.at)).toMatchObject({ kind: 'annot' });
    }
  });

  it('turned a quarter, the handle over the box is the one of the corner that lies there', () => {
    // Turned 90° clockwise about its middle, the box's own bottom left corner
    // lies in the page's top left corner.
    const model = selecting(boxRecord('box', squareAt(0, 0, 20), 'square', 90));
    expect(hitAt(model, { x: 2, y: 2 })).toMatchObject({ kind: 'handle', handle: 'sw' });
    expect(hitAt(model, { x: 10, y: 10 })).toMatchObject({ kind: 'annot' });
  });

  it('the box around a multi-selection in the corner follows the same rule', () => {
    const model = selecting(
      boxRecord('a', squareAt(0, 0, 12)),
      boxRecord('b', squareAt(24, 0, 12)),
    );
    expect(placesOf(model)[0]).toEqual({ x: 0, y: 0 });
    expect(hitAt(model, { x: 2, y: 2 })).toMatchObject({ kind: 'group-handle', handle: 'nw' });
    expect(hitAt(model, { x: 6, y: 6 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(model, { x: 18, y: 6 })).toMatchObject({ kind: 'annot' });
  });
});

describe('where a small box is grabbed', () => {
  const box = squareAt(100, 100, 20);
  const model = selecting(boxRecord('box', box, 'widget-toggle'));

  it('its middle is its body, with a mouse and with a finger', () => {
    expect(hitAt(model, { x: 110, y: 110 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(model, { x: 110, y: 110 }, TOUCH)).toMatchObject({ kind: 'annot' });
  });

  it('every point of its inside is its body, its corners and edges too', () => {
    for (let x = box.x; x <= box.x + box.width; x += 2)
      for (let y = box.y; y <= box.y + box.height; y += 2) {
        expect(hitAt(model, { x, y }).kind).toBe('annot');
        expect(hitAt(model, { x, y }, TOUCH).kind).toBe('annot');
      }
  });

  it('each of its four outside handles is a handle, with its own cursor', () => {
    const [nw, ne, se, sw] = outsideCorners(box) as [Point, Point, Point, Point];
    expect(hitAt(model, nw)).toMatchObject({ kind: 'handle', handle: 'nw', cursor: 'nwse-resize' });
    expect(hitAt(model, ne)).toMatchObject({ kind: 'handle', handle: 'ne', cursor: 'nesw-resize' });
    expect(hitAt(model, se)).toMatchObject({ kind: 'handle', handle: 'se', cursor: 'nwse-resize' });
    expect(hitAt(model, sw)).toMatchObject({ kind: 'handle', handle: 'sw', cursor: 'nesw-resize' });
  });

  it('a handle is grabbed on itself and outward: 16 px past the box with a mouse, 28 with a finger', () => {
    // Along the top edge's line, right of the box: the north-east handle's zone.
    expect(hitAt(model, { x: 120 + 16, y: 96 })).toMatchObject({ kind: 'handle', handle: 'ne' });
    expect(hitAt(model, { x: 120 + 16.5, y: 96 }).kind).toBe('empty');
    expect(hitAt(model, { x: 120 + 28, y: 96 }, TOUCH)).toMatchObject({
      kind: 'handle',
      handle: 'ne',
    });
    expect(hitAt(model, { x: 120 + 28.5, y: 96 }, TOUCH).kind).toBe('empty');
  });

  it('where two zones meet, the nearer handle wins, not the first listed', () => {
    // Above the box's top edge, a little right of its middle: nearer the north-east handle.
    expect(hitAt(model, { x: 111, y: 96 }, TOUCH)).toMatchObject({ kind: 'handle', handle: 'ne' });
    expect(hitAt(model, { x: 109, y: 96 }, TOUCH)).toMatchObject({ kind: 'handle', handle: 'nw' });
  });

  it('turned, its inside is still its body and its handles are grabbed where they show', () => {
    const turned = selecting(
      boxRecord('box', { x: 100, y: 100, width: 30, height: 20 }, 'square', 30),
    );
    expect(hitAt(turned, { x: 115, y: 110 })).toMatchObject({ kind: 'annot' });
    for (const at of placesOf(turned)) expect(hitAt(turned, at).kind).toBe('handle');
  });

  it('a text box follows the same rule', () => {
    const text = recordOf({
      ...named('text', PAGE),
      page: PAGE,
      subtype: 'free-text',
      geometry: {
        kind: 'text-box',
        box: { x: 100, y: 100, width: 80, height: 16 },
        rotation: 0,
        calloutLine: null,
        lineEnding: null,
      },
      style: STYLE,
      flags: DRAWN_FLAGS,
      source: 'vector',
    });
    const selected = selecting(text);
    expect(placesOf(selected)).toEqual(outsideCorners({ x: 100, y: 100, width: 80, height: 16 }));
    expect(hitAt(selected, { x: 104, y: 104 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(selected, { x: 96, y: 96 })).toMatchObject({ kind: 'handle', handle: 'nw' });
  });
});

describe('a callout’s tip and knee over its small text box', () => {
  // A text box of 120 by 40 px, small, with its line's end on its left side.
  const box = { x: 200, y: 200, width: 120, height: 40 };
  const callout = (knee: Point, tip: Point = { x: 120, y: 320 }) =>
    selecting(
      recordOf({
        ...named('callout', PAGE),
        page: PAGE,
        subtype: 'free-text-callout',
        geometry: {
          kind: 'text-box',
          box,
          rotation: 0,
          calloutLine: [tip, knee, { x: 200, y: 220 }],
          lineEnding: 'open-arrow',
        },
        style: STYLE,
        flags: DRAWN_FLAGS,
        source: 'vector',
      }),
    );
  const lineOf = (model: Model) => {
    const shape = shapeOf(model.byId[named('callout', PAGE).id]!.annotation);
    if (shape.kind !== 'text-box' || !shape.calloutLine) throw new Error('not a callout');
    return shape;
  };

  it('a knee inside the box is taken where it shows, as anywhere', () => {
    const model = callout({ x: 240, y: 220 });
    for (const chromeGeometry of [MOUSE, TOUCH]) {
      expect(hitAt(model, { x: 240, y: 220 }, chromeGeometry)).toMatchObject({
        kind: 'handle',
        handle: 'callout-knee',
      });
    }
    expect(hitAt(model, { x: 248, y: 228 })).toMatchObject({
      kind: 'handle',
      handle: 'callout-knee',
    });
  });

  it('a tip inside the box is taken too', () => {
    const model = callout({ x: 160, y: 260 }, { x: 290, y: 225 });
    expect(hitAt(model, { x: 290, y: 225 })).toMatchObject({
      kind: 'handle',
      handle: 'callout-tip',
    });
  });

  it('the rest of the inside moves the annotation, and the corner handles stand outside it', () => {
    const model = callout({ x: 240, y: 220 });
    expect(hitAt(model, { x: 300, y: 230 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(model, { x: 204, y: 204 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(model, { x: 196, y: 196 })).toMatchObject({ kind: 'handle', handle: 'nw' });
    expect(hitAt(model, { x: 324, y: 244 })).toMatchObject({ kind: 'handle', handle: 'se' });
  });

  it('a drag of the knee from inside the box moves the knee, not the box', () => {
    let model = callout({ x: 240, y: 220 });
    model = run(model, [
      pointer('down', { x: 242, y: 221 }),
      pointer('move', { x: 172, y: 251 }),
      pointer('up', { x: 172, y: 251 }),
    ]);
    const shape = lineOf(model);
    expect(shape.box).toEqual(box);
    expect(shape.calloutLine![1]).toEqual({ x: 170, y: 250 });
  });

  it('a knee outside the box is taken as before', () => {
    const model = callout({ x: 160, y: 220 });
    expect(hitAt(model, { x: 160, y: 220 })).toMatchObject({
      kind: 'handle',
      handle: 'callout-knee',
    });
    expect(hitAt(model, { x: 120, y: 320 })).toMatchObject({
      kind: 'handle',
      handle: 'callout-tip',
    });
  });
});

describe('a neighbour beside a selected small box', () => {
  // A 24 px checkbox selected, and another 6 px to its right.
  const first = boxRecord('first', squareAt(100, 100, 24), 'widget-toggle');
  const second = boxRecord('second', squareAt(130, 100, 24), 'widget-toggle');
  const model: Model = { ...modelWith([first, second]), selected: [first.id] };

  it('a press on the neighbour’s middle takes the neighbour, never a handle', () => {
    expect(hitAt(model, { x: 142, y: 112 })).toEqual({ kind: 'annot', id: second.id });
  });

  it('a click there selects the neighbour', () => {
    const after = run(model, [
      pointer('down', { x: 142, y: 112 }),
      pointer('up', { x: 142, y: 112 }),
    ]);
    expect(after.selected).toEqual([second.id]);
  });

  it('the selected box’s handles reach 16 px past it, so the neighbour’s near corners are theirs', () => {
    expect(hitAt(model, { x: 132, y: 102 })).toMatchObject({ kind: 'handle', handle: 'ne' });
    expect(hitAt(model, { x: 141, y: 102 })).toEqual({ kind: 'annot', id: second.id });
  });
});

describe('a big box is grabbed as before', () => {
  const big = { x: 100, y: 100, width: 100, height: 60 };
  const model = selecting(boxRecord('box', big));

  it('a handle is grabbed on its point and around it, inside the box too', () => {
    expect(hitAt(model, { x: 100, y: 100 })).toMatchObject({ kind: 'handle', handle: 'nw' });
    expect(hitAt(model, { x: 110, y: 110 })).toMatchObject({ kind: 'handle', handle: 'nw' });
    expect(hitAt(model, { x: 150, y: 108 })).toMatchObject({ kind: 'handle', handle: 'n' });
    expect(hitAt(model, { x: 200, y: 130 })).toMatchObject({ kind: 'handle', handle: 'e' });
  });

  it('its middle is its body', () => {
    expect(hitAt(model, { x: 150, y: 130 })).toMatchObject({ kind: 'annot' });
  });
});

describe('a handle moves by the pointer’s travel', () => {
  it('a press 5 px off a small box’s handle moves its corner by the travel only', () => {
    let model = selecting(boxRecord('box', squareAt(100, 100, 20), 'widget-toggle'));
    // The south-east handle is at 124, 124; the press lands 5 px right of and below it.
    model = run(model, [
      pointer('down', { x: 129, y: 129 }),
      pointer('move', { x: 136, y: 132 }),
      pointer('up', { x: 136, y: 132 }),
    ]);
    expect(boxOf(model, 'box')).toEqual({ x: 100, y: 100, width: 27, height: 23 });
  });

  it('a press off a big box’s handle moves its corner by the travel only', () => {
    let model = selecting(boxRecord('box', { x: 100, y: 100, width: 100, height: 60 }));
    model = run(model, [
      pointer('down', { x: 205, y: 163 }),
      pointer('move', { x: 215, y: 168 }),
      pointer('up', { x: 215, y: 168 }),
    ]);
    expect(boxOf(model, 'box')).toEqual({ x: 100, y: 100, width: 110, height: 65 });
  });

  it('a press and release without a move changes nothing', () => {
    const before = selecting(boxRecord('box', squareAt(100, 100, 20)));
    const after = run(before, [
      pointer('down', { x: 129, y: 129 }),
      pointer('up', { x: 129, y: 129 }),
    ]);
    expect(boxOf(after, 'box')).toEqual(squareAt(100, 100, 20));
  });

  it('a turned box’s corner moves by the travel along its own sides', () => {
    // Turned 90° clockwise, the box's own right side faces down.
    let model = selecting(
      boxRecord('box', { x: 100, y: 100, width: 30, height: 20 }, 'square', 90),
    );
    const east = handlesOf(chromeOf(model));
    expect(east).toHaveLength(4);
    const corner = east[2]!.at; // the box's own south-east corner
    model = run(model, [
      pointer('down', { x: corner.x - 3, y: corner.y + 3 }),
      pointer('move', { x: corner.x - 3, y: corner.y + 9 }),
      pointer('up', { x: corner.x - 3, y: corner.y + 9 }),
    ]);
    const box = boxOf(model, 'box');
    // Six pixels down the page is six along the box's own width.
    expect(box.width).toBeCloseTo(36, 9);
    expect(box.height).toBeCloseTo(20, 9);
  });

  it('a line’s end moves by the travel too', () => {
    const line = recordOf({
      ...named('line', PAGE),
      page: PAGE,
      subtype: 'line',
      geometry: {
        kind: 'line',
        linePoints: { start: { x: 100, y: 100 }, end: { x: 200, y: 100 } },
        rotation: 0,
      } as Shape,
      style: STYLE,
      flags: DRAWN_FLAGS,
      source: 'vector',
    });
    let model = selecting(line);
    model = run(model, [
      pointer('down', { x: 204, y: 103 }),
      pointer('move', { x: 214, y: 113 }),
      pointer('up', { x: 214, y: 113 }),
    ]);
    const shape = shapeOf(model.byId[line.id]!.annotation);
    expect(shape.kind === 'line' && shape.linePoints.end).toEqual({ x: 210, y: 110 });
  });

  it('the handle being dragged stays under the pointer, as far from it as when pressed', () => {
    let model = selecting(boxRecord('box', squareAt(100, 100, 20)));
    model = run(model, [pointer('down', { x: 127, y: 126 }), pointer('move', { x: 131, y: 133 })]);
    const dragged = handlesOf(chromeOf(model)).find((handle) => handle.active)!;
    // Pressed 3 px right of and 2 px below the handle's middle; still so.
    expect(dragged.at).toEqual({ x: 128, y: 131 });
  });
});

describe('a handle dragged past the page’s edge takes its box to the edge', () => {
  // The page is 600 wide. Each box ends at 570.
  const dragged = (box: Rect, from: Point, ...to: Point[]): Rect => {
    let model = selecting(boxRecord('box', box));
    model = run(model, [
      pointer('down', from),
      ...to.map((point) => pointer('move', point)),
      pointer('up', to[to.length - 1]),
    ]);
    return boxOf(model, 'box');
  };

  it('a small box pressed on its handle’s middle, 4 px outside its corner, reaches the edge', () => {
    const box = dragged(squareAt(550, 100, 20), { x: 574, y: 124 }, { x: 630, y: 124 });
    expect(box).toEqual({ x: 550, y: 100, width: 50, height: 20 });
  });

  it('a big box pressed outward of its handle reaches the edge, and pressed inward of it stops there', () => {
    const big = squareAt(510, 100, 60);
    expect(dragged(big, { x: 574, y: 160 }, { x: 630, y: 160 })).toEqual({
      x: 510,
      y: 100,
      width: 90,
      height: 60,
    });
    const inward = dragged(big, { x: 566, y: 160 }, { x: 630, y: 160 });
    expect(inward.x + inward.width).toBeCloseTo(600, 6);
  });

  it('past the edge the corner slides along it with the pointer', () => {
    const box = dragged(squareAt(550, 100, 20), { x: 574, y: 124 }, { x: 630, y: 150 });
    expect(box).toEqual({ x: 550, y: 100, width: 50, height: 46 });
  });

  it('back on the page the corner is as far from the pointer as when pressed', () => {
    const box = dragged(
      squareAt(550, 100, 20),
      { x: 574, y: 124 },
      { x: 630, y: 124 },
      { x: 590, y: 124 },
    );
    expect(box).toEqual({ x: 550, y: 100, width: 36, height: 20 });
  });

  it('the top left corner reaches the page’s corner the same way', () => {
    const box = dragged(squareAt(30, 30, 20), { x: 26, y: 26 }, { x: -40, y: -40 });
    expect(box).toEqual({ x: 0, y: 0, width: 50, height: 50 });
  });

  it('the box around a multi-selection reaches the edge too', () => {
    let model = selecting(
      boxRecord('a', squareAt(530, 100, 12)),
      boxRecord('b', squareAt(558, 100, 12)),
    );
    model = run(model, [pointer('down', { x: 574, y: 116 }), pointer('move', { x: 630, y: 116 })]);
    expect(model.draft).toMatchObject({
      kind: 'group',
      current: { x: 530, y: 100, width: 70, height: 12 },
    });
  });
});

describe('a point that starts past the page’s edge stays there until the pointer moves it', () => {
  // A 20 px box whose left side starts 3 px past the page's left edge. Its
  // north-west handle is pressed on the page, above the box.
  const start: Rect = { x: -3, y: 100, width: 20, height: 20 };
  const overhanging = () => selecting(boxRecord('box', start));
  const press = { x: 2, y: 95 };

  it('the handle of the corner past the edge is taken on the page', () => {
    expect(hitAt(overhanging(), press)).toMatchObject({ kind: 'handle', handle: 'nw' });
  });

  it('dragged straight down, the box keeps its left side and its width', () => {
    const model = run(overhanging(), [pointer('down', press), pointer('move', { x: 2, y: 105 })]);
    expect(model.draft).toMatchObject({
      kind: 'handle',
      current: { box: { x: -3, y: 110, width: 20, height: 10 } },
    });
  });

  it('a cancelled gesture, replayed to its press point and released there, leaves the box as it was', () => {
    // How the edit tool cancels: every drag is measured from the press, so
    // the press point itself has to give the box back.
    const model = run(overhanging(), [
      pointer('down', press),
      pointer('move', { x: 40, y: 160 }),
      pointer('move', press),
      pointer('up', press),
    ]);
    expect(boxOf(model, 'box')).toEqual(start);
  });

  it('a press, a move that goes nowhere and a release change nothing', () => {
    const model = run(overhanging(), [
      pointer('down', press),
      pointer('move', press),
      pointer('up', press),
    ]);
    expect(boxOf(model, 'box')).toEqual(start);
  });

  it('dragged outward it goes no further out, and is not pulled in', () => {
    const model = run(overhanging(), [
      pointer('down', { x: 2, y: 125 }),
      pointer('move', { x: -40, y: 125 }),
      pointer('up', { x: -40, y: 125 }),
    ]);
    expect(boxOf(model, 'box')).toEqual(start);
  });

  it('dragged inward it comes onto the page by the travel', () => {
    const model = run(overhanging(), [
      pointer('down', { x: 2, y: 125 }),
      pointer('move', { x: 12, y: 125 }),
      pointer('up', { x: 12, y: 125 }),
    ]);
    expect(boxOf(model, 'box')).toEqual({ x: 7, y: 100, width: 10, height: 20 });
  });

  it('its side on the page still reaches the far edge', () => {
    const model = run(overhanging(), [
      pointer('down', { x: 21, y: 124 }),
      pointer('move', { x: 700, y: 124 }),
      pointer('up', { x: 700, y: 124 }),
    ]);
    expect(boxOf(model, 'box')).toEqual({ x: -3, y: 100, width: 603, height: 20 });
  });

  it('a line’s end past the edge is put back by a cancelled gesture too', () => {
    const line = recordOf({
      ...named('line', PAGE),
      page: PAGE,
      subtype: 'line',
      geometry: {
        kind: 'line',
        linePoints: { start: { x: -5, y: 200 }, end: { x: 80, y: 240 } },
        rotation: 0,
      } as Shape,
      style: STYLE,
      flags: DRAWN_FLAGS,
      source: 'vector',
    });
    const at = { x: 1, y: 201 };
    expect(hitAt(selecting(line), at)).toMatchObject({ kind: 'handle', handle: 'v0' });
    const model = run(selecting(line), [
      pointer('down', at),
      pointer('move', { x: 30, y: 260 }),
      pointer('move', at),
      pointer('up', at),
    ]);
    const shape = shapeOf(model.byId[named('line', PAGE).id]!.annotation);
    expect(shape.kind === 'line' && shape.linePoints).toEqual({
      start: { x: -5, y: 200 },
      end: { x: 80, y: 240 },
    });
  });

  it('the box around a multi-selection follows the same rule', () => {
    const pair = () =>
      selecting(
        boxRecord('a', { x: -3, y: 100, width: 12, height: 12 }),
        boxRecord('b', { x: 21, y: 100, width: 12, height: 12 }),
      );
    expect(hitAt(pair(), press)).toMatchObject({ kind: 'group-handle', handle: 'nw' });
    const dragged = run(pair(), [pointer('down', press), pointer('move', { x: 2, y: 99 })]);
    expect(dragged.draft).toMatchObject({
      kind: 'group',
      current: { x: -3, y: 104, width: 36, height: 8 },
    });
    const cancelled = run(dragged, [pointer('move', press), pointer('up', press)]);
    expect(boxOf(cancelled, 'a')).toEqual({ x: -3, y: 100, width: 12, height: 12 });
    expect(boxOf(cancelled, 'b')).toEqual({ x: 21, y: 100, width: 12, height: 12 });
  });
});

describe('the layout follows the box while it is resized', () => {
  it('a small box dragged past six handles shows all eight on its outline at once', () => {
    let model = selecting(boxRecord('box', squareAt(100, 100, 20)));
    model = run(model, [pointer('down', { x: 124, y: 124 }), pointer('move', { x: 144, y: 144 })]);
    expect(model.draft?.kind).toBe('handle');
    // 40 px: still small, its four corners outside it.
    expect(placesOf(model)).toEqual(outsideCorners(squareAt(100, 100, 40)));
    model = run(model, [pointer('move', { x: 204, y: 184 })]);
    const places = placesOf(model);
    expect(places).toHaveLength(8);
    expect(places[0]).toEqual({ x: 100, y: 100 });
    expect(places[4]).toEqual({ x: 200, y: 180 });
    model = run(model, [pointer('up', { x: 204, y: 184 })]);
    expect(boxOf(model, 'box')).toEqual({ x: 100, y: 100, width: 100, height: 80 });
    expect(placesOf(model)).toEqual(places);
  });

  it('a big box dragged under six handles loses its side handles at once: nothing covers it', () => {
    let model = selecting(boxRecord('box', { x: 100, y: 100, width: 100, height: 60 }));
    model = run(model, [pointer('down', { x: 200, y: 160 }), pointer('move', { x: 180, y: 150 })]);
    expect(placesOf(model)).toHaveLength(8);
    model = run(model, [pointer('move', { x: 120, y: 120 })]);
    const live = squareAt(100, 100, 20);
    expect(placesOf(model)).toEqual(outsideCorners(live));
    // The corner being dragged is still drawn, and marked as the one held.
    const held = handlesOf(chromeOf(model)).filter((handle) => handle.active);
    expect(held.map((handle) => handle.at)).toEqual([{ x: 124, y: 124 }]);
    model = run(model, [pointer('up', { x: 120, y: 120 })]);
    expect(placesOf(model)).toEqual(outsideCorners(live));
  });

  it('a side handle dragged until its box is small stays drawn, outside its side', () => {
    let model = selecting(boxRecord('box', { x: 100, y: 100, width: 100, height: 60 }));
    // The east handle, dragged left until the box is 20 px wide.
    model = run(model, [pointer('down', { x: 200, y: 130 }), pointer('move', { x: 120, y: 130 })]);
    const live = { x: 100, y: 100, width: 20, height: 60 };
    const drawn = handlesOf(chromeOf(model));
    expect(drawn.map((handle) => handle.at)).toEqual([...outsideCorners(live), { x: 124, y: 130 }]);
    expect(drawn.map((handle) => handle.active)).toEqual([false, false, false, false, true]);
    expect(drawn[4]!.role).toBe('side');
    // Released, the box shows its four corners only.
    model = run(model, [pointer('up', { x: 120, y: 130 })]);
    expect(placesOf(model)).toEqual(outsideCorners(live));
  });

  it('the drag itself never jumps when the layout changes: the corner keeps to the pointer’s travel', () => {
    let model = selecting(boxRecord('box', { x: 100, y: 100, width: 100, height: 60 }));
    model = run(model, [pointer('down', { x: 203, y: 162 })]);
    for (const x of [180, 150, 149, 148, 147, 130]) {
      model = run(model, [pointer('move', { x, y: 162 })]);
      const draft = model.draft;
      const box =
        draft?.kind === 'handle' && draft.current.kind === 'box' ? draft.current.box : null;
      expect(box).toEqual({ x: 100, y: 100, width: 100 + (x - 203), height: 60 });
    }
  });

  it('the draft holds where the press landed', () => {
    const model = run(selecting(boxRecord('box', squareAt(100, 100, 20))), [
      pointer('down', { x: 126, y: 125 }),
    ]);
    expect(model.draft).toMatchObject({ kind: 'handle', handle: 'se', start: { x: 126, y: 125 } });
  });
});

describe('the chrome lists exactly the handles the hit test accepts, where it accepts them', () => {
  const cases: [string, Rect, number][] = [
    ['a 6 px box', squareAt(300, 300, 6), 0],
    ['a 12 px box', squareAt(300, 300, 12), 0],
    ['a 20 px box', squareAt(300, 300, 20), 0],
    ['a 28 px box', squareAt(300, 300, 28), 0],
    ['a 40 px box', squareAt(300, 300, 40), 0],
    ['a 100 px box', squareAt(300, 300, 100), 0],
    ['a long thin box', { x: 300, y: 300, width: 200, height: 18 }, 0],
    ['a turned box', { x: 300, y: 300, width: 30, height: 20 }, 30],
    ['a box at the page’s edge', squareAt(0, 300, 20), 0],
    ['a box in the page’s corner', squareAt(580, 780, 20), 0],
  ];

  it.each(cases)('%s', (_name, box, rotation) => {
    const record = boxRecord('box', box, 'square', rotation);
    const model = selecting(record);
    const shape = shapeOf(record.annotation);
    const listed = geomHandles(shape, geomHandleLayout(shape, HANDLE, PAGE_BOX));
    const drawn = handlesOf(chromeOf(model));
    expect(drawn.map((handle) => handle.at)).toEqual(listed.map((handle) => handle.at));

    for (const chromeGeometry of [MOUSE, TOUCH]) {
      // Every point on the page around the box that takes a handle takes one
      // the chrome drew, the nearest of those whose zone holds the point.
      const found = new Set<string>();
      for (let x = box.x - 70; x <= box.x + box.width + 70; x += 3)
        for (let y = box.y - 70; y <= box.y + box.height + 70; y += 3) {
          if (x < 0 || y < 0 || x > 600 || y > 800) continue;
          const target = hitAt(model, { x, y }, chromeGeometry);
          if (target.kind !== 'handle') continue;
          found.add(target.handle);
          const taken = listed.find((handle) => handle.id === target.handle)!;
          expect(Math.abs(taken.at.x - x)).toBeLessThanOrEqual(chromeGeometry.handleTol);
          expect(Math.abs(taken.at.y - y)).toBeLessThanOrEqual(chromeGeometry.handleTol);
        }
      // No handle is taken that the chrome did not draw.
      expect([...found].every((id) => listed.some((handle) => handle.id === id))).toBe(true);
    }
    // Every handle the chrome drew is taken at its own place, unless the
    // page's corner holds it on the box's corner, where the box is its body.
    for (const handle of listed) {
      const target = hitAt(model, handle.at);
      const onBox =
        handle.at.x >= box.x &&
        handle.at.x <= box.x + box.width &&
        handle.at.y >= box.y &&
        handle.at.y <= box.y + box.height &&
        rotation === 0;
      if (geomHandleLayout(shape, HANDLE, PAGE_BOX).small && onBox) continue;
      expect(target).toMatchObject({ kind: 'handle', handle: handle.id });
    }
  });
});

describe('the rotate knob beside the corner handles of a 12 px box', () => {
  const box = squareAt(300, 300, 12);
  const model = selecting(boxRecord('box', box));

  it('the knob hangs off the box’s own top edge, not off the handles', () => {
    expect(selectionKnob(model, PAGE, PAGE_BOX, MOUSE.knobOffset)).toEqual({
      at: { x: 306, y: 268 },
      from: { x: 306, y: 300 },
    });
  });

  it('with a mouse their zones do not meet, and each is grabbed', () => {
    expect(hitAt(model, { x: 306, y: 268 }).kind).toBe('rotate');
    // The knob's zone ends 20 px above the box; the handles' starts 16 px above it.
    expect(hitAt(model, { x: 300, y: 280 }).kind).toBe('rotate');
    expect(hitAt(model, { x: 300, y: 282 }).kind).toBe('empty');
    expect(hitAt(model, { x: 300, y: 284 })).toMatchObject({ kind: 'handle', handle: 'nw' });
    for (const at of outsideCorners(box)) expect(hitAt(model, at).kind).toBe('handle');
  });

  it('with a finger their zones meet, and the nearer of the knob and a handle takes the press', () => {
    expect(hitAt(model, { x: 306, y: 268 }, TOUCH).kind).toBe('rotate');
    // In both zones: 10 px from the knob, 19 from the north-west handle.
    expect(hitAt(model, { x: 303, y: 278 }, TOUCH).kind).toBe('rotate');
    // In both zones: 18 px from the knob, 12 from the north-west handle.
    expect(hitAt(model, { x: 300, y: 285 }, TOUCH)).toMatchObject({ kind: 'handle', handle: 'nw' });
    for (const at of outsideCorners(box)) {
      expect(hitAt(model, at, TOUCH).kind).toBe('handle');
    }
    expect(hitAt(model, { x: 296, y: 293 }, TOUCH)).toMatchObject({ kind: 'handle', handle: 'nw' });
  });

  it('at every turn and size a finger on a handle’s middle takes that handle, and on the knob’s the knob', () => {
    for (const side of [8, 12, 18, 24, 36, 47, 100]) {
      for (let degrees = 0; degrees < 360; degrees += 5) {
        const turned = selecting(boxRecord('box', squareAt(300, 300, side), 'square', degrees));
        const shape = shapeOf(turned.byId[named('box', PAGE).id]!.annotation);
        for (const handle of geomHandles(shape, geomHandleLayout(shape, HANDLE, PAGE_BOX))) {
          expect(hitAt(turned, handle.at, TOUCH)).toMatchObject({
            kind: 'handle',
            handle: handle.id,
          });
        }
        const knob = selectionKnob(turned, PAGE, PAGE_BOX, TOUCH.knobOffset)!;
        expect(hitAt(turned, knob.at, TOUCH).kind).toBe('rotate');
      }
    }
  });

  it('on a big box a finger between the knob and the top handle takes the nearer, the knob when as near', () => {
    // The top handle is at (300, 300), the knob 32 px above it.
    const big = selecting(boxRecord('box', { x: 250, y: 300, width: 100, height: 100 }));
    expect(hitAt(big, { x: 300, y: 283 }, TOUCH).kind).toBe('rotate');
    expect(hitAt(big, { x: 300, y: 284 }, TOUCH).kind).toBe('rotate');
    expect(hitAt(big, { x: 300, y: 285 }, TOUCH)).toMatchObject({ kind: 'handle', handle: 'n' });
    // With a mouse their zones are 8 px apart.
    expect(hitAt(big, { x: 300, y: 280 }).kind).toBe('rotate');
    expect(hitAt(big, { x: 300, y: 284 }).kind).toBe('empty');
    expect(hitAt(big, { x: 300, y: 288 })).toMatchObject({ kind: 'handle', handle: 'n' });
  });

  it('the box around a multi-selection weighs its knob against its handles the same way', () => {
    // Two 6 px squares: their union is 20 by 6, its knob 32 px above its top.
    const pair = selecting(
      boxRecord('a', squareAt(300, 300, 6)),
      boxRecord('b', squareAt(314, 300, 6)),
    );
    const knob = selectionKnob(pair, PAGE, PAGE_BOX, TOUCH.knobOffset)!;
    expect(knob.at).toEqual({ x: 310, y: 268 });
    expect(hitAt(pair, knob.at, TOUCH).kind).toBe('rotate');
    for (const at of outsideCorners({ x: 300, y: 300, width: 20, height: 6 }).slice(0, 2)) {
      // A top handle's middle is 14 px across and 28 px down from the knob: outside its zone.
      expect(hitAt(pair, at, TOUCH).kind).toBe('group-handle');
    }
    // In both zones: 10 px from the knob, 20 from the north-west handle.
    expect(hitAt(pair, { x: 307, y: 278 }, TOUCH).kind).toBe('rotate');
    // In both zones: 21 px from the knob, 9 from the north-west handle.
    expect(hitAt(pair, { x: 303, y: 288 }, TOUCH)).toMatchObject({
      kind: 'group-handle',
      handle: 'nw',
    });
  });
});

describe('the box around a multi-selection follows the same rule', () => {
  const pair = () =>
    selecting(boxRecord('a', squareAt(100, 100, 12)), boxRecord('b', squareAt(124, 100, 12)));
  // Their union is 36 × 12.
  const union = { x: 100, y: 100, width: 36, height: 12 };

  it('small, it shows four corner handles outside it', () => {
    expect(placesOf(pair())).toEqual(outsideCorners(union));
  });

  it('its inside moves the selection, its outside handles resize it', () => {
    const model = pair();
    // The gap between the two members: inside the union, no member under the point.
    expect(hitAt(model, { x: 118, y: 106 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(model, { x: 106, y: 106 })).toMatchObject({ kind: 'annot' });
    expect(hitAt(model, { x: 140, y: 116 })).toMatchObject({ kind: 'group-handle', handle: 'se' });
    expect(hitAt(model, { x: 96, y: 96 })).toMatchObject({ kind: 'group-handle', handle: 'nw' });
  });

  it('a press off a handle resizes it by the travel, and its layout follows it as it grows', () => {
    let model = pair();
    model = run(model, [pointer('down', { x: 143, y: 118 }), pointer('move', { x: 179, y: 130 })]);
    expect(model.draft).toMatchObject({
      kind: 'group',
      start: { x: 143, y: 118 },
      current: { x: 100, y: 100, width: 72, height: 24 },
    });
    // Twice as big now: 24 px tall, so still small, four handles outside it.
    expect(placesOf(model)).toEqual(outsideCorners({ x: 100, y: 100, width: 72, height: 24 }));
    // Four times as big, 48 px tall: all eight on its outline, while still dragged.
    model = run(model, [pointer('move', { x: 251, y: 154 })]);
    const places = placesOf(model);
    expect(places).toHaveLength(8);
    expect(places[4]).toEqual({ x: 244, y: 148 });
    model = run(model, [pointer('up', { x: 251, y: 154 })]);
    expect(boxOf(model, 'b')).toEqual({ x: 196, y: 100, width: 48, height: 48 });
  });

  it('big, it keeps all eight on its outline', () => {
    const model = selecting(
      boxRecord('a', squareAt(100, 100, 60)),
      boxRecord('b', squareAt(200, 100, 60)),
    );
    const places = placesOf(model);
    expect(places).toHaveLength(8);
    expect(places[0]).toEqual({ x: 100, y: 100 });
    expect(hitAt(model, { x: 100, y: 100 })).toMatchObject({ kind: 'group-handle', handle: 'nw' });
  });
});

describe('a caller that states no handle size keeps every handle on the outline', () => {
  const box = squareAt(100, 100, 20);
  const model = selecting(boxRecord('box', box));

  it('the chrome shows all eight handles on a small box’s outline', () => {
    const places = handlesOf(chrome(model, PAGE, PAGE_BOX, 32)).map((handle) => handle.at);
    expect(places).toHaveLength(8);
    expect(places[0]).toEqual({ x: 100, y: 100 });
    expect(handlesOf(chrome(model, PAGE))).toHaveLength(8);
  });

  it('the hit test takes a handle anywhere on it, the nearest one', () => {
    expect(hitAt(model, { x: 110, y: 110 }, NO_HANDLE_SIZE).kind).toBe('handle');
    expect(hitAt(model, { x: 118, y: 118 }, NO_HANDLE_SIZE)).toMatchObject({
      kind: 'handle',
      handle: 'se',
    });
    // The fallback geometry grabs within 6: inside the box, near its corner.
    expect(hitAt(model, { x: 104, y: 104 }, DEFAULT_CHROME_GEOMETRY)).toMatchObject({
      kind: 'handle',
      handle: 'nw',
    });
  });

  it('a draft without the press point takes the handle to the pointer', () => {
    const base = shapeOf(model.byId[model.order[0]!]!.annotation);
    const held: Model = {
      ...model,
      draft: { kind: 'handle', id: model.order[0]!, handle: 'se', base, current: base },
    };
    const moved = run(held, [pointer('move', { x: 133, y: 131 }, NO_HANDLE_SIZE)]);
    expect(moved.draft).toMatchObject({
      current: { box: { x: 100, y: 100, width: 33, height: 31 } },
    });
  });
});
