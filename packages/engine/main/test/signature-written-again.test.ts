/**
 * An app may write any object again as it was, and many do. That says nothing about the document,
 * so it changes no verdict: not that of a change beside it, and it hides none. The form here keeps
 * nearly everything in an object of its own, so that each can be the one written again.
 */
import type { Engine } from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { append, lastObjectBody, pdf, type Objects } from './helpers/miniPdf';
import { createLocalEngine } from '../src/index';

/** Stands in for a signer's CMS: the local engine checks its place and size, not who signed. */
const FAKE_CMS = new Uint8Array([0x30, 3, 2, 1, 1]);
const INFO = '/Info 7 0 R';

const stream = (data: string, dict = '') =>
  `<< ${dict} /Length ${data.length} >>\nstream\n${data}\nendstream`;
const drawing = (data: string, more = '') =>
  stream(data, `/Type /XObject /Subtype /Form /BBox [0 0 200 30] ${more}`);
const look = (words: string) =>
  drawing(`BT /Helv 12 Tf 2 10 Td (${words}) Tj ET`, '/Resources 25 0 R');
const words = (text: string) => stream(`BT /Helv 14 Tf 40 700 Td (${text}) Tj ET`);
const widget = (y: number) =>
  `/Type /Annot /Subtype /Widget /F 4 /Rect [40 ${y} 240 ${y + 30}] /P 3 0 R`;

const FILE = {
  1: '<< /Type /Catalog /Pages 2 0 R /AcroForm 10 0 R /Metadata 8 0 R /DSS 50 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Contents 4 0 R /Annots 12 0 R /Resources 9 0 R >>',
  4: '[5 0 R]',
  5: words('The price is 100 euro'),
  6: '<< /Type /Font /Subtype /Type1 /BaseFont /Helvetica >>',
  7: '<< /Title (One) >>',
  8: stream('<x/>', '/Type /Metadata /Subtype /XML'),
  9: '<< /Font 26 0 R >>',
  10: '<< /Fields 13 0 R /SigFlags 3 /DA (/Helv 0 Tf 0 g) /DR 14 0 R >>',
  12: '[20 0 R 31 0 R 36 0 R 30 0 R 40 0 R 45 0 R]',
  13: '[20 0 R 32 0 R 36 0 R 30 0 R]',
  14: '<< /Font 26 0 R >>',
  // A field that is its own widget. The page, the form and the drawings share one list of fonts.
  20: `<< /FT /Tx /T (note) /V (Agreed) /DA (/Helv 12 Tf 0 g) /AP 24 0 R ${widget(600)} >>`,
  21: look('Agreed'),
  24: '<< /N 21 0 R >>',
  25: '<< /Font 26 0 R >>',
  26: '<< /Helv 6 0 R >>',
  30: `<< /FT /Sig /T (buyer) ${widget(500)} >>`,
  // A field with a widget below it.
  31: `<< /Parent 32 0 R /AP 33 0 R ${widget(560)} >>`,
  32: '<< /FT /Tx /T (answer) /V (Yes) /DA (/Helv 12 Tf 0 g) /Kids [31 0 R] >>',
  33: '<< /N 34 0 R >>',
  34: look('Yes'),
  // A checkbox, with a drawing for each state.
  35: drawing(''),
  36: `<< /FT /Btn /T (box) /V /Off /AS /Off /AP 37 0 R ${widget(460)} >>`,
  37: '<< /N 38 0 R >>',
  38: '<< /On 39 0 R /Off 35 0 R >>',
  39: drawing('0 0 9 9 re f'),
  // A comment and its popup, which point at each other.
  40: '<< /Type /Annot /Subtype /Square /Rect [300 600 380 660] /P 3 0 R /F 4 /AP 41 0 R /Popup 45 0 R /Contents (First) >>',
  41: '<< /N 42 0 R >>',
  42: drawing('0 0 80 30 re S'),
  45: '<< /Type /Annot /Subtype /Popup /Rect [400 600 500 660] /Parent 40 0 R >>',
  50: '<< /Type /DSS /Certs 51 0 R >>',
  51: '[52 0 R]',
  52: stream('certificate'),
} satisfies Objects;
type Held = keyof typeof FILE;
const held = Object.keys(FILE).map(Number) as Held[];

