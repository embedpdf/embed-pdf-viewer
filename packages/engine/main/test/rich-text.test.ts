import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { EngineErrorCode, toPageRef, type FreeTextAnnotation } from '@embedpdf/engine-core/runtime';
import { afterEach, beforeAll, describe, expect, test } from 'vitest';

import { createLocalEngine, type LocalEngine } from '../src/index';
import { pdf } from './helpers/miniPdf';

const here = dirname(fileURLToPath(import.meta.url));
const annotationsPdfPath = resolve(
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
const robotoPath = resolve(here, 'fixtures', 'Roboto-Regular.ttf');
// A page whose only font is a producer's cmap-less subset named Helvetica
// (the fork fixture of the same name).
const subsetHelveticaPath = resolve(here, 'fixtures', 'freetext_document_subset_helvetica.pdf');

const PAGE = 3;
const RECT = { x: 50, y: 250, width: 300, height: 70 };

let annotationsPdf: Uint8Array;
let roboto: Uint8Array;

beforeAll(async () => {
  annotationsPdf = new Uint8Array(await readFile(annotationsPdfPath));
  roboto = new Uint8Array(await readFile(robotoPath));
});

async function rejection(p: PromiseLike<unknown>): Promise<{ code?: string }> {
  try {
    await p;
    throw new Error('expected promise to reject, but it resolved');
  } catch (err) {
    return err as { code?: string };
  }
}

const latin1 = (bytes: Uint8Array): string =>
  Array.from(bytes, (b) => String.fromCharCode(b)).join('');

describe('rich text FreeText (local engine)', () => {
  let engine: LocalEngine;

  afterEach(async () => {
    await engine.destroy();
  });

  test.each([
    ['font: 12pt Arial', 'helvetica', { family: 'Arial', size: 12 }],
    [
      'font: bold italic 10pt/12pt Helvetica',
      'helvetica-bold-oblique',
      { family: 'Helvetica', size: 10, weight: 700, italic: true, lineHeight: 12 },
    ],
    [
      'FONT: 16PX / 1.5 "Times New Roman", serif',
      'times-roman',
      { family: 'Times New Roman', size: 12, lineHeight: 18 },
    ],
    [
      "font: italic 700 9.5pt 'Courier New'",
      'courier-bold-oblique',
      { family: 'Courier New', size: 9.5, weight: 700, italic: true },
    ],
    ['font-size: 20pt; font: 11pt Arial', 'helvetica', { family: 'Arial', size: 11 }],
    ['font: 12pt Arial; font-family: Courier', 'courier', { family: 'Courier', size: 12 }],
    [
      'font: 12pt/1.5 Arial; font-size: 20pt',
      'helvetica',
      { family: 'Arial', size: 20, lineHeight: 30 },
    ],
    [
      'font: 700 small-caps 12pt/1.5em Arial',
      'helvetica-bold',
      { family: 'Arial', size: 12, weight: 700, lineHeight: 18 },
    ],
    [
      'font: 700 normal 12pt/14pt Arial',
      'helvetica',
      { family: 'Arial', size: 18, weight: 400, lineHeight: 24 },
      'font-size:18pt;font-weight:normal;line-height:24pt',
    ],
    ['font: 10pt "A; B", serif', 'A; B', { family: 'A; B', size: 10 }],
    ['font: 10pt Arial; font-size: 18pt', 'helvetica', { family: 'Arial', size: 18 }],
    ['font: italic Helvetica 10pt', 'helvetica-oblique', { family: 'Helvetica', size: 10 }],
    ['font: "12pt Display" 11pt', '12pt Display', { family: '12pt Display', size: 11 }],
    ['font-family: "12pt Display"', '12pt Display', { family: '12pt Display', size: 18 }],
  ] as const)(
    'reads the FreeText default style %s',
    async (style, fontFamily, body, override?: string) => {
      engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
      const richText = override
        ? `/RC (<body xmlns="http://www.w3.org/1999/xhtml" style="${override}"><p>Text</p></body>)`
        : '';
      const bytes = pdf({
        1: '<< /Type /Catalog /Pages 2 0 R >>',
        2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
        3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 500 500] /Annots [4 0 R] >>',
        4: `<< /Type /Annot /Subtype /FreeText /Rect [80 180 380 280] /Contents (Text) /DA (/Helv 18 Tf 0 g) /DS (${style}) ${richText} >>`,
      });
      const doc = await engine.open({ kind: 'bytes', id: 'rt-style', bytes });
      const [annotation] = (await doc.page(toPageRef(3)).annotations.list()).annotations;
      const box = annotation as FreeTextAnnotation;
      expect(box.fontFamily).toBe(fontFamily);
      expect(box.fontSize).toBe(body.size);
      expect(box.richText.body).toMatchObject(body);
      await doc.close();
    },
  );

  test('every FreeText reads back with richText, a plain one as body-style paragraphs', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await engine.open({ kind: 'bytes', id: 'rt-plain', bytes: annotationsPdf });
    const created = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'helvetica-bold',
      fontSize: 18,
      textAlign: 'left',
      contents: 'Plain\rtext',
      box: RECT,
    });
    const dto = created.annotation as FreeTextAnnotation;
    expect(dto.fontFamily).toBe('helvetica-bold');
    expect(dto.richText.body.family).toBe('Helvetica');
    expect(dto.richText.body.weight).toBe(700);
    expect(dto.richText.body.size).toBe(18);
    expect(dto.richText.paragraphs.map((p) => p.runs.map((r) => r.text).join(''))).toEqual([
      'Plain',
      'text',
    ]);
    // One engine, one shape: a plain draft is born with /RC and /DS too.
    const saved = latin1(await doc.download());
    expect(saved).toContain('xfa:APIVersion="EmbedPDF:1.0"');
    expect(saved).toContain('/DS');
    await doc.close();
  });

  test('a draft with richText writes RC/DS/DA/Contents and reads back the runs', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await engine.open({ kind: 'bytes', id: 'rt-draft', bytes: annotationsPdf });
    const created = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      box: RECT,
      color: '#0000ff',
      // The body carries the size; a `fontSize` beside it would win.
      richText: {
        body: { family: 'Helvetica', size: 18, color: '#102030' },
        paragraphs: [
          {
            runs: [
              { text: 'Hello ' },
              { text: 'bold', style: { weight: 700 } },
              { text: ' red', style: { color: '#FF0000' } },
            ],
          },
          { align: 'center', runs: [{ text: 'H' }, { text: '2', style: { script: 'sub' } }] },
        ],
      },
    });
    const dto = created.annotation as FreeTextAnnotation;
    expect(dto.contents).toBe('Hello bold red\nH2');
    // The body became the /DA font and size; the /DA colour, the border's,
    // stayed the draft's, and the text is the body's color.
    expect(dto.fontFamily).toBe('helvetica');
    expect(dto.fontSize).toBe(18);
    expect(dto.color).toEqual('#0000ff');
    expect(dto.fontColor).toBe('#102030');
    expect(dto.richText.body.color).toBe('#102030');
    expect(dto.richText.paragraphs[0]!.runs).toEqual([
      { text: 'Hello ' },
      { text: 'bold', style: { weight: 700 } },
      { text: ' red', style: { color: '#ff0000' } },
    ]);
    expect(dto.richText.paragraphs[1]!.align).toBe('center');
    expect(dto.richText.paragraphs[1]!.runs[1]).toEqual({ text: '2', style: { script: 'sub' } });

    const saved = latin1(await doc.download());
    expect(saved).toContain('xfa:APIVersion="EmbedPDF:1.0"');
    expect(saved).toContain('/HeBo');
    await doc.close();
  });

  test('alignment survives the plain → rich transition and follows textAlign', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await engine.open({ kind: 'bytes', id: 'rt-align', bytes: annotationsPdf });
    const created = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'helvetica',
      fontSize: 14,
      textAlign: 'center',
      contents: 'centred',
      box: RECT,
    });
    const ref = created.annotation.ref;
    const plain = created.annotation as FreeTextAnnotation;
    expect(plain.textAlign).toBe('center');
    expect(plain.richText.body.align).toBe('center');
    // The first bold: paragraphs only, no body, no alignment (the editor's commit).
    const rich = (
      await doc.page(toPageRef(PAGE)).annotations.update(ref, {
        subtype: 'free-text',
        richText: {
          paragraphs: [{ runs: [{ text: 'cen' }, { text: 'tred', style: { weight: 700 } }] }],
        },
      })
    ).annotation as FreeTextAnnotation;
    expect(rich.textAlign).toBe('center');
    expect(rich.richText.body.align).toBe('center');
    expect(rich.richText.paragraphs[0]!.align).toBeUndefined();
    // Align on a rich box moves the body (and /Q), not only /Q.
    const right = (
      await doc
        .page(toPageRef(PAGE))
        .annotations.update(ref, { subtype: 'free-text', textAlign: 'right' })
    ).annotation as FreeTextAnnotation;
    expect(right.textAlign).toBe('right');
    expect(right.richText.body.align).toBe('right');
    expect(right.richText.paragraphs[0]!.align).toBeUndefined();
    const saved = latin1(await doc.download());
    expect(saved).toContain('text-align:right');
    await doc.close();
  });

  test('patch table: contents-only rewrites a rich box as body-style paragraphs', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await engine.open({ kind: 'bytes', id: 'rt-contents', bytes: annotationsPdf });
    const created = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'helvetica',
      fontSize: 14,
      textAlign: 'left',
      box: RECT,
      richText: {
        body: { family: 'Helvetica', size: 14 },
        paragraphs: [{ runs: [{ text: 'a' }, { text: 'b', style: { weight: 700 } }] }],
      },
    });
    const ref = created.annotation.ref;
    const updated = await doc.page(toPageRef(PAGE)).annotations.update(ref, {
      subtype: 'free-text',
      contents: 'one\ntwo',
    });
    const dto = updated.annotation as FreeTextAnnotation;
    expect(dto.contents).toBe('one\ntwo');
    // A paragraph names alignment/direction only where it differs from the body.
    expect(dto.richText.paragraphs).toEqual([
      { runs: [{ text: 'one' }] },
      { runs: [{ text: 'two' }] },
    ]);
    expect(dto.richText.body.size).toBe(14);
    await doc.close();
  });

  test('patch table: fontSize / fontColor move the body, runs keep their deltas', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await engine.open({ kind: 'bytes', id: 'rt-body', bytes: annotationsPdf });
    const created = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'helvetica',
      fontSize: 14,
      textAlign: 'left',
      box: RECT,
      richText: {
        body: { family: 'Helvetica', size: 14 },
        paragraphs: [{ runs: [{ text: 'a' }, { text: 'b', style: { size: 30 } }] }],
      },
    });
    const ref = created.annotation.ref;
    const updated = await doc.page(toPageRef(PAGE)).annotations.update(ref, {
      subtype: 'free-text',
      fontSize: 20,
      fontColor: '#ff0000',
      fontFamily: 'times-bold',
    });
    const dto = updated.annotation as FreeTextAnnotation;
    expect(dto.fontSize).toBe(20);
    expect(dto.fontFamily).toBe('times-bold');
    expect(dto.richText.body.color).toBe('#ff0000');
    expect(dto.richText.body.family).toBe('Times');
    expect(dto.richText.body.weight).toBe(700);
    expect(dto.richText.paragraphs[0]!.runs[1]).toEqual({ text: 'b', style: { size: 30 } });
    await doc.close();
  });

  test('patch table: contents and richText that disagree are rejected', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await engine.open({ kind: 'bytes', id: 'rt-agree', bytes: annotationsPdf });
    const created = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'helvetica',
      fontSize: 14,
      textAlign: 'left',
      contents: 'x',
      box: RECT,
    });
    const ref = created.annotation.ref;
    const err = await rejection(
      doc.page(toPageRef(PAGE)).annotations.update(ref, {
        subtype: 'free-text',
        contents: 'stale',
        richText: { paragraphs: [{ runs: [{ text: 'fresh' }] }] },
      }),
    );
    expect(err.code).toBe(EngineErrorCode.InvalidArg);
    // Agreeing is fine, and the text comes from the rich document.
    const updated = await doc.page(toPageRef(PAGE)).annotations.update(ref, {
      subtype: 'free-text',
      contents: 'fresh',
      richText: { paragraphs: [{ runs: [{ text: 'fresh' }] }] },
    });
    expect((updated.annotation as FreeTextAnnotation).contents).toBe('fresh');
    await doc.close();
  });

  test('a registered font reads back as its key, in rich and plain boxes', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const handle = await engine.fonts.register({
      key: 'my-roboto',
      familyName: 'Roboto',
      data: roboto,
    });
    expect(handle.familyName).toBe('Roboto');
    expect(handle.weight).toBe(400);
    expect(handle.italic).toBe(false);
    expect(handle.embeddingPermission).toBe('installable');
    expect(handle.editingAuthorized).toBe(true);
    expect(handle.instanced).toBe(false);

    const doc = await engine.open({ kind: 'bytes', id: 'rt-key', bytes: annotationsPdf });
    const rich = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'my-roboto',
      fontSize: 16,
      textAlign: 'left',
      box: RECT,
      richText: {
        body: { family: 'my-roboto', size: 16 },
        paragraphs: [{ runs: [{ text: 'Key ' }, { text: 'family', style: { family: 'Roboto' } }] }],
      },
    });
    const richDto = rich.annotation as FreeTextAnnotation;
    expect(richDto.fontFamily).toBe('my-roboto');
    expect(richDto.richText.body.family).toBe('Roboto');

    const plain = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'my-roboto',
      fontSize: 16,
      textAlign: 'left',
      contents: 'Plain',
      box: { x: 50, y: 150, width: 300, height: 70 },
    });
    expect((plain.annotation as FreeTextAnnotation).fontFamily).toBe('my-roboto');
    await doc.close();
  });

  test('doc.fonts settings: FULL embeds the whole program', async () => {
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    await engine.fonts.register({ key: 'roboto', familyName: 'Roboto', data: roboto });
    const doc = await engine.open({ kind: 'bytes', id: 'rt-settings', bytes: annotationsPdf });
    expect(doc.fonts).toBeDefined();
    const created = await doc.page(toPageRef(PAGE)).annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'roboto',
      fontSize: 18,
      textAlign: 'left',
      contents: 'Whole',
      box: RECT,
    });
    // Default subsets: five glyphs of Roboto. Full re-embeds the whole
    // program on the next regeneration (streams are compressed on save, so
    // the two saves are compared, not the raw font size).
    const subsetSave = await doc.download();
    await doc.fonts.setEmbeddingPolicy('full');
    await doc.page(toPageRef(PAGE)).annotations.update(created.annotation.ref, {
      subtype: 'free-text',
      contents: 'Whole program',
    });
    const fullSave = await doc.download();
    expect(fullSave.byteLength).toBeGreaterThan(subsetSave.byteLength * 3);

    await doc.fonts.setTypographicFeatures(true);
    await doc.close();
  });

  test('Helvetica on a document carrying a cmap-less Helvetica subset stays visible', async () => {
    // Borrowing the subset (glyf/loca/hmtx only, renumbered) for the family
    // would turn every glyph into glyph 0 and name a font the appearance does
    // not carry, leaving the saved box blank. The standard face must be used,
    // so the text draws.
    engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
    const bytes = new Uint8Array(await readFile(subsetHelveticaPath));
    const doc = await engine.open({ kind: 'bytes', id: 'rt-subset', bytes });
    const page = doc.page((await doc.pages.list()).pages[0]!.ref);
    const created = await page.annotations.create({
      subtype: 'free-text',
      intent: 'free-text',
      fontFamily: 'helvetica',
      fontSize: 24,
      textAlign: 'left',
      strokeWidth: 0,
      box: { x: 20, y: 120, width: 260, height: 80 },
      richText: {
        body: { family: 'Helvetica', size: 24, color: '#000000' },
        paragraphs: [{ runs: [{ text: 'Hello world' }] }],
      },
    });
    const dto = created.annotation as FreeTextAnnotation;
    expect(dto.fontFamily).toBe('helvetica');
    expect(dto.richText.paragraphs[0]!.runs).toEqual([{ text: 'Hello world' }]);

    // The appearance draws ink: a border-less box, so every dark pixel is text.
    const appearances = await page.annotations.renderAppearancesRaw({
      viewport: { kind: 'scale', scale: 1 },
    });
    const match = appearances.appearances.find(
      (a) =>
        a.ref.kind === 'objectNumber' &&
        created.annotation.ref.kind === 'objectNumber' &&
        a.ref.objectNumber === created.annotation.ref.objectNumber,
    );
    expect(match).toBeDefined();
    const raster = match!.raster;
    const px = new Uint8Array(raster.data);
    let ink = 0;
    for (let y = 0; y < raster.height; y++) {
      for (let x = 0; x < raster.width; x++) {
        const at = y * raster.stride + x * 4;
        if (px[at + 3]! > 128 && px[at]! + px[at + 1]! + px[at + 2]! < 3 * 96) ink++;
      }
    }
    expect(ink).toBeGreaterThan(100);

    // The saved file names the standard face and never borrowed the subset.
    const saved = latin1(await doc.download());
    expect(saved).toContain('/Helv 24 Tf');
    expect(saved).not.toContain('EDocF');
    await doc.close();
  });
});
