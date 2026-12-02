import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  annotationKey,
  toPageRef,
  type Annotation,
  type LocalDocumentHandle,
  type LocalEngine,
} from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { annotationOfNew } from '../../../core/annotation/src/record';
import { createLocalEngine } from '../src/index';
import { lastObjectBody } from './helpers/miniPdf';

const here = dirname(fileURLToPath(import.meta.url));
const samplePdfPath = resolve(
  here,
  '..',
  '..',
  '..',
  '..',
  'website',
  'public',
  'embedpdf-documents-belong-on-the-web.pdf',
);

const sameRef = (left: Annotation['ref'], right: Annotation['ref']) =>
  annotationKey(left) === annotationKey(right);

function inkPageYRange(
  rect: { y: number; height: number },
  raster: { width: number; height: number; data: ArrayBuffer | Uint8Array },
): { minY: number; maxY: number; count: number } {
  const bytes = raster.data instanceof Uint8Array ? raster.data : new Uint8Array(raster.data);
  let minY = Infinity;
  let maxY = -Infinity;
  let count = 0;
  for (let row = 0; row < raster.height; row++) {
    let rowHasInk = false;
    for (let column = 0; column < raster.width; column++) {
      const alpha = bytes[(row * raster.width + column) * 4 + 3]!;
      if (alpha > 0) {
        rowHasInk = true;
        count++;
      }
    }
    if (rowHasInk) {
      const pageY = rect.y + ((row + 0.5) * rect.height) / raster.height;
      if (pageY < minY) minY = pageY;
      if (pageY > maxY) maxY = pageY;
    }
  }
  return { minY, maxY, count };
}

