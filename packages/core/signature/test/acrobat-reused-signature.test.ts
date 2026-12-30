/**
 * Files where one signature is the value of more than one field, each one judged by Acrobat
 * (`observations.json`, compiled from Acrobat's own output; see the fixtures' README).
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createLocalEngine } from '@embedpdf/engine';
import type { Engine } from '@embedpdf/engine-core/runtime';

import { documentVerdict, validateSignatures } from '../src/index';

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../engine/main/test/fixtures/signature-reused',
);

interface Observation {
  file: string;
  sha256: string;
  /** Acrobat's `signatureValidate()`: 4 is valid and trusted, 2 is invalid. */
  signatures: { field: string; status: 2 | 4 }[];
}

const observations: { cases: Observation[] } = JSON.parse(
  await readFile(resolve(fixtures, 'observations.json'), 'utf8'),
);

/** Signatures Acrobat keeps valid and the engine doesn't: it replays what follows a certification. */
const STRICTER = new Set(['certified-p2+reused-in-empty-field+seller.pdf sender']);

describe('one signature in more than one field, as Acrobat judges it', () => {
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
      const verdicts = await validateSignatures(doc);
      const read = Object.fromEntries(
        verdicts.map(({ signature, summary }) => [signature.fieldName, summary === 'invalid']),
      );
      expect(read).toEqual(
        Object.fromEntries(
          signatures.map(({ field, status }) => [
            field,
            status === 2 || STRICTER.has(`${file} ${field}`),
          ]),
        ),
      );
      const altered = signatures.some(({ status }) => status === 2);
      expect(documentVerdict(verdicts)?.summary === 'invalid').toBe(altered);
    } finally {
      await doc.close();
    }
  });
});
