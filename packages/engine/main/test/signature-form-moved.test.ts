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

/** One page with a text field and a signature, in a form that is object 4 or in the catalog. */
async function signedFile(place: 'an object' | 'the catalog'): Promise<Uint8Array> {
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
  });
  const doc = await engine.open({ kind: 'bytes', id: `form-moved-${++opened}`, bytes });
  try {
    const { signingId, expectedVersion } = await doc.signatures.prepare({
      field: { kind: 'fqn', name: 'approval' },
    });
    await doc.signatures.complete({ signingId, expectedVersion, cms: FAKE_CMS });
    return new Uint8Array(await doc.download());
  } finally {
    await doc.close();
  }
}

/** The verdict on `objects`, one revision after the signature. */
async function judged(signed: Uint8Array, objects: Objects) {
  const bytes = append(signed, objects);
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
    expect(await judged(signed, objects(SAME))).toBe(inObjects ? 'permitted' : 'forbidden');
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