/** `n` as the file holds it, with `to` where it says `from`. */
const edited = (n: Held, from: string, to: string): Objects => {
  expect(FILE[n]).toContain(from);
  return { [n]: FILE[n].replace(from, to) };
};
/** The page's font, drawing the digit 1 as a 9. */
const otherFont = () => edited(6, '>>', '/Encoding << /Differences [49 /nine] >> >>');
const filled = () => ({ ...edited(20, 'Agreed', 'Refused'), 21: look('Refused') });

const CHANGES: [string, 'unchanged' | 'permitted' | 'forbidden', () => Objects][] = [
  ['nothing', 'unchanged', () => ({})],
  ['the document information', 'unchanged', () => edited(7, 'One', 'Two')],
  ['the metadata', 'unchanged', () => ({ 8: FILE[8].replace('<x/>', '<y/>') })],
  ['validation data', 'unchanged', () => ({ 51: '[52 0 R 60 0 R]', 60: stream('another') })],
  [
    "the form's flags and fonts",
    'unchanged',
    () => ({
      ...edited(10, '/SigFlags 3', '/SigFlags 1'),
      ...edited(14, '26 0 R', '<< /Helv 6 0 R /Zapf 60 0 R >>'),
      60: FILE[6],
    }),
  ],
  ["a field's value and drawing", 'permitted', filled],
  ["a field's drawing", 'permitted', () => ({ 21: look('Refused') })],
  [
    "a field's drawing, in a new object",
    'permitted',
    () => ({ 24: '<< /N 60 0 R >>', 60: look('No') }),
  ],
  ["a widget's drawing", 'permitted', () => ({ 34: look('No') })],
  ['the drawing of a state', 'permitted', () => ({ 39: drawing('0 0 5 5 re f') })],
  ["a comment's text", 'permitted', () => edited(40, 'First', 'Second')],
  ["a comment's popup", 'permitted', () => edited(45, '400', '410')],
  ["a comment's drawing", 'forbidden', () => ({ 42: drawing('0 0 70 20 re S') })],
  ["the page's text", 'forbidden', () => ({ 5: words('The price is 900 euro') })],
  ["the page's font", 'forbidden', otherFont],
  [
    "the page's font, beside a filled-in field",
    'forbidden',
    () => ({ ...otherFont(), ...filled() }),
  ],
  [
    "the page's font, beside a comment",
    'forbidden',
    () => ({ ...otherFont(), ...edited(40, 'First', 'Second') }),
  ],
  ['the resources of the drawings', 'forbidden', () => edited(25, '>>', '/ProcSet [/PDF] >>')],
];

describe('an object that is written again as it was', () => {
  let engine: Engine;
  let signed: Uint8Array;
  let opened = 0;

  const open = (bytes: Uint8Array) =>
    engine.open({ kind: 'bytes', id: `written-again-${++opened}`, bytes });
  const judged = async (objects: Objects) => {
    const doc = await open(append(signed, objects, INFO));
    try {
      return (await doc.signatures.analyze({ since: { signatureIndex: 0 } })).verdict;
    } finally {
      await doc.close();
    }
  };

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    const doc = await open(pdf(FILE, INFO));
    try {
      const { signingId, expectedVersion } = await doc.signatures.prepare({
        field: { kind: 'fqn', name: 'buyer' },
      });
      await doc.signatures.complete({ signingId, expectedVersion, cms: FAKE_CMS });
      signed = new Uint8Array(await doc.download());
    } finally {
      await doc.close();
    }
  });
  afterAll(async () => {
    await engine.destroy();
  });

  test.each(CHANGES)('beside a change of %s: %s, as without it', async (_, verdict, change) => {
    const changed = change();
    const rest = held.filter((n) => !(n in changed));
    const again = (numbers: number[]) =>
      Object.fromEntries(numbers.map((n) => [n, lastObjectBody(signed, n).trim()]));

    expect(await judged(changed)).toBe(verdict);
    expect(await judged({ ...again(rest), ...changed })).toBe(verdict);
    const byObject = new Map<number, string>();
    for (const n of rest) byObject.set(n, await judged({ ...again([n]), ...changed }));
    expect([...byObject].filter(([, other]) => other !== verdict)).toEqual([]);
  });
});
