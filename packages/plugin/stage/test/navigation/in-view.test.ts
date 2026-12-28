/**
 * Whether a spot is in view (`isInView`), for something that may use a spot on screen but may not
 * bring one there: revealing a spot that is in view moves nothing, and one that isn't moves it in.
 */
import { toPageRef } from '@embedpdf/core';
import { describe, expect, it } from 'vitest';

import { placedStage } from '../harness';

const SPOT = { x: 100, y: 300, width: 200, height: 20 };
const FIRST = toPageRef(1);
const THIRD = toPageRef(3);

describe('isInView', () => {
  it.each([
    ['in the middle', 0, 0, true],
    ['scrolled past above', 0, 500, false],
    ['still below', 0, -500, false],
    ['cut off at the top', 0, 345, false],
    ['aside', 900, 0, false],
  ])('answers for a spot %s, and a reveal moves the view only when it is no', (...args) => {
    const [, x, y, inView] = args;
    // Zoomed in, so the view has room to move in every direction.
    const { stage } = placedStage(5, { zoom: { level: 2 }, scrollBehavior: 'instant' });
    stage.reveal(THIRD, { rect: SPOT, align: { x: 'center', y: 'center' } });
    stage.panBy(-x, -y);
    const before = stage.getCamera();
    expect(stage.isInView(THIRD, SPOT)).toBe(inView);
    expect(stage.getCamera()).toEqual(before);

    stage.reveal(THIRD, { rect: SPOT });
    expect(stage.isInView(THIRD, SPOT)).toBe(true);
    if (inView) expect(stage.getCamera()).toEqual(before);
    else expect(stage.getCamera()).not.toEqual(before);
  });

  it('is no spot of another page where one page shows at a time', () => {
    const { stage } = placedStage(5, { flow: 'paged' });
    expect(stage.isInView(FIRST, SPOT)).toBe(true);
    expect(stage.isInView(toPageRef(2), SPOT)).toBe(false);
    stage.goToPage(1, { behavior: 'instant' });
    expect(stage.isInView(FIRST, SPOT)).toBe(false);
    expect(stage.isInView(toPageRef(2), SPOT)).toBe(true);
  });

  it('is no spot of a page the document does not have', () => {
    const { stage } = placedStage(1);
    expect(stage.isInView(toPageRef(99), SPOT)).toBe(false);
  });
});
