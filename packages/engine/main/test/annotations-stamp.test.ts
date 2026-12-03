import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { deflateSync } from 'node:zlib';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type {
  LocalDocumentHandle,
  LocalEngine,
  StampAnnotation,
} from '@embedpdf/engine-core/runtime';
import { EngineErrorCode, sniffBinaryMetadata, toPageRef } from '@embedpdf/engine-core/runtime';
import { createLocalEngine } from '../src/index';

const here = dirname(fileURLToPath(import.meta.url));
const fixturePath = resolve(
  here,
  '..',
  '..',
  '..',
  '..',
  'examples',
  'engine-runtime-demo',
  'public',
  'annotations.pdf',
);
const PAGE_OBJECT_NUMBER = 3;

/** Minimal valid PNG built from scratch (no fixture file, no base64 guessing). */
function makePng(
  width: number,
  height: number,
  rgba: [number, number, number, number],
): Uint8Array<ArrayBuffer> {
  const crcTable = Array.from({ length: 256 }, (_, n) => {
    let c = n;
    for (let k = 0; k < 8; k++) c = c & 1 ? 0xedb88320 ^ (c >>> 1) : c >>> 1;
    return c >>> 0;
  });
  const crc32 = (bytes: Uint8Array) => {
    let c = 0xffffffff;
    for (const b of bytes) c = crcTable[(c ^ b) & 0xff] ^ (c >>> 8);
    return (c ^ 0xffffffff) >>> 0;
  };
  const chunk = (type: string, data: Uint8Array) => {
    const out = new Uint8Array(12 + data.length);
    const view = new DataView(out.buffer);
    view.setUint32(0, data.length);
    out.set(
      [...type].map((ch) => ch.charCodeAt(0)),
      4,
    );
    out.set(data, 8);
    view.setUint32(8 + data.length, crc32(out.subarray(4, 8 + data.length)));
    return out;
  };
  const ihdr = new Uint8Array(13);
  const ihdrView = new DataView(ihdr.buffer);
  ihdrView.setUint32(0, width);
  ihdrView.setUint32(4, height);
  ihdr.set([8, 6, 0, 0, 0], 8); // 8-bit RGBA
  const raw = new Uint8Array(height * (1 + width * 4));
  for (let y = 0; y < height; y++) {
    const row = y * (1 + width * 4);
    for (let x = 0; x < width; x++) raw.set(rgba, row + 1 + x * 4);
  }
  const signature = new Uint8Array([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a]);
  const idat = new Uint8Array(deflateSync(raw));
  const parts = [
    signature,
    chunk('IHDR', ihdr),
    chunk('IDAT', idat),
    chunk('IEND', new Uint8Array(0)),
  ];
  const png = new Uint8Array(parts.reduce((n, p) => n + p.length, 0));
  let offset = 0;
  for (const p of parts) {
    png.set(p, offset);
    offset += p.length;
  }
  return png;
}

