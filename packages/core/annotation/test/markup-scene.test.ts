import { quadFromRect } from '@embedpdf/core-geometry';
import { toPageRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it } from 'vitest';

import { step } from './support';
import { placed } from '../src/frame';
import { DEFAULT_CHROME_GEOMETRY, selectionBounds } from '../src/geometry';
import { hitTest } from '../src/hit';
import { annotationOfNew } from '../src/record';
import { markupDrawnBounds, scene } from '../src/scene';
import type { Quad, RenderItem, Shape, Style } from '../src/types';
import { initialModel } from '../src/update';
import { chrome, pageItems, selectedItems, selectionBoundsOnPage } from '../src/view';

const PAGE = toPageRef(1);

const STYLE: Style = {
  color: '#ef4444',
  interiorColor: null,
  strokeWidth: 0,
  opacity: 1,
  blendMode: 'normal',
  borderStyle: 'solid',
  dashArray: null,
  cloudyIntensity: null,
};

const renderItem = (subtype: string, quads: Quad[]): RenderItem => {
  const geometry: Shape = { kind: 'quads', quadPoints: quads };
  const box = markupDrawnBounds(subtype, quads) ?? { x: 0, y: 0, width: 0, height: 0 };
  return placed({
    id: 'markup:1',
    ref: null,
    subtype,
    geometry,
    box,
    style: STYLE,
    source: 'vector',
    selected: false,
  });
};

