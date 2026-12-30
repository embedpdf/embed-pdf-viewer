/** One signing signs one field, whatever the file's other fields refer to. */
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import type { Engine, SignaturePrepareInput } from '@embedpdf/engine-core/runtime';

import { append, pdf, type Objects } from './helpers/miniPdf';
import { createLocalEngine } from '../src/index';

const signatureField = (name: string, extra = '') =>
  `<< /Type /Annot /Subtype /Widget /FT /Sig /T (${name}) /Rect [10 10 100 40] /P 3 0 R${extra} >>`;
const OBJECTS: Objects = {
  1: '<< /Type /Catalog /Pages 2 0 R /AcroForm 4 0 R >>',
  2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] /Annots [5 0 R 6 0 R] >>',
  4: '<< /Fields [5 0 R 6 0 R] >>',
  5: signatureField('buyer'),
  6: signatureField('initials'),
};
/** The number the first object added to the file gets. */
const NEXT = 7;
const value = (objectNumber: number) => ` /V ${objectNumber} 0 R`;
const BUYER: SignaturePrepareInput = { field: { kind: 'fqn', name: 'buyer' } };

describe.each(['wasm', 'native'] as const)('one signing, one field (%s)', (prefer) => {
  let engine: Engine;
  let opened = 0;
  beforeAll(() => {
    engine = createLocalEngine({ runtime: { prefer } });
  });
  afterAll(async () => {
    await engine.destroy();
  });
  const open = (bytes: Uint8Array) =>
    engine.open({ kind: 'bytes', id: `one-field-${prefer}-${++opened}`, bytes });

  /** What a refused signing leaves: nothing signed, nothing pending, and the other field signable. */
  async function refusal(bytes: Uint8Array, input: SignaturePrepareInput) {
    const doc = await open(bytes);
    try {
      const error = await doc.signatures.prepare(input).then(
        () => null,
        (reason: unknown) => reason,
      );
      const { signatures } = await doc.signatures.list();
      expect(signatures.filter((signature) => signature.signed)).toEqual([]);
      if (error) {
        const next = await doc.signatures.prepare({ field: { kind: 'fqn', name: 'initials' } });
        await doc.signatures.cancel(next.signingId);
      }
      return error;
    } finally {
      await doc.close();
    }
  }
  const refused = {
    code: 'SignatureRefused',
    message: expect.stringContaining('also sign the field "initials"'),
  };

  test('a field that refers to the object the signature would become refuses the signing', async () => {
    const field = signatureField('initials', value(NEXT));
    expect(await refusal(pdf({ ...OBJECTS, 6: field }), BUYER)).toMatchObject(refused);
    // Written in a later update of the file, it is the same.
    expect(await refusal(append(pdf(OBJECTS), { 6: field }), BUYER)).toMatchObject(refused);
  });

  test('so does one that takes it over from its parent', async () => {
    const grouped = pdf({
      ...OBJECTS,
      4: '<< /Fields [5 0 R 7 0 R] >>',
      6: `<< /Type /Annot /Subtype /Widget /Parent 7 0 R /T (initials) /Rect [10 10 100 40] /P 3 0 R >>`,
      7: '<< /FT /Sig /T (group) /Kids [6 0 R] /V 8 0 R >>',
    });
    const doc = await open(grouped);
    try {
      await expect(doc.signatures.prepare(BUYER)).rejects.toMatchObject({
        code: 'SignatureRefused',
        message: expect.stringContaining('also sign the field "group.initials"'),
      });
    } finally {
      await doc.close();
    }
  });

  test('a signing that makes its own field is refused too', async () => {
    // The field takes the first number and an appearance it doesn't keep the second.
    const field = signatureField('initials', value(NEXT + 2));
    for (const kind of ['signature', 'timestamp'] as const) {
      expect(await refusal(pdf({ ...OBJECTS, 6: field }), { kind })).toMatchObject(refused);
    }
  });

  describe('fields written directly in the list, which have no object of their own', () => {
    const SIGNED = 7;
    const direct = (name: string, objectNumber: number) =>
      `<< /FT /Sig /T (${name}) ${value(objectNumber)} >>`;
    /** `early` is signed. The next signature becomes object 8. */
    const fileWith = (...fields: string[]) =>
      pdf({
        ...OBJECTS,
        4: `<< /Fields [5 0 R 6 0 R ${direct('early', SIGNED)} ${fields.join(' ')}] >>`,
        [SIGNED]:
          '<< /Type /Sig /Filter /Adobe.PPKLite /SubFilter /adbe.pkcs7.detached /ByteRange [0 10 20 10] /Contents <3003020101> >>',
      });

    test('one that the signature would sign too refuses the signing', async () => {
      const doc = await open(fileWith(direct('late', SIGNED + 1)));
      try {
        await expect(doc.signatures.prepare(BUYER)).rejects.toMatchObject({
          code: 'SignatureRefused',
          message: expect.stringContaining('also sign the field "late"'),
        });
        const { signatures } = await doc.signatures.list();
        expect(signatures.filter((s) => s.signed).map((s) => s.fieldName)).toEqual(['early']);
      } finally {
        await doc.close();
      }
    });

    test('those that were signed before are no obstacle', async () => {
      const doc = await open(fileWith(direct('again', SIGNED)));
      try {
        const prepared = await doc.signatures.prepare(BUYER);
        expect(await doc.signatures.cancel(prepared.signingId)).toEqual({ status: 'cancelled' });
      } finally {
        await doc.close();
      }
    });
  });

  test('a field that refers to some other object the file lacks is no obstacle', async () => {
    const doc = await open(pdf({ ...OBJECTS, 6: signatureField('initials', value(90)) }));
    try {
      const prepared = await doc.signatures.prepare(BUYER);
      expect(await doc.signatures.cancel(prepared.signingId)).toEqual({ status: 'cancelled' });
    } finally {
      await doc.close();
    }
  });
});
