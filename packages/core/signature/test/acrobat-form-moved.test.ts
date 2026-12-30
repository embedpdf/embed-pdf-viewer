/**
 * Files whose form moves or changes after a signature, each one judged by Acrobat (`observations.json`,
 * compiled from Acrobat's own output; see the fixtures' README).
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createLocalEngine } from '@embedpdf/engine';
import type { Engine } from '@embedpdf/engine-core/runtime';

import { validateSignatures } from '../src/index';

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../engine/main/test/fixtures/signature-form-moved',
);

interface Observation {
  file: string;
  sha256: string;
  /** Acrobat's `signatureValidate()`: 4 is valid and trusted, 3 is valid with an unknown signer, 2 is invalid. */
  signatures: { field: string; status: 2 | 3 | 4 }[];
}

const observations: { cases: Observation[] } = JSON.parse(
  await readFile(resolve(fixtures, 'observations.json'), 'utf8'),
);

/** Files whose buyer Acrobat keeps valid and the engine doesn't: a form may not
 * lose a field, wherever it is kept, and its fonts only change along with it. */
const STRICTER = new Set(['form-object+to-held-object-lost.pdf', 'form-object+other-font.pdf']);

describe('a form that moves after a signature, as Acrobat judges it', () => {
  let engine: Engine;

  beforeAll(() => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(async () => {
    await engine.destroy();
  });

  test.each(observations.cases)('$file', async ({ file, sha256, signatures }) => {
    const bytes = new Uint8Array(await readFile(resolve(fixtures, file)));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
    const doc = await engine.open({ kind: 'bytes', id: file, bytes });
    try {
      const read = Object.fromEntries(
        (await validateSignatures(doc))
          .filter(({ signature }) => signature.signed)
          .map(({ signature, integrity, cryptography, modifications }) => {
            expect([integrity, cryptography]).toEqual(['valid', 'valid']);
            return [signature.fieldName, modifications.verdict === 'forbidden'];
          }),
      );
      expect(read).toEqual(
        Object.fromEntries(
          signatures.map(({ field, status }) => [
            field,
            status === 2 || (field === 'buyer' && STRICTER.has(file)),
          ]),
        ),
      );
    } finally {
      await doc.close();
    }
  });
});
