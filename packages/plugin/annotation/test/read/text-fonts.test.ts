/**
 * The fonts a text box is drawn in while someone types: resolved the way the
 * write will be when the edit starts, again after a pause once the text has a
 * character it wasn't resolved with, and drawn from the answer while the box
 * keeps the faces it was asked about.
 */
import { standardFontCss, standardFontProgram } from '@embedpdf/core-fonts';
import type {
  AnnotationRef,
  FontResolveRequest,
  ResolvedFontRun,
  RichTextRun,
} from '@embedpdf/engine-core/runtime';
import { toPageRef } from '@embedpdf/engine-core/runtime';
import type { FontCss, FontsCapability } from '@embedpdf/plugin-fonts/contract';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import { annotationHarness, type FileAnnotation } from '../harness';

const PAGE = toPageRef(1);
const REF: AnnotationRef = { kind: 'objectNumber', page: PAGE, objectNumber: 30 };

const freeText = (contents: string, runs: RichTextRun[] = [{ text: contents }]): FileAnnotation =>
  ({
    ref: REF,
    page: PAGE,
    hasAppearance: true,
    appearanceState: null,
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
    contents,
    subject: null,
    author: null,
    createdAt: null,
    modifiedAt: null,
    blendMode: 'normal',
    subtype: 'free-text',
    intent: 'free-text',
    fontFamily: 'Minion-Regular',
    fontSize: 12,
    fontColor: '#000000',
    textAlign: 'left',
    richText: {
      body: {
        family: 'Minion',
        weight: 400,
        italic: false,
        size: 12,
        color: '#000000',
        decoration: [],
        script: 'normal',
        letterSpacing: 0,
        horizontalScale: 1,
        align: 'left',
        dir: 'ltr',
      },
      paragraphs: [{ runs }],
    },
    color: '#000000',
    interiorColor: null,
    opacity: 1,
    strokeWidth: 1,
    borderStyle: 'solid',
    rect: { left: 100, bottom: 700, right: 300, top: 740 },
    box: { left: 100, bottom: 700, right: 300, top: 740 },
  }) as unknown as FileAnnotation;

const program = (hash: string) => ({
  hash,
  family: `epdf-${hash}`,
  weight: 400,
  style: 'normal' as const,
  load: async () => new Uint8Array(),
});

const cssOf = (hash: string): FontCss => ({
  fontFamily: `"epdf-${hash}", sans-serif`,
  fontWeight: 400,
  fontStyle: 'normal',
  programs: [program(hash)],
});

/** What the engine answers a run: drawn in `program`. */
const answer = (program: string): ResolvedFontRun => ({
  font: 'helvetica',
  weight: 400,
  italic: false,
  substituted: true,
  program,
  fallbacks: [],
});

/**
 * A fonts plugin whose engine moves the box to Helvetica (its subset doesn't cover the text), and
 * that draws a font by its name in a program of that name.
 */
function fakeFonts() {
  const fonts = {
    getFontList: () => null,
    getStatus: () => 'ready' as const,
    ensureLoaded: vi.fn(async () => {}),
    refresh: vi.fn(async () => {}),
    resolve: vi.fn(async (request: { runs: unknown[] }) => ({
      runs: request.runs.map(() => answer('helvetica')),
      missingCharacters: [],
    })),
    getProgram: vi.fn(),
    getFontCss: vi.fn((font: string) => cssOf(font === 'Minion-Regular' ? 'minion' : font)),
    getFaceCss: vi.fn(() => cssOf('face')),
    getRunCss: vi.fn((run: ResolvedFontRun) => cssOf(run.program!)),
    getFaceOfCssFamily: (css: string) =>
      css === 'epdf-minion' ? { family: 'Minion', weight: 400, italic: false } : null,
    getPaintFontsEpoch: () => 0,
    onFontListChanged: () => () => {},
  };
  return fonts as typeof fonts & FontsCapability;
}

async function editing() {
  const fonts = fakeFonts();
  const harness = annotationHarness({ fonts });
  vi.useRealTimers();
  await harness.load([freeText('hello')]);
  vi.useFakeTimers();
  harness.update.mockResolvedValue({
    annotation: freeText('hello'),
    appearance: { changed: false },
  });
  return { ...harness, fonts, item: () => harness.capability.listTextItems(PAGE)[0]! };
}