describe('markupScene & markupDrawnBounds for underline and squiggly', () => {
  it('places upright underline outside the quad bottom edge while keeping selectionBounds on the quad', () => {
    const quad = quadFromRect({ x: 20, y: 100, width: 100, height: 20 });
    const lw = 20 * 0.06; // 1.2

    const nodes = scene(renderItem('underline', [quad]));
    expect(nodes).toHaveLength(1);
    expect(nodes[0]).toMatchObject({
      kind: 'line',
      a: { x: 20, y: 120 + lw },
      b: { x: 120, y: 120 + lw },
      paint: { stroke: '#ef4444', width: lw },
    });
    // Top ink edge sits 0.5 * lw below quad.lowerLeft.y.
    if (nodes[0]!.kind === 'line') {
      expect(nodes[0]!.a.y - lw / 2).toBeCloseTo(quad.lowerLeft.y + lw / 2, 6);
    }

    const bounds = markupDrawnBounds('underline', [quad])!;
    expect(bounds.x).toBeCloseTo(20, 6);
    expect(bounds.y).toBeCloseTo(100, 6);
    expect(bounds.width).toBeCloseTo(100, 6);
    expect(bounds.height).toBeCloseTo(20 + 1.5 * lw, 6);

    expect(selectionBounds({ kind: 'quads', quadPoints: [quad] }, STYLE)).toEqual({
      x: 20,
      y: 100,
      width: 100,
      height: 20,
    });

    const created = annotationOfNew(
      { subtype: 'underline', quadPoints: [quad] },
      { ref: { kind: 'objectNumber', page: PAGE, objectNumber: 1 } },
    );
    expect(created.rect.y).toBeCloseTo(bounds.y, 6);
    expect(created.rect.height).toBeCloseTo(bounds.height, 6);
  });

  it('places upright squiggly outside the quad bottom edge with peaks aligned to underline top edge', () => {
    const quad = quadFromRect({ x: 20, y: 100, width: 100, height: 20 });
    const lw = 20 * 0.06; // 1.2
    const amp = 20 * 0.08; // 1.6
    const half = amp * 1.5; // 2.4
    const capAlong = (lw / 2) * (amp / Math.hypot(amp, half / 2));

    const nodes = scene(renderItem('squiggly', [quad]));
    expect(nodes).toHaveLength(1);
    expect(nodes[0]!.kind).toBe('path');
    if (nodes[0]!.kind === 'path') {
      // M 20 122 Q 21.2 120.4 22.4 122 T ...
      expect(nodes[0]!.d.startsWith('M 20 122 Q 21.2 120.4 22.4 122 T ')).toBe(true);
    }

    const bounds = markupDrawnBounds('squiggly', [quad])!;
    expect(bounds.x).toBeCloseTo(20 - capAlong, 6);
    expect(bounds.y).toBeCloseTo(100, 6);
    expect(bounds.x + bounds.width).toBeCloseTo(120, 6);
    expect(bounds.y + bounds.height).toBeCloseTo(120 + lw + amp + lw / 2, 6);

    // Single-segment short baseline stays symmetric around start without valley overhang.
    const shortQuad = quadFromRect({ x: 20, y: 100, width: 2, height: 20 });
    const shortBounds = markupDrawnBounds('squiggly', [shortQuad])!;
    expect(shortBounds.y + shortBounds.height).toBeCloseTo(120 + lw + 0.5 * amp + lw / 2, 6);
  });

  it('offsets rotated 90-deg CCW underline and squiggly outward along the true normal', () => {
    // Baseline runs upward (y: 120 -> 20); outward normal points right (+x).
    const rotatedQuad: Quad = {
      upperLeft: { x: 80, y: 120 },
      upperRight: { x: 80, y: 20 },
      lowerLeft: { x: 100, y: 120 },
      lowerRight: { x: 100, y: 20 },
    };
    const lw = 1.2;
    const amp = 1.6;

    const underlineNodes = scene(renderItem('underline', [rotatedQuad]));
    expect(underlineNodes[0]).toMatchObject({
      kind: 'line',
      a: { x: 100 + lw, y: 120 },
      b: { x: 100 + lw, y: 20 },
    });
    const underlineBounds = markupDrawnBounds('underline', [rotatedQuad])!;
    expect(underlineBounds.x).toBeCloseTo(80, 6);
    expect(underlineBounds.x + underlineBounds.width).toBeCloseTo(100 + 1.5 * lw, 6);

    const squigglyNodes = scene(renderItem('squiggly', [rotatedQuad]));
    expect(squigglyNodes[0]!.kind).toBe('path');
    if (squigglyNodes[0]!.kind === 'path') {
      expect(squigglyNodes[0]!.d.startsWith('M 102 120 Q 100.4 118.8 102 117.6 T ')).toBe(true);
    }
    const squigglyBounds = markupDrawnBounds('squiggly', [rotatedQuad])!;
    expect(squigglyBounds.x).toBeCloseTo(80, 6);
    expect(squigglyBounds.x + squigglyBounds.width).toBeCloseTo(100 + lw + amp + lw / 2, 6);
  });

  it('handles multi-line quads and skips degenerate zero-area quads cleanly', () => {
    const line1 = quadFromRect({ x: 20, y: 100, width: 100, height: 20 });
    const degenerate = quadFromRect({ x: 20, y: 130, width: 0, height: 20 });
    const line2 = quadFromRect({ x: 20, y: 140, width: 60, height: 20 });

    const nodes = scene(renderItem('underline', [line1, degenerate, line2]));
    expect(nodes).toHaveLength(2);

    const bounds = markupDrawnBounds('underline', [line1, degenerate, line2])!;
    expect(bounds.y + bounds.height).toBeCloseTo(160 + 1.5 * 1.2, 6);
    expect(markupDrawnBounds('highlight', [line1])).toBeNull();
    expect(markupDrawnBounds('underline', [])).toBeNull();
  });

  it('uses markupDrawnBounds in pageItems and selectedItems for underline', () => {
    const quad = quadFromRect({ x: 40, y: 200, width: 90, height: 20 });
    const [selectedModel] = step(initialModel, {
      type: 'createMarkup',
      subtype: 'underline',
      page: PAGE,
      quads: [quad],
    });

    const expectedBox = markupDrawnBounds('underline', [quad])!;
    const pageList = pageItems(selectedModel, PAGE);
    const selList = selectedItems(selectedModel);
    expect(pageList[0]!.box).toEqual(expectedBox);
    expect(selList[0]!.box).toEqual(expectedBox);
  });

  it('includes outer underline and squiggly strokes in chrome(), selectionBoundsOnPage(), and hitTest()', () => {
    const quad = quadFromRect({ x: 40, y: 200, width: 90, height: 20 });
    const lw = 20 * 0.06; // 1.2
    const amp = 20 * 0.08; // 1.6

    const [underlineModel] = step(initialModel, {
      type: 'createMarkup',
      subtype: 'underline',
      page: PAGE,
      quads: [quad],
    });
    const expectedUnderlineBox = markupDrawnBounds('underline', [quad])!;
    expect(selectionBoundsOnPage(underlineModel, PAGE)).toEqual(expectedUnderlineBox);
    expect(chrome(underlineModel, PAGE)).toContainEqual({
      kind: 'outline',
      rect: expectedUnderlineBox,
    });
    // A pointer landing directly on the outer underline centerline below the quad hits even at tight zoom margin.
    expect(
      hitTest(underlineModel, PAGE, { x: 85, y: 220 + lw }, DEFAULT_CHROME_GEOMETRY, 0.1),
    ).toMatchObject({ kind: 'annot' });

    const [squigglyModel] = step(initialModel, {
      type: 'createMarkup',
      subtype: 'squiggly',
      page: PAGE,
      quads: [quad],
    });
    const expectedSquigglyBox = markupDrawnBounds('squiggly', [quad])!;
    expect(selectionBoundsOnPage(squigglyModel, PAGE)).toEqual(expectedSquigglyBox);
    expect(chrome(squigglyModel, PAGE)).toContainEqual({
      kind: 'outline',
      rect: expectedSquigglyBox,
    });
    expect(
      hitTest(squigglyModel, PAGE, { x: 85, y: 220 + lw + amp }, DEFAULT_CHROME_GEOMETRY, 0.1),
    ).toMatchObject({ kind: 'annot' });

    for (const subtype of ['highlight', 'strikeout'] as const) {
      const [otherModel] = step(initialModel, {
        type: 'createMarkup',
        subtype,
        page: PAGE,
        quads: [quad],
      });
      const expectedQuadBounds = selectionBounds({ kind: 'quads', quadPoints: [quad] }, STYLE);
      expect(selectionBoundsOnPage(otherModel, PAGE)).toEqual(expectedQuadBounds);
      expect(chrome(otherModel, PAGE)).toContainEqual({
        kind: 'outline',
        rect: expectedQuadBounds,
      });
    }
  });
});
