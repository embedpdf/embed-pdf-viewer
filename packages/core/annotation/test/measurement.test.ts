import { measureFromKnownLength, toPageRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it } from 'vitest';

import { recordOf, type RecordInput, step, withoutLabel, STYLE } from './support';
import { DRAWN_FLAGS } from '../src/flags';
import { DEFAULT_CHROME_GEOMETRY } from '../src/geometry';
import { hitTest } from '../src/hit';
import {
  type DistanceAppearance,
  distanceCaptionAt,
  distanceLabel,
  distanceLayout,
  distancePainted,
  distanceScene,
  measurementOf,
  moveDistanceCaption,
} from '../src/measurement';
import { paintedNear } from '../src/painted';
import { shapeOf } from '../src/record';
import type { LineShape } from '../src/shapes/points';
import type { Shape, Model, Message } from '../src/types';
import { initialModel } from '../src/update';
import { pageItems, chrome } from '../src/view';
const PAGE = toPageRef(1);
const geom: LineShape = {
  kind: 'line',
  linePoints: { start: { x: 40, y: 100 }, end: { x: 240, y: 100 } },
  lineEndings: { start: 'closed-arrow', end: 'closed-arrow' },
  rotation: 0,
};
const measure: DistanceAppearance = {
  intent: 'line-dimension',
  measure: measureFromKnownLength(100, { value: 2, unit: 'm' }),
  captionEnabled: true,
  captionPosition: 'inline',
  captionOffset: null,
  leader: { length: 12, extension: 5 },
  contents: 'stored',
};
const distance: RecordInput = {
  id: 'a',
  ref: null,
  page: toPageRef(1),
  subtype: 'line',
  geometry: geom,
  measure,
  style: STYLE,
  source: 'baked',
  flags: DRAWN_FLAGS,
};
const record = recordOf(distance);
const model = (): Model => ({
  ...initialModel,
  byId: { a: record },
  order: ['a'],
  selected: ['a'],
});
const pointer = (phase: 'down' | 'move' | 'up', point: { x: number; y: number }): Message => ({
  type: 'editPointer',
  phase,
  in: { page: toPageRef(1), point, shift: false },
});
describe('distance gestures and captions', () => {
  it('derives live labels and preserves foreign stored contents', () => {
    expect(distanceLabel(geom, measure)).toBe('4.00 m');
    expect(distanceLabel(geom, { ...measure, measure: { subtype: 'geospatial' } })).toBe('stored');
    expect(
      distanceScene(geom, measure, STYLE).some(
        (node) => node.kind === 'text' && node.text === '4.00 m',
      ),
    ).toBe(true);
  });
  it('drags captions in PDF line axes without touching geometry, and can cancel', () => {
    let state = model();
    const at = distanceCaptionAt(geom, measure, STYLE.strokeWidth)!;
    expect(at).toEqual({ x: 140, y: 88 });
    expect(hitTest(state, PAGE, at, DEFAULT_CHROME_GEOMETRY, 6)).toMatchObject({
      kind: 'handle',
      handle: 'caption',
    });
    state = step(state, pointer('down', at))[0];
    state = step(state, pointer('move', { x: at.x + 20, y: at.y - 30 }))[0];
    expect(pageItems(state, PAGE)[0].source).toBe('vector');
    expect((pageItems(state, PAGE)[0].measure as DistanceAppearance).captionOffset).toEqual({
      along: 20,
      perpendicular: 30,
    });
    const handles = chrome(state, PAGE).filter((node) => node.kind === 'handle');
    expect(handles).toHaveLength(4);
    expect(handles.some((node) => node.at.x === at.x + 20 && node.at.y === at.y - 30)).toBe(false);
    expect(step(state, { type: 'cancel' })[0].byId.a).toBe(record);
    const [committed, effects] = step(state, pointer('up', at));
    expect(shapeOf(committed.byId.a.annotation)).toEqual(geom);
    // Only the caption is written, not the measured points.
    expect(effects).toEqual([
      {
        type: 'patch',
        id: 'a',
        patch: { subtype: 'line', captionOffset: { along: 20, perpendicular: 30 } },
      },
    ]);
  });
  it('keeps directed offset signs for a reversed diagonal', () => {
    const geometry: Shape = {
      kind: 'line',
      linePoints: { start: { x: 100, y: 100 }, end: { x: 0, y: 0 } },
      rotation: 0,
    };
    const moved = moveDistanceCaption(geometry, measure, { x: -10, y: 0 });
    expect(moved.captionOffset?.along).toBeCloseTo(Math.sqrt(50));
    expect(moved.captionOffset?.perpendicular).toBeCloseTo(Math.sqrt(50));
  });
  it('captures the original tool without inserting an annotation', () => {
    let model = initialModel;
    const message = (phase: 'down' | 'move' | 'up', x: number): Message => ({
      type: 'createPointer',
      phase,
      subtype: 'line',
      capture: 'calibrate',
      in: { page: toPageRef(1), point: { x, y: 20 }, shift: false },
    });
    model = step(model, message('down', 10))[0];
    model = step(model, message('move', 150))[0];
    const [next, effects] = step(model, {
      ...message('up', 150),
      capture: 'another-tool',
    } as Message);
    expect(next.order).toEqual([]);
    expect(next.draft).toBeNull();
    expect(effects).toMatchObject([{ type: 'captured', tool: 'calibrate', page: toPageRef(1) }]);
  });
  it('hides caption handles on locked records', () => {
    const state = model();
    state.byId = { a: recordOf({ ...distance, flags: { ...DRAWN_FLAGS, locked: true } }) };
    expect(chrome(state, PAGE).some((node) => node.kind === 'handle')).toBe(false);
  });

  it('places the dimension line after releasing the measured endpoints', () => {
    let state = initialModel;
    const create = (phase: 'down' | 'move' | 'up', x: number, y: number): Message => ({
      type: 'createPointer',
      phase,
      subtype: 'line',
      measure,
      in: { page: toPageRef(1), point: { x, y }, shift: false },
    });

    state = step(state, create('down', 40, 100))[0];
    state = step(state, create('move', 240, 100))[0];
    const [released, releaseEffects] = step(state, create('up', 240, 100));
    expect(released.draft).toMatchObject({ kind: 'create-distance', step: 'offset' });
    expect(released.order).toEqual([]);
    expect(releaseEffects).toEqual([]);

    state = step(released, create('move', 190, 160))[0];
    const preview = pageItems(state, PAGE)[0];
    expect(preview.geometry).toMatchObject({
      linePoints: { start: { x: 40, y: 100 }, end: { x: 240, y: 100 } },
    });
    expect((preview.measure as DistanceAppearance).leader?.length).toBe(-60);
    expect(distanceLabel(preview.geometry, preview.measure as DistanceAppearance)).toBe('4.00 m');
    expect(step(state, { type: 'cancel' })[0].order).toEqual([]);

    const [committed, effects] = step(state, create('down', 190, 160));
    expect(committed.order).toHaveLength(1);
    expect(committed.draft).toBeNull();
    expect(effects).toEqual([
      {
        type: 'create',
        id: committed.order[0],
        draft: expect.objectContaining({
          subtype: 'line',
          intent: 'line-dimension',
          subject: 'Distance',
          leader: expect.objectContaining({ length: -60 }),
        }),
      },
    ]);
    expect(step(committed, create('up', 190, 160))[1]).toEqual([]);
  });

  it('keeps offset placement on its home page and discards a click without a length', () => {
    const message = (phase: 'down' | 'move' | 'up', x: number, pageObjectNumber = 1): Message => ({
      type: 'createPointer',
      phase,
      subtype: 'line',
      measure,
      in: { page: toPageRef(pageObjectNumber), point: { x, y: 100 }, shift: false },
    });
    let state = step(initialModel, message('down', 40))[0];
    expect(step(state, message('up', 40))[0].draft).toBeNull();

    state = step(state, message('up', 240))[0];
    expect(step(state, message('down', 180, 2))[0]).toBe(state);
    expect(step(state, message('move', 180, 2))[0]).toBe(state);
  });

  it.each(['leader-start', 'leader-end'])(
    'edits %s without changing the measured points',
    (handle) => {
      let state = model();
      const point = { x: handle === 'leader-start' ? 40 : 240, y: 88 };
      expect(hitTest(state, PAGE, point, DEFAULT_CHROME_GEOMETRY, 6)).toMatchObject({ handle });

      state = step(state, pointer('down', point))[0];
      state = step(state, pointer('move', { x: point.x + 35, y: 160 }))[0];
      expect((pageItems(state, PAGE)[0].measure as DistanceAppearance).leader?.length).toBe(-60);
      expect(pageItems(state, PAGE)[0].geometry).toEqual(geom);
      expect(step(state, { type: 'cancel' })[0].byId.a).toBe(record);

      const [committed, effects] = step(state, pointer('up', point));
      expect(
        (measurementOf(committed.byId.a.annotation) as DistanceAppearance).leader?.length,
      ).toBe(-60);
      expect(shapeOf(committed.byId.a.annotation)).toEqual(geom);
      // Only the leader is written, not the measured points.
      expect(effects).toEqual([
        {
          type: 'patch',
          id: 'a',
          patch: {
            subtype: 'line',
            leader: (measurementOf(committed.byId.a.annotation) as DistanceAppearance).leader,
          },
        },
      ]);
    },
  );

  it('drags the measured endpoint independently of leader and caption offsets', () => {
    let state = model();
    state = step(state, pointer('down', { x: 40, y: 100 }))[0];
    state = step(state, pointer('move', { x: 100, y: 100 }))[0];
    const [committed, effects] = step(state, pointer('up', { x: 100, y: 100 }));
    expect(shapeOf(committed.byId.a.annotation)).toMatchObject({
      linePoints: { start: { x: 100, y: 100 }, end: { x: 240, y: 100 } },
    });
    expect(withoutLabel(measurementOf(committed.byId.a.annotation))).toEqual(withoutLabel(measure));
    // The write carries the points, never the label: the label is the
    // engine's, worked out from the new points, and the record shows it.
    expect(effects).toEqual([
      {
        type: 'patch',
        id: 'a',
        patch: {
          subtype: 'line',
          linePoints: { start: { x: 100, y: 100 }, end: { x: 240, y: 100 } },
        },
      },
    ]);
    expect(measurementOf(committed.byId.a.annotation)?.contents).toBe('2.80 m');
    expect(distanceLabel(shapeOf(committed.byId.a.annotation), measure)).toBe('2.80 m');
  });

  it('encloses leaders, displaced captions, connectors and handles in the selection', () => {
    const state = model();
    state.byId = {
      a: recordOf({
        ...distance,
        measure: {
          ...measure,
          captionEnabled: true,
          captionOffset: { along: 170, perpendicular: -90 },
        },
      }),
    };
    const layout = distanceLayout(
      geom,
      measurementOf(state.byId.a.annotation) as DistanceAppearance,
      1,
    )!;
    const nodes = chrome(state, PAGE);
    const outline = nodes.find((node) => node.kind === 'outline')!;
    expect(outline.kind).toBe('outline');
    if (outline.kind !== 'outline') return;

    const points = [geom.linePoints.start, geom.linePoints.end, ...layout.caption!.bounds];
    for (const node of nodes) {
      if (node.kind === 'handle') points.push(node.at);
    }
    for (const point of points) {
      expect(point.x).toBeGreaterThan(outline.rect.x);
      expect(point.x).toBeLessThan(outline.rect.x + outline.rect.width);
      expect(point.y).toBeGreaterThan(outline.rect.y);
      expect(point.y).toBeLessThan(outline.rect.y + outline.rect.height);
    }
    expect(layout.captionConnector).toHaveLength(2);
    expect(paintedNear(distancePainted(layout, 1), { x: 40, y: 94 }, 1)).toBe(true);
  });

  it('lifts a wide inline caption without moving the arrows or breaking the shaft', () => {
    const line: LineShape = {
      ...geom,
      linePoints: { start: { x: 0, y: 0 }, end: { x: 49.7457, y: 0 } },
    };
    const appearance = { ...measure, measure: null, leader: null, contents: '1 m' };
    const narrow = distanceLayout(line, appearance, 1)!;
    expect(narrow.arrowPlacement).toBe('inside');
    expect(narrow.caption!.center.y).toBe(0);
    expect(narrow.dimensionSegments).toHaveLength(2);

    const wider = { ...appearance, contents: '1.00 m' };
    const wide = distanceLayout(line, wider, 1)!;
    expect(wide.arrowPlacement).toBe('inside');
    expect(wide.caption!.center.y).toBe(-6.5);
    expect(wide.dimensionSegments).toEqual([
      { from: line.linePoints.start, to: line.linePoints.end },
    ]);

    const top = distanceLayout(line, { ...wider, captionPosition: 'top' }, 1)!;
    expect(top.arrowPlacement).toBe('inside');
    expect(top.caption!.center).toEqual(wide.caption!.center);
  });

  it('uses outside stubs only when the arrowheads cannot fit', () => {
    const appearance = {
      ...measure,
      leader: { length: -15, extension: 5 },
    };
    const short: LineShape = {
      ...geom,
      linePoints: { start: { x: 0, y: 0 }, end: { x: 23, y: 0 } },
    };
    const layout = distanceLayout(short, appearance, 1)!;
    expect(layout.arrowPlacement).toBe('outside');
    expect(layout.dimensionSegments).toEqual([
      { from: { x: -20, y: 15 }, to: { x: 0, y: 15 } },
      { from: { x: 23, y: 15 }, to: { x: 43, y: 15 } },
    ]);
    expect(layout.caption!.center.y).toBe(26.5);
    expect(paintedNear(distancePainted(layout, 1), { x: 12, y: 15 }, 1)).toBe(false);

    const exact: LineShape = {
      ...short,
      linePoints: { ...short.linePoints, end: { x: 24, y: 0 } },
    };
    expect(distanceLayout(exact, appearance, 1)!.arrowPlacement).toBe('inside');
    expect(distanceLayout(exact, appearance, 2)!.arrowPlacement).toBe('outside');
  });

  it('hit-tests the rotated caption rectangle rather than a circle around it', () => {
    const diagonal: Shape = {
      kind: 'line',
      linePoints: { start: { x: 50, y: 50 }, end: { x: 250, y: 250 } },
      rotation: 0,
    };
    const appearance = {
      ...measure,
      captionEnabled: true,
      captionOffset: { along: 0, perpendicular: 80 },
    };
    const state = model();
    state.byId = { a: recordOf({ ...distance, geometry: diagonal, measure: appearance }) };
    const layout = distanceLayout(diagonal, appearance, 1)!;
    const caption = layout.caption!;
    const nearText = {
      x: caption.center.x + caption.along.x * (caption.width / 2 - 1),
      y: caption.center.y + caption.along.y * (caption.width / 2 - 1),
    };
    expect(hitTest(state, PAGE, nearText, DEFAULT_CHROME_GEOMETRY, 6)).toMatchObject({
      handle: 'caption',
    });
    const awayFromText = {
      x: caption.center.x + caption.normal.x * 12,
      y: caption.center.y + caption.normal.y * 12,
    };
    expect(hitTest(state, PAGE, awayFromText, DEFAULT_CHROME_GEOMETRY, 6).kind).not.toBe('handle');
  });

  it('selects the nearest handle when the endpoint and leader hit areas overlap', () => {
    const state = model();
    const chromeGeometry = { ...DEFAULT_CHROME_GEOMETRY, handleTol: 16 };
    expect(hitTest(state, PAGE, { x: 240, y: 88 }, chromeGeometry, 6)).toMatchObject({
      handle: 'leader-end',
    });
    expect(hitTest(state, PAGE, { x: 240, y: 100 }, chromeGeometry, 6)).toMatchObject({
      handle: 'v1',
    });
  });

  it('keeps the rotate knob clear of the caption when the dimension line moves above the endpoints', () => {
    const state = model();
    state.byId = { a: recordOf({ ...distance, measure: { ...measure, leader: { length: 36 } } }) };
    expect(hitTest(state, PAGE, { x: 140, y: 64 }, DEFAULT_CHROME_GEOMETRY, 6)).toMatchObject({
      handle: 'caption',
    });
    const knob = chrome(state, PAGE).find((node) => node.kind === 'rotate-knob');
    expect(knob).toBeDefined();
    if (knob?.kind === 'rotate-knob') {
      expect(hitTest(state, PAGE, knob.at, DEFAULT_CHROME_GEOMETRY, 6).kind).toBe('rotate');
    }
  });
});
