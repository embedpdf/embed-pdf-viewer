/**
 * A render item says how it blends with the page, whatever it is: a made annotation, a tool's
 * ghost, or a drawing in progress. A painter puts that blend on the item's frame, since a frame
 * can group what is drawn in it (a turned one, one raised above the form's fields) and a blend
 * inside a group stops at the group.
 */
import { toPageRef } from '@embedpdf/engine-core/runtime';
import { describe, expect, it } from 'vitest';

import { step } from './support';
import { scene } from '../src/scene';
import type { Message, Model, RenderItem } from '../src/types';
import { initialModel } from '../src/update';
import { pageItems } from '../src/view';

const PAGE = toPageRef(1);

const run = (model: Model, messages: readonly Message[]): Model =>
  messages.reduce((acc, message) => step(acc, message)[0], model);

/** The tool's defaults say it multiplies, as a highlighter's do. */
const multiplying = (preset: string): Message => ({
  type: 'setDefaults',
  preset,
  patch: { color: '#ffcd45', blendMode: 'multiply' },
});

/** What isn't made yet on the page: the drawing in progress, or the markup being selected. */
const unmade = (model: Model): RenderItem[] =>
  pageItems(model, PAGE).filter((item) => item.source === 'draft');

/** The blends the item's own shapes are painted with. */
const shapeBlends = (item: RenderItem): unknown[] =>
  scene(item).flatMap((node) => ('paint' in node ? [node.paint.blend] : []));

describe('how a drawing in progress blends with the page', () => {
  it('a highlighter stroke blends on its frame while it is drawn, as its shapes do', () => {
    const pen = (phase: 'down' | 'move' | 'up', x: number, y: number): Message => ({
      type: 'createPointer',
      phase,
      subtype: 'ink',
      preset: 'ink-highlight',
      intent: 'ink-highlight',
      in: { page: PAGE, point: { x, y }, shift: false },
    });
    const drawing = run(initialModel, [
      multiplying('ink-highlight'),
      pen('down', 10, 10),
      pen('move', 40, 12),
      pen('move', 80, 10),
    ]);
    const [stroke] = unmade(drawing);
    expect(stroke).toBeDefined();
    expect(stroke!.blend).toBe('multiply');
    expect(shapeBlends(stroke!)).toContain('multiply');
  });

  it('a highlight blends on its frame while its text is being selected', () => {
    const selecting = run(initialModel, [
      multiplying('highlight'),
      {
        type: 'setMarkupPreview',
        subtype: 'highlight',
        quadsByPage: {
          1: [
            {
              upperLeft: { x: 10, y: 10 },
              upperRight: { x: 90, y: 10 },
              lowerLeft: { x: 10, y: 24 },
              lowerRight: { x: 90, y: 24 },
            },
          ],
        },
      },
    ]);
    const [preview] = unmade(selecting);
    expect(preview).toBeDefined();
    expect(preview!.blend).toBe('multiply');
  });

  it('a polygon in progress blends on its frame by its tool’s blend', () => {
    const corner = (phase: 'down' | 'move' | 'up', x: number, y: number): Message => ({
      type: 'createPointer',
      phase,
      subtype: 'polygon',
      in: { page: PAGE, point: { x, y }, shift: false, finish: false },
    });
    const drawing = run(initialModel, [
      multiplying('polygon'),
      corner('down', 10, 10),
      corner('up', 10, 10),
      corner('move', 60, 12),
      corner('down', 60, 12),
      corner('up', 60, 12),
      corner('move', 40, 50),
    ]);
    const [polygon] = unmade(drawing);
    expect(polygon).toBeDefined();
    expect(polygon!.blend).toBe('multiply');
  });

  it('a square being dragged out blends on its frame too, and a tool that blends normally says nothing', () => {
    const drag = (phase: 'down' | 'move', x: number, y: number): Message => ({
      type: 'createPointer',
      phase,
      subtype: 'square',
      in: { page: PAGE, point: { x, y }, shift: false, finish: false },
    });
    const gesture = [drag('down', 10, 10), drag('move', 80, 70)];
    const [multiplied] = unmade(run(initialModel, [multiplying('square'), ...gesture]));
    expect(multiplied!.blend).toBe('multiply');
    const [plain] = unmade(run(initialModel, gesture));
    expect(plain).toBeDefined();
    expect(plain!.blend).toBeUndefined();
  });

  it('whatever is drawn, the frame’s blend is the one its shapes are painted with', () => {
    const pen = (phase: 'down' | 'move', x: number, y: number): Message => ({
      type: 'createPointer',
      phase,
      subtype: 'ink',
      preset: 'ink-highlight',
      intent: 'ink-highlight',
      in: { page: PAGE, point: { x, y }, shift: false },
    });
    const drawing = run(initialModel, [
      multiplying('ink-highlight'),
      pen('down', 10, 10),
      pen('move', 80, 10),
    ]);
    for (const item of pageItems(drawing, PAGE)) {
      for (const blend of shapeBlends(item)) expect(item.blend).toBe(blend);
    }
  });
});