describe('stamp annotations: engine-local (inline transport, wasm runtime)', () => {
  let engine: LocalEngine;
  let handle: LocalDocumentHandle;

  beforeAll(async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const bytes = new Uint8Array(await readFile(fixturePath));
    handle = await engine.open({ kind: 'bytes', id: 'stamp-test', bytes });
  });

  afterAll(async () => {
    await handle.close();
    await engine.destroy();
  });

  test('self-check: generated PNG sniffs as PNG with correct dimensions', () => {
    const png = makePng(4, 2, [255, 0, 0, 255]);
    expect(sniffBinaryMetadata(png.buffer as ArrayBuffer)).toEqual({
      mimeType: 'image/png',
      width: 4,
      height: 2,
    });
  });

  test('create image stamp → DTO round-trips, appearance renders non-empty', async () => {
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const png = makePng(8, 4, [255, 0, 0, 255]);
    const rect = { x: 100, y: 500, width: 160, height: 80 };

    const result = await page.annotations.create(
      {
        subtype: 'stamp',
        box: rect,
        name: 'Approved',
      },
      { resources: { appearance: png } },
    );

    expect(result.annotation.subtype).toBe('stamp');
    const created = result.annotation as StampAnnotation;
    expect(created.name).toBe('Approved');
    expect(created.rect.x).toBeCloseTo(rect.x, 0);
    expect(created.rect.y).toBeCloseTo(rect.y, 0);

    const snapshot = await page.annotations.list();
    const stamps = snapshot.annotations.filter((a) => a.subtype === 'stamp');
    expect(stamps.length).toBeGreaterThan(0);

    const rendered = await page.annotations.renderAppearancesRaw();
    const appearance = rendered.appearances.find(
      (a) =>
        a.ref.kind === 'objectNumber' &&
        created.ref.kind === 'objectNumber' &&
        a.ref.objectNumber === created.ref.objectNumber,
    );
    expect(appearance).toBeDefined();
    expect(appearance!.raster.width).toBeGreaterThan(0);
    expect(appearance!.raster.height).toBeGreaterThan(0);
    // The 'contain' fit of an 8×4 red image into a 160×80 rect must paint
    // red pixels: scan RGBA for any red-dominant, non-transparent pixel.
    const data = new Uint8Array(appearance!.raster.data);
    let sawRed = false;
    for (let i = 0; i < data.length; i += 4) {
      if (data[i + 3] > 0 && data[i] > 128 && data[i + 1] < 64 && data[i + 2] < 64) {
        sawRed = true;
        break;
      }
    }
    expect(sawRed).toBe(true);
  });

  test('a Blob appearance resolves (browser-style input)', async () => {
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const png = makePng(2, 2, [0, 0, 255, 255]);
    const result = await page.annotations.create(
      {
        subtype: 'stamp',
        box: { x: 50, y: 50, width: 40, height: 40 },
      },
      { resources: { appearance: new Blob([png], { type: 'image/png' }) } },
    );
    expect(result.annotation.subtype).toBe('stamp');
  });

  test('stamp survives save → reopen (bytes live in the PDF, not in engine state)', async () => {
    const saved = await handle.download();
    const reopened = await engine.open({ kind: 'bytes', id: 'stamp-test-reopen', bytes: saved });
    try {
      const snapshot = await reopened.page(toPageRef(PAGE_OBJECT_NUMBER)).annotations.list();
      const stamps = snapshot.annotations.filter(
        (a): a is StampAnnotation => a.subtype === 'stamp',
      );
      expect(stamps.length).toBeGreaterThanOrEqual(2);
      expect(stamps.some((s) => s.name === 'Approved')).toBe(true);

      const rendered = await reopened
        .page(toPageRef(PAGE_OBJECT_NUMBER))
        .annotations.renderAppearancesRaw();
      expect(rendered.appearances.length).toBeGreaterThan(0);
    } finally {
      await reopened.close();
    }
  });

  test('update: geometry-only patch re-fits the existing appearance', async () => {
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const png = makePng(4, 4, [0, 128, 0, 255]);
    const { annotation: created } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: { x: 10, y: 10, width: 40, height: 40 },
      },
      { resources: { appearance: png } },
    );
    const updated = await page.annotations.update(created.ref, {
      subtype: 'stamp',
      box: { x: 10, y: 10, width: 80, height: 40 },
    });
    expect(updated.annotation.subtype).toBe('stamp');
    expect(updated.annotation.rect.x + updated.annotation.rect.width).toBeCloseTo(90, 0);
  });

  test('rotated stamp: appearance renders UNROTATED — rect is the logical box, content is flat', async () => {
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const png = makePng(8, 4, [255, 0, 0, 255]);
    const unrotated = { x: 300, y: 300, width: 100, height: 50 }; // 100×50 landscape
    // 90° CW about the centre (350, 325) → the /Rect AABB is 50×100 portrait.
    const rect = { x: 325, y: 275, width: 50, height: 100 };
    const { annotation: created } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: unrotated,
        fit: 'fill',
        rotation: 90,
      },
      { resources: { appearance: png } },
    );
    expect((created as StampAnnotation).rotation).toBe(90);

    const rendered = await page.annotations.renderAppearancesRaw();
    const entry = rendered.appearances.find(
      (a) =>
        a.ref.kind === 'objectNumber' &&
        created.ref.kind === 'objectNumber' &&
        a.ref.objectNumber === created.ref.objectNumber,
    );
    expect(entry).toBeDefined();
    // The convention: the entry's rect is the unrotated logical box…
    const entryRect = entry!.rect;
    expect(entryRect.x).toBeCloseTo(unrotated.x, 0);
    expect(entryRect.x + entryRect.width).toBeCloseTo(unrotated.x + unrotated.width, 0);
    expect(entryRect.y).toBeCloseTo(unrotated.y, 0);
    // …and the raster is landscape (a rotated bake would be the 50×100 AABB).
    const { width, height, stride } = entry!.raster;
    expect(width).toBeGreaterThan(height);
    // Flat fill-fit content: the middle row must be red edge to edge (a rotated
    // bake leaves transparent AABB corners there).
    const data = new Uint8Array(entry!.raster.data);
    const rowStart = Math.floor(height / 2) * stride;
    let redRow = 0;
    for (let x = 0; x < width; x++) {
      const i = rowStart + x * 4;
      if (data[i + 3] > 0 && data[i] > 128) redRow++;
    }
    expect(redRow / width).toBeGreaterThan(0.9);
  });

  test('rotated CONTAIN stamp fills the box — no compound-shrink padding', async () => {
    // Fitting the image into the rotated AABB /Rect and then natively
    // re-fitting that padded box into the unrotated box shrinks the aspect
    // twice, leaving the image at ~aspect² size in white padding. Only
    // rotation shows it (at 0° the two frames coincide), and only 'contain'
    // (the default, and what the viewer uses); 'fill' hides it.
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const png = makePng(8, 4, [255, 0, 0, 255]); // 2:1 landscape
    const unrotated = { x: 300, y: 400, width: 100, height: 50 }; // 100×50, 2:1 — matches image
    // 90° CW about the centre (350, 425) → AABB 50×100 portrait.
    const rect = { x: 325, y: 375, width: 50, height: 100 };
    const { annotation: created } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: unrotated,
        fit: 'contain',
        rotation: 90,
      },
      { resources: { appearance: png } },
    );
    expect((created as StampAnnotation).rotation).toBe(90);

    const rendered = await page.annotations.renderAppearancesRaw();
    const entry = rendered.appearances.find(
      (a) =>
        a.ref.kind === 'objectNumber' &&
        created.ref.kind === 'objectNumber' &&
        a.ref.objectNumber === created.ref.objectNumber,
    );
    expect(entry).toBeDefined();
    // Authored in the unrotated frame: landscape raster, logical-box rect.
    const { width, height, stride } = entry!.raster;
    expect(width).toBeGreaterThan(height);
    const entryRect = entry!.rect;
    expect(entryRect.x).toBeCloseTo(unrotated.x, 0);
    expect(entryRect.x + entryRect.width).toBeCloseTo(unrotated.x + unrotated.width, 0);
    // The image aspect matches the box, so contain-fit fills it: Both the middle
    // row and the middle column are red edge-to-edge. Under the old double-shrink
    // the image was ~1/4 size, so neither would be. Sampling both catches a
    // shrink on either axis.
    const data = new Uint8Array(entry!.raster.data);
    const isRed = (i: number) => data[i + 3] > 0 && data[i] > 128 && data[i + 1] < 64;
    let redRow = 0;
    const midRow = Math.floor(height / 2) * stride;
    for (let x = 0; x < width; x++) if (isRed(midRow + x * 4)) redRow++;
    let redCol = 0;
    const midX = Math.floor(width / 2) * 4;
    for (let y = 0; y < height; y++) if (isRed(y * stride + midX)) redCol++;
    expect(redRow / width).toBeGreaterThan(0.9);
    expect(redCol / height).toBeGreaterThan(0.9);
  });

  test('stamp rotation is tri-state: rect-only re-position preserves, null clears', async () => {
    // Transform metadata follows the tri-state law: a patch touches what it
    // states and preserves what it omits. A plain re-position (rect only)
    // keeps the rotation; dropping the tilt is stated explicitly with
    // `rotation: null` (the viewer's total projection emits exactly that).
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const png = makePng(4, 4, [0, 0, 255, 255]);
    const unrotated = { x: 200, y: 200, width: 50, height: 50 };
    const rect = { x: 200, y: 200, width: 50, height: 50 }; // square: AABB == box
    const { annotation: created } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: unrotated,
        fit: 'contain',
        rotation: 90,
      },
      { resources: { appearance: png } },
    );
    expect((created as StampAnnotation).rotation).toBe(90);

    // A rect-only re-position preserves the omitted rotation…
    const moved = await page.annotations.update(created.ref, {
      subtype: 'stamp',
      box: { x: 205, y: 205, width: 50, height: 50 },
    });
    expect((moved.annotation as StampAnnotation).rotation).toBe(90);

    // …and dropping the tilt is an explicit tri-state clear.
    const flat = { x: 210, y: 210, width: 60, height: 50 };
    const updated = await page.annotations.update(created.ref, {
      subtype: 'stamp',
      box: flat,
      rotation: null,
    });
    expect((updated.annotation as StampAnnotation).rotation ?? 0).toBe(0);

    // Re-read from the annot dict (not just the patch echo) to prove it persists.
    const list = await page.annotations.list();
    const re = list.annotations.find(
      (a) =>
        a.ref.kind === 'objectNumber' &&
        created.ref.kind === 'objectNumber' &&
        a.ref.objectNumber === created.ref.objectNumber,
    ) as StampAnnotation;
    expect(re.rotation ?? 0).toBe(0);
    expect(re.rect.x).toBeCloseTo(flat.x, 0);
    expect(re.rect.x + re.rect.width).toBeCloseTo(flat.x + flat.width, 0);
  });

  test('an appearance that is not an image or PDF is refused before any transport', async () => {
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    await expect(
      page.annotations.create(
        {
          subtype: 'stamp',
          box: { x: 0, y: 0, width: 10, height: 10 },
        },
        { resources: { appearance: new Uint8Array([1, 2, 3, 4, 5, 6, 7, 8]) } },
      ),
    ).rejects.toMatchObject({ code: expect.anything() });
  });

  test('any non-empty stamp name is accepted; an empty one rejects before any write', async () => {
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const beforeCreate = await page.annotations.list();

    // `/Name` is the stamp's identifier, not an enum: a standard name or an
    // Acrobat library identifier. Only the empty name is invalid.
    await expect(
      page.annotations.create(
        {
          subtype: 'stamp',
          box: { x: 20, y: 100, width: 60, height: 30 },
          name: '',
        },
        { resources: { appearance: makePng(2, 1, [255, 0, 0, 255]) } },
      ),
    ).rejects.toMatchObject({ code: EngineErrorCode.InvalidArg });

    const afterRejectedCreate = await page.annotations.list();
    expect(afterRejectedCreate.annotations).toHaveLength(beforeCreate.annotations.length);

    const customName = '#LBGiYhk8V_oAfmqAPENiwD';
    const { annotation: created } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: { x: 20, y: 100, width: 60, height: 30 },
        name: customName,
        contents: 'before',
      },
      { resources: { appearance: makePng(2, 1, [0, 128, 0, 255]) } },
    );
    expect(created.subtype).toBe('stamp');
    if (created.subtype === 'stamp') expect(created.name).toBe(customName);

    await expect(
      page.annotations.update(created.ref, {
        subtype: 'stamp',
        contents: 'must-not-land',
        name: '',
      }),
    ).rejects.toMatchObject({ code: EngineErrorCode.InvalidArg });

    const afterRejectedUpdate = await page.annotations.list();
    const reread = afterRejectedUpdate.annotations.find(
      (annotation) =>
        annotation.ref.kind === 'objectNumber' &&
        created.ref.kind === 'objectNumber' &&
        annotation.ref.objectNumber === created.ref.objectNumber,
    );
    expect(reread?.contents).toBe('before');
    if (reread?.subtype === 'stamp') expect(reread.name).toBe(customName);
  });

  test('contain stamp reports invariant drawingSize across resizes, rotation, and save/reopen; fill and non-stamps omit it', async () => {
    const page = handle.page(toPageRef(PAGE_OBJECT_NUMBER));
    const png = makePng(8, 4, [255, 0, 0, 255]); // 2:1 artwork

    const { annotation: containStamp } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: { x: 40, y: 40, width: 160, height: 80 },
        fit: 'contain',
      },
      { resources: { appearance: png } },
    );
    const { annotation: sharedContainStamp } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: { x: 220, y: 40, width: 120, height: 60 },
        fit: 'contain',
      },
      { resources: { appearance: png } },
    );
    const { annotation: fillStamp } = await page.annotations.create(
      {
        subtype: 'stamp',
        box: { x: 40, y: 150, width: 160, height: 80 },
        fit: 'fill',
      },
      { resources: { appearance: png } },
    );
    const { annotation: square } = await page.annotations.create({
      subtype: 'square',
      box: { x: 40, y: 260, width: 80, height: 40 },
    });

    const findRaw = async (doc: LocalDocumentHandle, targetRef: StampAnnotation['ref']) => {
      const rendered = await doc
        .page(toPageRef(PAGE_OBJECT_NUMBER))
        .annotations.renderAppearancesRaw();
      return rendered.appearances.find(
        (entry) =>
          entry.ref.kind === 'objectNumber' &&
          targetRef.kind === 'objectNumber' &&
          entry.ref.objectNumber === targetRef.objectNumber,
      );
    };

    const initialRaw = await findRaw(handle, containStamp.ref);
    expect(initialRaw?.drawingSize).toBeDefined();
    expect(initialRaw!.drawingSize!.width / initialRaw!.drawingSize!.height).toBeCloseTo(2, 4);

    // Encoded appearance path (`renderAppearances`) must forward the exact same `drawingSize`.
    const encoded = await page.annotations.renderAppearances();
    const initialEncoded = encoded.appearances.find(
      (entry) =>
        entry.ref.kind === 'objectNumber' &&
        containStamp.ref.kind === 'objectNumber' &&
        entry.ref.objectNumber === containStamp.ref.objectNumber,
    );
    expect(initialEncoded?.drawingSize).toEqual(initialRaw!.drawingSize);

    // Sibling stamp sharing the same canonical drawing also carries `drawingSize`.
    const sharedRaw = await findRaw(handle, sharedContainStamp.ref);
    expect(sharedRaw?.drawingSize).toEqual(initialRaw!.drawingSize);

    // `fill` stamp and non-stamp annotations omit `drawingSize`.
    expect((await findRaw(handle, fillStamp.ref))?.drawingSize).toBeUndefined();
    expect((await findRaw(handle, square.ref))?.drawingSize).toBeUndefined();

    // Non-uniform resizes (4:1 wide, 1:1 tall, and 90° rotated) keep `drawingSize` invariant while `rect` tracks the resized box.
    for (const next of [
      { box: { x: 40, y: 40, width: 320, height: 80 } },
      { box: { x: 40, y: 40, width: 160, height: 160 } },
      { box: { x: 40, y: 40, width: 240, height: 80 }, rotation: 90 as const },
    ]) {
      await page.annotations.update(containStamp.ref, { subtype: 'stamp', ...next });
      const resizedRaw = await findRaw(handle, containStamp.ref);
      expect(resizedRaw?.drawingSize).toEqual(initialRaw!.drawingSize);
      expect(resizedRaw!.rect.width).toBeCloseTo(next.box.width, 0);
      expect(resizedRaw!.rect.height).toBeCloseTo(next.box.height, 0);
    }

    // Survives save → reopen.
    const saved = await handle.download();
    const reopened = await engine.open({
      kind: 'bytes',
      id: 'stamp-drawing-size-reopen',
      bytes: saved,
    });
    try {
      const reopenedRaw = await findRaw(reopened, containStamp.ref);
      expect(reopenedRaw?.drawingSize).toBeDefined();
      expect(reopenedRaw!.drawingSize!.width / reopenedRaw!.drawingSize!.height).toBeCloseTo(2, 4);
    } finally {
      await reopened.close();
    }
  });
});
