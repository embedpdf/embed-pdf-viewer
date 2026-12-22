/**
 * Files that add one thing after a signature, each one judged by Acrobat (`observations.json`,
 * compiled from Acrobat's own output; see the fixtures' README): a field added under a lock that
 * covers its name, and a page that has a comment.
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
  '../../../engine/main/test/fixtures/signature-later-changes',
);

interface Observation {
  file: string;
  sha256: string;
  /** Acrobat's `signatureValidate()`: 4 is valid and trusted, 2 is invalid. */
  signatures: { field: string; status: 2 | 4; statusText: string }[];
}

const observations: { cases: Observation[] } = JSON.parse(
  await readFile(resolve(fixtures, 'observations.json'), 'utf8'),
);

describe('what may follow a signature, as Acrobat judges it', () => {
  let engine: Engine;

  beforeAll(() => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(async () => {
    await engine.destroy();
  });

  test.each(observations.cases)('$file', async (observed) => {
    const bytes = new Uint8Array(await readFile(resolve(fixtures, observed.file)));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(observed.sha256);
    const doc = await engine.open({ kind: 'bytes', id: observed.file, bytes });
    try {
      const verdicts = await validateSignatures(doc);
      const read = Object.fromEntries(
        verdicts.map((verdict) => {
          expect(verdict.integrity).toBe('valid');
          expect(verdict.cryptography).toBe('valid');
          const { modifications } = verdict;
          const allowed =
            modifications.verdict === 'unchanged' || modifications.verdict === 'permitted';
          return [verdict.signature.fieldName, allowed ? 'valid' : modifications.verdict];
        }),
      );
      expect(read).toEqual(
        Object.fromEntries(
          observed.signatures.map(({ field, status }) => [
            field,
            status === 4 ? 'valid' : 'forbidden',
          ]),
        ),
      );
    } finally {
      await doc.close();
    }
  });
});
