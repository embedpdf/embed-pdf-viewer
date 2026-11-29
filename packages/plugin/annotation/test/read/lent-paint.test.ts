/**
 * What a lender paints over a record it lends. One call, `paintOf`, says all of it: the live
 * drawing, the accent, the placeholder and the outline. A lender without it is asked for its
 * drawing and its accent by the two hooks that came before, and paints as it did.
 */
import type { SceneNode } from '@embedpdf/core-annotation';
import {
  pageAnnotationOf,
  type Annotation,
  type AnnotationRef,
} from '@embedpdf/engine-core/runtime';
import { describe, expect, it, vi } from 'vitest';

import type { AnnotationLender } from '../../src/host-contract';
import { annotationHarness, PAGE, type FileAnnotation } from '../harness';

const CROP = { left: 0, bottom: 0, right: 600, top: 800 };
const REF: AnnotationRef = { kind: 'objectNumber', page: PAGE, objectNumber: 77 };

/** The record a sibling lends: a square of its own, as the engine hands one out. */
const LENT: Annotation = pageAnnotationOf(
  {
    ref: REF,
    page: PAGE,
    hasAppearance: true,
    appearanceState: null,
    structurePosition: null,
    nm: null,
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
    contents: null,
    subject: null,
    author: null,
    createdAt: null,
    modifiedAt: null,
    blendMode: 'normal',
    subtype: 'square',
    rect: { left: 100, bottom: 700, right: 180, top: 760 },
    box: { left: 100, bottom: 700, right: 180, top: 760 },
    color: '#000000',
    opacity: 1,
    strokeWidth: 2,
    reply: null,
    popup: null,
    groupId: null,
    userId: null,
    createdBy: null,
    modifiedBy: null,
    importedBy: null,
    actions: null,
  } as unknown as FileAnnotation,
  CROP,
  () => CROP,
);

const SCENE: readonly SceneNode[] = [];
const ROWS = { confirmed: [LENT], shown: [LENT] };

/** A lender of the one record, painting as `paint` says. */
const lenderOf = (paint: Partial<AnnotationLender>): AnnotationLender => ({
  owner: 'test',
  records: () => ROWS,
  opsOf: () => [],
  undoOf: () => [],
  reorderOps: () => [],
  copyOps: async () => ({ ops: [], copies: [] }),
  getAuthority: () => ({ update: true, delete: true, copy: true }),
  getPictureEpoch: () => '',
  getPictureVersion: () => 0,
  isPending: () => false,
  renderAppearances: async () => [],
  ...paint,
});

/** The lent record as the page paints it. */
const lentItemOf = (lender: AnnotationLender) => {
  const harness = annotationHarness();
  harness.capability.lend(lender);
  return harness.capability
    .listPageItems(PAGE)
    .find((item) => item.ref?.kind === 'objectNumber' && item.ref.objectNumber === 77);
};

describe('a lent record’s paint', () => {
  it('comes from `paintOf` in one call: the drawing, the accent, the placeholder and the outline', () => {
    const painter = vi.fn(() => () => SCENE);
    const accentOf = vi.fn(() => ({ color: '#111111', strength: 1 }));
    const item = lentItemOf(
      lenderOf({
        paintOf: () => ({
          painter: () => SCENE,
          accent: { color: '#0891b2', strength: 0.16, setting: 'form.fields.anyoneTintColor' },
          placeholder: { text: 'Name', color: '#64748b' },
          outline: { color: null },
        }),
        painter,
        accentOf,
      }),
    );
    expect(item).toMatchObject({
      accent: { color: '#0891b2', strength: 0.16, setting: 'form.fields.anyoneTintColor' },
      placeholder: { text: 'Name', color: '#64748b' },
      outline: { color: null },
    });
    expect(item!.lentScene!()).toBe(SCENE);
    // A lender that says its paint in one call is asked for nothing else.
    expect(painter).not.toHaveBeenCalled();
    expect(accentOf).not.toHaveBeenCalled();
  });

  it('is nothing for a record `paintOf` paints nothing over', () => {
    const item = lentItemOf(lenderOf({ paintOf: () => null }));
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty('accent');
    expect(item).not.toHaveProperty('placeholder');
    expect(item).not.toHaveProperty('outline');
    expect(item).not.toHaveProperty('lentScene');
  });

  it('comes from `painter` and `accentOf` for a lender without `paintOf`, as before', () => {
    const item = lentItemOf(
      lenderOf({
        painter: () => () => SCENE,
        accentOf: () => ({ color: '#2563eb', strength: 0.16 }),
      }),
    );
    expect(item).toMatchObject({ accent: { color: '#2563eb', strength: 0.16 } });
    expect(item!.lentScene!()).toBe(SCENE);
    expect(item).not.toHaveProperty('placeholder');
    expect(item).not.toHaveProperty('outline');
  });

  it('is the record alone for a lender with none of the three', () => {
    const item = lentItemOf(lenderOf({}));
    expect(item).toBeDefined();
    expect(item).not.toHaveProperty('accent');
    expect(item).not.toHaveProperty('lentScene');
  });
});
