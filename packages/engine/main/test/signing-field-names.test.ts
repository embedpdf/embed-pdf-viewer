/** The name of the field a signing with no field of its own is given, in forms no API here makes. */
import { afterAll, beforeAll, expect, test } from 'vitest';
import type { Engine } from '@embedpdf/engine-core/runtime';

import { pdf } from './helpers/miniPdf';
import { createLocalEngine } from '../src/index';

let engine: Engine;
let opened = 0;
beforeAll(() => {
  engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

/** A document of one page whose form holds `entries`, each at the top. */
const formOf = (entries: string[]) =>
  pdf({
    1: '<< /Type /Catalog /Pages 2 0 R /AcroForm 4 0 R >>',
    2: '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    3: '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 200 200] >>',
    4: `<< /Fields [${entries.map((_, index) => `${index + 5} 0 R`).join(' ')}] >>`,
    ...Object.fromEntries(entries.map((entry, index) => [index + 5, entry])),
  });

const named = (count: number, entry: (name: string) => string, prefix = 'Signature') =>
  Array.from({ length: count }, (_, index) => entry(`${prefix}${index + 1}`));
const textField = (name: string) => `<< /FT /Tx /T (${name}) >>`;
const emptyGroup = (name: string) => `<< /T (${name}) /Kids [] >>`;

async function nameGiven(bytes: Uint8Array, kind: 'signature' | 'timestamp') {
  const doc = await engine.open({ kind: 'bytes', id: `field-names-${++opened}`, bytes });
  try {
    const prepared = await doc.signatures.prepare({ kind });
    await doc.signatures.cancel(prepared.signingId);
    return prepared.field;
  } finally {
    await doc.close();
  }
}

test('a group of fields holds its name, also when it is empty', async () => {
  expect(await nameGiven(formOf(named(70, emptyGroup)), 'signature')).toEqual({
    kind: 'fqn',
    name: 'Signature71',
  });
  expect(await nameGiven(formOf(named(70, emptyGroup, 'Timestamp')), 'timestamp')).toEqual({
    kind: 'fqn',
    name: 'Timestamp71',
  });
});

test('the engine stops looking for a name after 1000 of them', async () => {
  expect(await nameGiven(formOf(named(999, textField)), 'signature')).toEqual({
    kind: 'fqn',
    name: 'Signature1000',
  });
  await expect(nameGiven(formOf(named(1000, textField)), 'signature')).rejects.toMatchObject({
    code: 'SignatureRefused',
    message: expect.stringContaining('refused 1000 names'),
  });
});