const flush = async () => {
  for (let i = 0; i < 5; i++) await Promise.resolve();
};

beforeEach(() => vi.useFakeTimers());
afterEach(() => {
  vi.useRealTimers();
  vi.restoreAllMocks();
});

describe('a text box being typed in', () => {
  it("is drawn in its own font's program until the engine answers, then in the answer's", async () => {
    const harness = await editing();
    harness.capability.text.begin(REF);
    expect(harness.item().css.fontFamily).toBe('"epdf-minion", sans-serif');

    await flush();
    expect(harness.fonts.resolve).toHaveBeenCalledWith(
      {
        annotation: REF,
        runs: [
          { text: '', fontFamily: 'Minion-Regular' },
          { text: 'hello', fontFamily: 'Minion-Regular' },
        ],
      },
      expect.anything(),
    );
    expect(harness.item().css.fontFamily).toBe('"epdf-helvetica", sans-serif');
    expect(harness.item().programs.map((mounted) => mounted.hash)).toEqual(['helvetica']);
  });

  it("resolves a key to its registered face and keeps the run's own weight and italic", async () => {
    const list = {
      fonts: [{ name: 'brand', source: 'engine', familyName: 'Inter', weight: 600, italic: true }],
    };
    let loaded = false;
    const resolve = vi.fn(async ({ runs }: FontResolveRequest) => ({
      runs: runs.map((run) => answer('family' in run ? `${run.family}-${run.weight}` : 'minion')),
      missingCharacters: [],
    }));
    const harness = annotationHarness({
      fonts: {
        ...fakeFonts(),
        getFontList: () => (loaded ? list : null),
        ensureLoaded: async () => {
          loaded = true;
        },
        resolve,
      },
    });
    vi.useRealTimers();
    await harness.load([
      freeText('abc', [
        { text: 'a', style: { family: 'brand' } },
        { text: 'b', style: { family: 'brand', weight: 400, italic: false } },
        { text: 'c', style: { family: 'Brand' } },
      ]),
    ]);
    vi.useFakeTimers();
    harness.capability.text.begin(REF);
    await flush();

    expect(resolve.mock.calls[0]![0].runs).toEqual([
      { text: '', fontFamily: 'Minion-Regular' },
      { text: 'a', family: 'Inter', weight: 600, italic: true },
      { text: 'b', family: 'Inter', weight: 400, italic: false },
      { text: 'c', family: 'Brand', weight: 400, italic: false },
    ]);
    const item = harness.capability.listTextItems(PAGE)[0]!;
    expect(item.richText.paragraphs[0]!.runs[0]!.style).toEqual({
      family: 'brand',
      weight: 600,
      italic: true,
    });
    expect(item.programs.map((mounted) => mounted.hash)).toEqual([
      'minion',
      'Inter-600',
      'Inter-400',
      'Brand-400',
    ]);
    harness.capability.setTextSelection(REF, { start: 0, end: 1 });
    expect(harness.capability.selection.getProperties().values).toMatchObject({
      bold: true,
      italic: true,
    });
  });

  it('is resolved again after a pause once it has a new character, not for one it had', async () => {
    const harness = await editing();
    harness.capability.text.begin(REF);
    await flush();
    expect(harness.fonts.resolve).toHaveBeenCalledTimes(1);

    harness.capability.draftRichText(REF, { paragraphs: [{ runs: [{ text: 'hellohello' }] }] });
    vi.advanceTimersByTime(300);
    await flush();
    expect(harness.fonts.resolve).toHaveBeenCalledTimes(1);
    // The text changed, not its faces: the answer still holds.
    expect(harness.item().css.fontFamily).toBe('"epdf-helvetica", sans-serif');

    harness.capability.draftRichText(REF, { paragraphs: [{ runs: [{ text: 'hello Ω' }] }] });
    expect(harness.fonts.resolve).toHaveBeenCalledTimes(1);
    vi.advanceTimersByTime(300);
    await flush();
    expect(harness.fonts.resolve).toHaveBeenCalledTimes(2);
  });

  it("draws a run's face from the answer, and reads a program's family back as the face's", async () => {
    const harness = await editing();
    harness.capability.text.begin(REF);
    await flush();
    const id = harness.item().id;
    const body = harness.item().face;
    expect(harness.capability.getCssFontFamily(body, id)).toBe('"epdf-helvetica", sans-serif');
    expect(harness.capability.getCssFontFamily({ ...body, weight: 700 }, id)).toBe(
      '"epdf-face", sans-serif',
    );
    expect(harness.capability.getFamilyOfCss('epdf-minion')).toBe('Minion');
    // A family no font is reads back as it is.
    expect(harness.capability.getFamilyOfCss('epdf-brand-sans')).toBe('epdf-brand-sans');
  });
});

