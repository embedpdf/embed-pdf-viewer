/**
 * A signature field added after a signature, in forms that keep their list of fields in each
 * place a PDF allows: inside the form or an object of its own, in a form that is an object or
 * sits in the catalog.
 */
import type { DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { append, appendWholeRevisionSignature, pdf, type Objects } from './helpers/miniPdf';
import { createLocalEngine } from '../src/index';

/** Stands in for a signer's CMS: the local engine checks its place and size, not who signed. */
const FAKE_CMS = new Uint8Array([0x30, 3, 2, 1, 1]);
const SIGNATURE = { kind: 'fqn', name: 'approval' } as const;
const NOTE = { kind: 'fqn', name: 'note' } as const;
const LIST = 7;

const places = [
  { form: 'an object', list: 'inside it' },
  { form: 'an object', list: 'an object of its own' },
  { form: 'in the catalog', list: 'inside it' },
  { form: 'in the catalog', list: 'an object of its own' },
] as const;

let engine: Engine;
let opened = 0;
beforeAll(() => {
  engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

/**
 * One page with a text field and an empty signature field, and a store for validation data.
 * `added` is a field the list and the page hold as well.
 */
function objectsOf({ form, list }: (typeof places)[number], added = ''): Objects {
  const fields = `[5 0 R 6 0 R${added}]`;
  const own = list === 'an object of its own';
  const dictionary = `<< /Fields ${own ? `${LIST} 0 R` : fields} >>`;
  const widget = (y: number) =>
    `/Type /Annot /Subtype /Widget /Rect [20 ${y} 120 ${y + 20}] /P 3 0 R /F 4`;
  return {
    1: `<< /Type /Catalog /Pages 2 0 R /DSS 9 0 R /AcroForm ${form === 'an object' ? '4 0 R' : dictionary} >>`,
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: `<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Resources 8 0 R /Annots ${fields} >>`,
    4: form === 'an object' ? dictionary : 'null',
    5: `<< /FT /Tx /T (note) ${widget(20)} >>`,
    6: `<< /FT /Sig /T (approval) ${widget(60)} >>`,
    7: own ? fields : 'null',
    8: '<< /ProcSet [/PDF] >>',
    9: '<< /Type /DSS >>',
  };
}

const fileOf = (place: (typeof places)[number]) => pdf(objectsOf(place));

/** `bytes` with one more revision: what `body` does to the document, saved. */
async function next(bytes: Uint8Array, body: (doc: DocumentHandle) => Promise<unknown>) {
  const doc = await engine.open({ kind: 'bytes', id: `field-list-${++opened}`, bytes });
  try {
    await body(doc);
    return new Uint8Array(await doc.download());
  } finally {
    await doc.close();
  }
}

/** Sign `input`: an empty field, or a field the signing adds. */
const sign =
  (input: Parameters<DocumentHandle['signatures']['prepare']>[0]) =>
  async (doc: DocumentHandle) => {
    const { signingId, expectedVersion } = await doc.signatures.prepare(input);
    const result = await doc.signatures.complete({ signingId, expectedVersion, cms: FAKE_CMS });
    expect(result.status).toBe('completed');
  };

/** What the changes after the first signature are, as that signature sees them. */
async function judged(bytes: Uint8Array) {
  const doc = await engine.open({ kind: 'bytes', id: `field-list-${++opened}`, bytes });
  try {
    const { verdict, current } = await doc.signatures.analyze({ since: { signatureIndex: 0 } });
    return { verdict, refused: current.findings.filter((f) => f.verdict !== 'permitted') };
  } finally {
    await doc.close();
  }
}

const permitted = { verdict: 'permitted', refused: [] };

describe.each(places)('a form $form, its list of fields $list', (place) => {
  test.each([
    ['an approval signature', {}],
    ['a certification that allows signing', { certify: { permission: 2 } }],
  ] as const)('%s stays valid under the fields later signings add', async (_, first) => {
    let bytes = await next(fileOf(place), sign({ field: SIGNATURE, ...first }));
    bytes = await next(bytes, sign({ kind: 'timestamp' }));
    expect(await judged(bytes)).toEqual(permitted);
    bytes = await next(bytes, sign({ kind: 'signature' }));
    expect(await judged(bytes)).toEqual(permitted);
    bytes = await next(bytes, sign({ kind: 'timestamp' }));
    expect(await judged(bytes)).toEqual(permitted);
    bytes = await next(bytes, (doc) => doc.forms.setValue(NOTE, { value: 'after all of them' }));
    expect(await judged(bytes)).toEqual(permitted);
  });
});

describe.each(places)(
  'a form $form, its list of fields $list, and a timestamp other software made',
  (place) => {
    test('validation data after it keeps the earlier signature valid', async () => {
      const signed = await next(fileOf(place), sign({ field: SIGNATURE }));
      // Such a timestamp gives the page a copy of its resources, and writes nothing it leaves as it was.
      const [stamp, token, resources] = [50, 51, 52];
      const now = objectsOf(place);
      const grown = objectsOf(place, ` ${stamp} 0 R`);
      const changed = [1, 4, LIST].filter((n) => grown[n] !== now[n]);
      const stamped = appendWholeRevisionSignature(
        signed,
        token,
        {
          ...Object.fromEntries(changed.map((n) => [n, grown[n]!])),
          3: grown[3]!.replace('/Resources 8 0 R', `/Resources ${resources} 0 R`),
          [resources]: grown[8]!,
          [stamp]: `<< /Type /Annot /Subtype /Widget /FT /Sig /T (stamp) /F 132 /Rect [0 0 0 0] /P 3 0 R /V ${token} 0 R >>`,
        },
        'timestamp',
      );
      expect(await judged(stamped)).toEqual(permitted);
      const completed = await next(stamped, (doc) =>
        doc.signatures.addValidationInfo({ crls: [FAKE_CMS] }),
      );
      expect(completed.length).toBeGreaterThan(stamped.length);
      expect(await judged(completed)).toEqual(permitted);
    });
  },
);

describe.each(places.filter(({ list }) => list === 'an object of its own'))(
  'a form $form, its list of fields changed by hand',
  (place) => {
    const refused = {
      verdict: 'forbidden',
      refused: [
        {
          rule: 'acroform-housekeeping',
          verdict: 'forbidden',
          objectNumber: LIST,
          detail: '/AcroForm /Fields is not append-only',
        },
      ],
    };

    test.each([
      ['loses a field', '[6 0 R]'],
      ['has its fields in another order', '[6 0 R 5 0 R]'],
      ['has them in a list inside it', '[[5 0 R 6 0 R]]'],
    ])('a list that %s is forbidden', async (_, list) => {
      const signed = await next(fileOf(place), sign({ field: SIGNATURE }));
      expect(await judged(append(signed, { [LIST]: list }))).toEqual(refused);
    });
  },
);
