/**
 * A revision that keeps the form somewhere else than the signed one did: in the catalog, in an
 * object the signed file held already, or in a new object. The form may move from one object to
 * another when it says the same. `acrobat-form-moved.test.ts` of `@embedpdf/core-signature` holds
 * Acrobat's own verdicts.
 */
import type { Engine } from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { append, pdf, type Objects } from './helpers/miniPdf';
import { createLocalEngine } from '../src/index';

/** Stands in for a signer's CMS: the local engine checks its place and size, not who signed. */
const FAKE_CMS = new Uint8Array([0x30, 3, 2, 1, 1]);

const SAME = '<< /Fields [5 0 R 6 0 R] /SigFlags 3 >>';
const FIELD_LOST = '<< /Fields [6 0 R] /SigFlags 3 >>';
const XFA_GAINED = '<< /Fields [5 0 R 6 0 R] /SigFlags 3 /XFA 10 0 R >>';
/** The objects of the signed file that hold each form, which nothing in it points at. */
const HELD: Record<string, number> = { [SAME]: 7, [FIELD_LOST]: 8, [XFA_GAINED]: 9 };

let engine: Engine;
let opened = 0;
beforeAll(() => {
  engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

const catalogOf = (form: string) => `<< /Type /Catalog /Pages 2 0 R ${form} >>`;

/**
 * One page with a text field and a signature, in a form that is object 4 or in the catalog.
 * `more` replaces objects of the file, or adds them.
 */
async function signedFile(
  place: 'an object' | 'the catalog',
  more: Objects = {},
  certify?: { permission: 2 },
): Promise<Uint8Array> {
  const widget = (y: number) =>
    `/Type /Annot /Subtype /Widget /Rect [20 ${y} 120 ${y + 20}] /P 3 0 R /F 4`;
  const bytes = pdf({
    1: catalogOf(`/AcroForm ${place === 'an object' ? '4 0 R' : SAME}`),
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R] >>',
    4: SAME,
    5: `<< /FT /Tx /T (note) ${widget(20)} >>`,
    6: `<< /FT /Sig /T (approval) ${widget(60)} >>`,
    7: SAME,
    8: FIELD_LOST,
    9: XFA_GAINED,
    10: '<< /Length 4 >>\nstream\n<x/>\nendstream',
    ...more,
  });
  const doc = await engine.open({ kind: 'bytes', id: `form-moved-${++opened}`, bytes });
  try {
    const { signingId, expectedVersion } = await doc.signatures.prepare({
      field: { kind: 'fqn', name: 'approval' },
      ...(certify && { certify }),
    });
    await doc.signatures.complete({ signingId, expectedVersion, cms: FAKE_CMS });
    return new Uint8Array(await doc.download());
  } finally {
    await doc.close();
  }
}

/** The verdict on `objects`, and on the loss of those `freed`, one revision after the signature. */
async function judged(signed: Uint8Array, objects: Objects, freed: readonly number[] = []) {
  const bytes = append(signed, objects, '', freed);
  const doc = await engine.open({ kind: 'bytes', id: `form-moved-${++opened}`, bytes });
  try {
    return (await doc.signatures.analyze({ since: { signatureIndex: 0 } })).verdict;
  } finally {
    await doc.close();
  }
}

describe.each(['an object', 'the catalog'] as const)('a signed form in %s', (place) => {
  let signed: Uint8Array;
  beforeAll(async () => {
    signed = await signedFile(place);
  });

  const places: [string, (form: string) => Objects][] = [
    ['the catalog', (form) => ({ 1: catalogOf(`/AcroForm ${form}`) })],
    ['a new object', (form) => ({ 1: catalogOf('/AcroForm 40 0 R'), 40: form })],
    ['an object the signed file held', (form) => ({ 1: catalogOf(`/AcroForm ${HELD[form]} 0 R`) })],
    [
      'such an object, written again unchanged',
      (form) => ({ 1: catalogOf(`/AcroForm ${HELD[form]} 0 R`), [HELD[form]]: form }),
    ],
    [
      'such an object, with another flag',
      (form) => ({
        1: catalogOf(`/AcroForm ${HELD[form]} 0 R`),
        [HELD[form]]: form.replace('/SigFlags 3', '/SigFlags 1'),
      }),
    ],
  ];

  const targets = places.filter(([name]) => name !== place);

  test.each(targets)('the same form in %s', async (target, objects) => {
    const inObjects = place === 'an object' && target !== 'the catalog';
    expect(await judged(signed, objects(SAME))).toBe(inObjects ? 'unchanged' : 'forbidden');
  });

  test.each(targets)('a form in %s that lost a field is forbidden', async (_, objects) => {
    expect(await judged(signed, objects(FIELD_LOST))).toBe('forbidden');
  });

  test.each(targets)('a form in %s that gained an XFA form is forbidden', async (_, objects) => {
    expect(await judged(signed, objects(XFA_GAINED))).toBe('forbidden');
  });

  test('a file without its form is forbidden', async () => {
    expect(await judged(signed, { 1: catalogOf('') })).toBe('forbidden');
  });
});

describe('an object that holds the sealed value again', () => {
  const later = async (revisions: Objects[], file = signed) => {
    const bytes = revisions.reduce((before, objects) => append(before, objects), file);
    const doc = await engine.open({ kind: 'bytes', id: `form-moved-${++opened}`, bytes });
    try {
      const { verdict, later } = await doc.signatures.analyze({ since: { signatureIndex: 0 } });
      return { verdict, ...later };
    } finally {
      await doc.close();
    }
  };
  let signed: Uint8Array;
  beforeAll(async () => {
    signed = await signedFile('an object');
  });

  test('is restored when a revision in between held another one', async () => {
    expect(await later([{ 4: FIELD_LOST }, { 4: SAME }])).toEqual({
      verdict: 'unchanged',
      revisionCount: 2,
      undoneObjectNumbers: [4],
    });
  });

  test.each<[string, Objects, number]>([
    ['new', { 40: '<< /FT /Sig /T (late) >>' }, 40],
    ['there before', {}, 11],
  ])('is restored when a field that was %s came and went', async (_, field, n) => {
    const signed = await signedFile('an object', { 11: '<< /FT /Sig /T (late) >>' });
    const fieldGained = { 4: SAME.replace('6 0 R]', `6 0 R ${n} 0 R]`), ...field };
    expect(await later([fieldGained, { 4: SAME }], signed)).toEqual({
      verdict: 'unchanged',
      revisionCount: 2,
      undoneObjectNumbers: [4],
    });
  });

  test('is not when what came and went is no change of the document, or could not be read', async () => {
    const withFlags = (flags: string) => ({ 4: SAME.replace('/SigFlags 3', flags) });
    const tooLarge = `/SigFlags 1 /Pad [${'/Abcdefgh '.repeat(200_000)}]`;
    for (const between of [withFlags('/SigFlags 1'), withFlags(tooLarge)]) {
      expect(await later([between, { 4: SAME }])).toEqual({
        verdict: 'unchanged',
        revisionCount: 2,
        undoneObjectNumbers: [],
      });
    }
  });

  test('is not when it was only written again, once or more', async () => {
    const again = { 4: SAME };
    for (const revisions of [[again], [again, again], [again, { 9: SAME }, again]]) {
      expect(await later(revisions)).toEqual({
        verdict: 'unchanged',
        revisionCount: revisions.length,
        undoneObjectNumbers: [],
      });
    }
  });
});

describe('a signed form in an object, and what else a later revision does to it', () => {
  const pointingAt = (n: number) => ({ 1: catalogOf(`/AcroForm ${n} 0 R`) });

  test('the object goes away under a catalog that still points at it: forbidden', async () => {
    const signed = await signedFile('an object');
    expect(await judged(signed, {}, [4])).toBe('forbidden');
    expect(await judged(signed, pointingAt(4), [4])).toBe('forbidden');
    expect(await judged(signed, { 4: 'null' })).toBe('forbidden');
    // Freeing an object nothing uses takes nothing away.
    expect(await judged(signed, {}, [9])).toBe('unchanged');
  });

  test('a form too large to compare is no proof, where it was or in another object', async () => {
    const large = SAME.replace(' >>', ` /Pad [${'/Abcdefgh '.repeat(200_000)}] >>`);
    const signed = await signedFile('an object', { 4: large, 7: large });
    const verdicts = await Promise.all([
      judged(signed, { 4: large.replace('/SigFlags 3', '/SigFlags 1') }),
      judged(signed, { ...pointingAt(40), 40: large }),
      judged(signed, pointingAt(7)),
    ]);
    expect(verdicts).toEqual(['indeterminate', 'indeterminate', 'indeterminate']);
  });

  test('a form too large to compare does not hide that the certification went away', async () => {
    const large = SAME.replace(' >>', ` /Pad [${'/Abcdefgh '.repeat(200_000)}] >>`);
    const signed = await signedFile('an object', { 4: large, 7: large }, { permission: 2 });
    const perms = /\/Perms\s*(<<.*?>>|\d+ 0 R)/s.exec(Buffer.from(signed).toString('latin1'))![0];
    expect(await judged(signed, { 1: catalogOf(`${perms} /AcroForm 7 0 R`) })).toBe(
      'indeterminate',
    );
    expect(await judged(signed, pointingAt(7))).toBe('forbidden');
  });

  test('default resources in an object of their own change as they do inside the form', async () => {
    const resources = (n: number) => `<< /Font << /Helv ${n} 0 R >> >>`;
    const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`;
    const form = SAME.replace(' >>', ' /DR 11 0 R >>');
    const changed = { 11: resources(50), 50: font('Courier') };
    const file = { 4: form, 7: form, 11: resources(12), 12: font('Helvetica') };
    const page = `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R] /Resources 11 0 R >>`;
    const signed = await signedFile('an object', file);
    const drawnWith = await signedFile('an object', { ...file, 3: page });
    const steps: Objects[] = [
      pointingAt(7),
      { ...pointingAt(40), 40: form },
      { 4: form.replace('/SigFlags 3', '/SigFlags 1') },
    ];
    for (const step of steps) {
      expect(await judged(signed, { ...step, ...changed })).toBe('unchanged');
      // The page draws with the same dictionary, so its content changes with it.
      expect(await judged(drawnWith, { ...step, ...changed })).toBe('forbidden');
    }
  });

  test('a font of its default resources changes with a move, whichever forms are written', async () => {
    const font = (name: string) => `<< /Type /Font /Subtype /Type1 /BaseFont /${name} >>`;
    const form = SAME.replace(' >>', ' /DR << /Font << /Helv 11 0 R >> >> >>');
    const flags = form.replace('/SigFlags 3', '/SigFlags 1');
    const signed = await signedFile('an object', { 4: form, 7: form, 11: font('Helvetica') });
    const moves: Objects[] = [
      pointingAt(7),
      { ...pointingAt(7), 4: flags },
      { ...pointingAt(40), 40: form },
      { ...pointingAt(40), 40: form, 4: flags },
    ];
    for (const move of moves) {
      expect(await judged(signed, { ...move, 11: font('Courier') })).toBe('unchanged');
    }
  });

  test.each([
    ['default appearance', '/DA (/Helv 0 Tf 1 g)'],
    ['text alignment', '/Q 1'],
    ['request for appearances', '/NeedAppearances true'],
  ])('another %s is forbidden, where the form was or in another object', async (_, entry) => {
    const signed = await signedFile('an object');
    const form = SAME.replace(' >>', ` ${entry} >>`);
    expect(await judged(signed, { 4: form })).toBe('forbidden');
    expect(await judged(signed, { ...pointingAt(40), 40: form })).toBe('forbidden');
  });
});