describe('a text box restyled after it was typed in', () => {
  it('is drawn in its new font, never the answer for its old one, and the engine is asked again', async () => {
    const harness = await editing();
    // The engine draws Noto Sans Hebrew in its own program, anything else in Helvetica.
    harness.fonts.resolve.mockImplementation(async (request: { runs: unknown[] }) => ({
      runs: request.runs.map((run) =>
        answer(
          (run as { fontFamily?: string }).fontFamily === 'NotoSansHebrew' ? 'hebrew' : 'helvetica',
        ),
      ),
      missingCharacters: [],
    }));
    harness.update.mockImplementation(async (_ref: AnnotationRef, patch: object) => ({
      annotation: { ...freeText('hello'), ...patch },
      appearance: { changed: false },
    }));
    harness.capability.text.begin(REF);
    await flush();
    expect(harness.item().css.fontFamily).toBe('"epdf-helvetica", sans-serif');
    void harness.capability.text.end();
    await flush();

    harness.capability.selection.update({ fontFamily: 'NotoSansHebrew' } as never);
    // Until the engine answers for the new font, its name draws it.
    expect(harness.item().css.fontFamily).toBe('"epdf-NotoSansHebrew", sans-serif');
    await flush();
    expect(harness.fonts.resolve).toHaveBeenLastCalledWith(
      {
        annotation: REF,
        runs: [
          { text: '', fontFamily: 'NotoSansHebrew' },
          { text: 'hello', fontFamily: 'NotoSansHebrew' },
        ],
      },
      expect.anything(),
    );
    expect(harness.item().css.fontFamily).toBe('"epdf-hebrew", sans-serif');
  });

  it('is asked again when it is restyled while drawn live already', async () => {
    const harness = await editing();
    // The engine draws a bold face in Helvetica Bold, anything else in Helvetica.
    harness.fonts.resolve.mockImplementation(async (request: { runs: unknown[] }) => ({
      runs: request.runs.map((run) =>
        answer((run as { weight?: number }).weight === 700 ? 'helvetica-bold' : 'helvetica'),
      ),
      missingCharacters: [],
    }));
    harness.update.mockImplementation(async (_ref: AnnotationRef, patch: object) => ({
      annotation: { ...freeText('hello'), ...patch },
      appearance: { changed: false },
    }));
    harness.capability.text.begin(REF);
    await flush();
    void harness.capability.text.end();
    await flush();
    // The first restyle draws the box live; the second changes only what it shows.
    harness.capability.selection.select([REF]);
    await harness.capability.selection.update({ fontColor: '#cc0000' });
    await flush();
    expect(harness.item().css.fontFamily).toBe('"epdf-helvetica", sans-serif');
    void harness.capability.text.toggleFormat('bold');
    await flush();
    expect(harness.item().css.fontFamily).toBe('"epdf-helvetica-bold", sans-serif');
  });
});

describe('a text box without the fonts plugin', () => {
  it('is drawn in the standard font the engine falls back to, in its built-in program', async () => {
    const harness = annotationHarness();
    vi.useRealTimers();
    await harness.load([{ ...freeText('hello'), fontFamily: 'times-roman' } as FileAnnotation]);
    vi.useFakeTimers();
    harness.capability.text.begin(REF);
    const item = harness.capability.listTextItems(PAGE)[0]!;
    expect(item.css.fontFamily).toBe(standardFontCss('times-roman').fontFamily);
    expect(item.programs).toEqual([standardFontProgram('times-roman')]);
    // A run's face, and a program's family read back as its face's.
    const bold = { family: 'Times New Roman', weight: 700, italic: false };
    expect(harness.capability.getCssFontFamily(bold, item.id)).toBe(
      standardFontCss('times-bold').fontFamily,
    );
    expect(harness.capability.getFamilyOfCss(standardFontProgram('times-bold').family)).toBe(
      'Times',
    );
  });
});