describe.each(['wasm', 'native'] as const)('text markup appearance & round-trip (%s)', (prefer) => {
  let engine: LocalEngine;
  let samplePdfBytes: Uint8Array;
  let opened = 0;

  beforeAll(async () => {
    engine = await createLocalEngine({ runtime: { prefer } });
    samplePdfBytes = new Uint8Array(await readFile(samplePdfPath));
  });

  afterAll(async () => {
    await engine?.destroy();
  });

  test('underline and squiggly stay strictly below quad bottom on tight-descent text after save & reopen', async () => {
    let saved: Uint8Array;
    let underlineQuadBottom: number;
    let squigglyQuadBottom: number;
    let underlinePredictedRect: Annotation['rect'];
    let squigglyPredictedRect: Annotation['rect'];
    let underlineNm: string;
    let squigglyNm: string;
    let targetPageRef: ReturnType<typeof toPageRef>;

    {
      const doc: LocalDocumentHandle = await engine.open(
        { kind: 'bytes', id: `markup-${prefer}-${++opened}`, bytes: samplePdfBytes.slice() },
        { scope: ['*'] },
      );
      try {
        const { pages } = await doc.pages.list();
        targetPageRef = toPageRef(pages[1]!.ref.objectNumber);
        const page = doc.page(targetPageRef);
        const [{ text }, layout] = await Promise.all([page.text.get(), page.text.layout()]);

        const underlinePhrase = 'was born out of a simple';
        const underlineStart = text.indexOf(underlinePhrase);
        expect(underlineStart).toBeGreaterThanOrEqual(0);
        const underlineSegments = layout.segments({
          start: underlineStart,
          count: underlinePhrase.length,
        });
        expect(underlineSegments.length).toBeGreaterThan(0);
        underlineQuadBottom = Math.max(
          ...underlineSegments.map((segment) => segment.quad.lowerLeft.y),
        );

        const squigglyPhrase = 'stubborn challenge: how do';
        const squigglyStart = text.indexOf(squigglyPhrase);
        expect(squigglyStart).toBeGreaterThanOrEqual(0);
        const squigglySegments = layout.segments({
          start: squigglyStart,
          count: squigglyPhrase.length,
        });
        expect(squigglySegments.length).toBeGreaterThan(0);
        squigglyQuadBottom = Math.max(
          ...squigglySegments.map((segment) => segment.quad.lowerLeft.y),
        );

        const createdUnderline = await page.annotations.create({
          subtype: 'underline',
          color: '#ef4444',
          quadPoints: underlineSegments.map((segment) => segment.quad),
        });
        underlineNm = createdUnderline.annotation.nm!;
        underlinePredictedRect = annotationOfNew(
          {
            subtype: 'underline',
            color: '#ef4444',
            quadPoints: underlineSegments.map((segment) => segment.quad),
            nm: underlineNm,
          },
          { ref: createdUnderline.annotation.ref },
        ).rect;
        expect(
          createdUnderline.annotation.rect.y + createdUnderline.annotation.rect.height,
        ).toBeCloseTo(underlinePredictedRect.y + underlinePredictedRect.height, 2);

        const createdSquiggly = await page.annotations.create({
          subtype: 'squiggly',
          color: '#2563eb',
          quadPoints: squigglySegments.map((segment) => segment.quad),
        });
        squigglyNm = createdSquiggly.annotation.nm!;
        squigglyPredictedRect = annotationOfNew(
          {
            subtype: 'squiggly',
            color: '#2563eb',
            quadPoints: squigglySegments.map((segment) => segment.quad),
            nm: squigglyNm,
          },
          { ref: createdSquiggly.annotation.ref },
        ).rect;
        expect(
          createdSquiggly.annotation.rect.y + createdSquiggly.annotation.rect.height,
        ).toBeCloseTo(squigglyPredictedRect.y + squigglyPredictedRect.height, 2);

        saved = await doc.download({ mode: 'rewrite' });
      } finally {
        await doc.close();
      }
    }

    const reopened = await engine.open(
      { kind: 'bytes', id: `markup-reopened-${prefer}-${++opened}`, bytes: saved },
      { scope: ['*'] },
    );
    try {
      const page = reopened.page(targetPageRef);
      const { annotations } = await page.annotations.list();
      const persistedUnderline = annotations.find((annotation) => annotation.nm === underlineNm)!;
      const persistedSquiggly = annotations.find((annotation) => annotation.nm === squigglyNm)!;
      expect(persistedUnderline).toBeDefined();
      expect(persistedSquiggly).toBeDefined();
      expect(persistedUnderline.rect.y + persistedUnderline.rect.height).toBeCloseTo(
        underlinePredictedRect.y + underlinePredictedRect.height,
        2,
      );
      expect(persistedSquiggly.rect.y + persistedSquiggly.rect.height).toBeCloseTo(
        squigglyPredictedRect.y + squigglyPredictedRect.height,
        2,
      );

      const { appearances } = await page.annotations.renderAppearancesRaw({
        viewport: { kind: 'scale', scale: 2 },
      });
      const underlineAppearance = appearances.find(
        (appearance) =>
          appearance.mode === 'normal' && sameRef(appearance.ref, persistedUnderline.ref),
      )!;
      const squigglyAppearance = appearances.find(
        (appearance) =>
          appearance.mode === 'normal' && sameRef(appearance.ref, persistedSquiggly.ref),
      )!;
      expect(underlineAppearance).toBeDefined();
      expect(squigglyAppearance).toBeDefined();

      const underlineInk = inkPageYRange(underlineAppearance.rect, underlineAppearance.raster);
      const squigglyInk = inkPageYRange(squigglyAppearance.rect, squigglyAppearance.raster);
      expect(underlineInk.count).toBeGreaterThan(0);
      expect(squigglyInk.count).toBeGreaterThan(0);
      // Every baked pixel sits below the quad bottom edge (no glyph overlap).
      expect(underlineInk.minY).toBeGreaterThan(underlineQuadBottom);
      expect(squigglyInk.minY).toBeGreaterThan(squigglyQuadBottom);
    } finally {
      await reopened.close();
    }
  });

  test('preserves non-normal blendMode across recolor, subtype switches, and save/reopen, and resets rect & metadata when switching back', async () => {
    const doc = await engine.open(
      { kind: 'bytes', id: `blend-${prefer}-${++opened}`, bytes: samplePdfBytes.slice() },
      { scope: ['*'] },
    );
    try {
      const { pages } = await doc.pages.list();
      const pageRef = toPageRef(pages[1]!.ref.objectNumber);
      const page = doc.page(pageRef);
      const quad = {
        upperLeft: { x: 80, y: 160 },
        upperRight: { x: 260, y: 160 },
        lowerLeft: { x: 80, y: 180 },
        lowerRight: { x: 260, y: 180 },
      };

      // Highlight defaults to blendMode: 'multiply'.
      const created = await page.annotations.create({
        subtype: 'highlight',
        quadPoints: [quad],
      });
      expect(created.annotation.blendMode).toBe('multiply');
      const quadRect = created.annotation.rect;

      // Convert highlight -> underline: keeps multiply and expands rect downward.
      const toUnderline = await page.annotations.update(created.annotation.ref, {
        subtype: 'underline',
      });
      expect(toUnderline.annotation.subtype).toBe('underline');
      expect(toUnderline.annotation.blendMode).toBe('multiply');
      expect(toUnderline.annotation.rect.height).toBeGreaterThan(quadRect.height);

      // Recolor underline without specifying blendMode: must retain multiply from /AP metadata.
      const recolored = await page.annotations.update(toUnderline.annotation.ref, {
        subtype: 'underline',
        color: '#1d4ed8',
      });
      expect(recolored.annotation.blendMode).toBe('multiply');

      // Switch underline -> squiggly: must retain multiply.
      const toSquiggly = await page.annotations.update(recolored.annotation.ref, {
        subtype: 'squiggly',
      });
      expect(toSquiggly.annotation.subtype).toBe('squiggly');
      expect(toSquiggly.annotation.blendMode).toBe('multiply');

      // Verify baked appearance renders pixels strictly below quad.lowerLeft.y after save & reopen.
      const savedBytes = await doc.download({ mode: 'rewrite' });
      const reopened = await engine.open(
        { kind: 'bytes', id: `blend-reopen-${prefer}-${++opened}`, bytes: savedBytes },
        { scope: ['*'] },
      );
      try {
        const reopenedPage = reopened.page(pageRef);
        const persisted = (await reopenedPage.annotations.list()).annotations.find(
          (annotation) => annotation.nm === created.annotation.nm,
        )!;
        expect(persisted.subtype).toBe('squiggly');
        expect(persisted.blendMode).toBe('multiply');
        const appearancesResult = await reopenedPage.annotations.renderAppearancesRaw({
          viewport: { kind: 'scale', scale: 2 },
        });
        const appearance = appearancesResult.appearances.find(
          (item) => item.mode === 'normal' && sameRef(item.ref, persisted.ref),
        )!;
        const ink = inkPageYRange(appearance.rect, appearance.raster);
        expect(ink.count).toBeGreaterThan(0);
        expect(ink.minY).toBeGreaterThan(quad.lowerLeft.y);
      } finally {
        await reopened.close();
      }

      // Switch squiggly -> highlight: must keep multiply, shrink rect back to quad, and clear BlendMode metadata.
      const backToHighlight = await page.annotations.update(toSquiggly.annotation.ref, {
        subtype: 'highlight',
      });
      expect(backToHighlight.annotation.subtype).toBe('highlight');
      expect(backToHighlight.annotation.blendMode).toBe('multiply');
      expect(backToHighlight.annotation.rect.height).toBeCloseTo(quadRect.height, 4);

      if (backToHighlight.annotation.ref.kind === 'objectNumber') {
        const clearedBytes = await doc.download({ mode: 'rewrite' });
        const body = lastObjectBody(clearedBytes, backToHighlight.annotation.ref.objectNumber);
        expect(body).not.toContain('/BlendMode');
      }

      // Switch highlight -> underline -> strikeout with normal blendMode: shrinks rect back.
      const backToUnderline = await page.annotations.update(backToHighlight.annotation.ref, {
        subtype: 'underline',
        blendMode: 'normal',
      });
      expect(backToUnderline.annotation.blendMode).toBe('normal');
      const toStrikeout = await page.annotations.update(backToUnderline.annotation.ref, {
        subtype: 'strikeout',
      });
      expect(toStrikeout.annotation.subtype).toBe('strikeout');
      expect(toStrikeout.annotation.rect.height).toBeCloseTo(quadRect.height, 4);
    } finally {
      await doc.close();
    }
  });
});
