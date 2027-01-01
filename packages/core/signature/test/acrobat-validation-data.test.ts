/**
 * What follows the last signature, each file judged by Acrobat (`observations.json`, compiled from
 * Acrobat's own output; see the fixtures' README). Validation data and the entries written beside
 * it are no change of the document. A filled-in field and a comment are.
 */
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';
import { createLocalEngine } from '@embedpdf/engine';
import type { Engine } from '@embedpdf/engine-core/runtime';

import { documentVerdict, validateSignatures, type ModificationsVerdict } from '../src/index';

const fixtures = resolve(
  dirname(fileURLToPath(import.meta.url)),
  '../../../engine/main/test/fixtures',
);

interface Observation {
  file: string;
  sha256: string;
  signatures: { field: string; statusText: string }[];
}

const observationsIn = async (folder: string): Promise<Observation[]> =>
  JSON.parse(await readFile(resolve(fixtures, folder, 'observations.json'), 'utf8')).cases;

const cases = await observationsIn('signature-validation-data');
const longTerm = await observationsIn('signature-long-term');

/** Acrobat's sentence about the document, as the verdict that says the same. */
function verdictIn(statusText: string): ModificationsVerdict {
  if (/altered or corrupted/.test(statusText)) return 'forbidden';
  if (/has not been modified/i.test(statusText)) return 'unchanged';
  if (/subsequent changes|are permitted/.test(statusText)) return 'permitted';
  throw new Error(`Acrobat said something else: ${statusText}`);
}

/** Where the engine says something else, and why is in the README. */
const DIFFERENT: Record<string, ModificationsVerdict> = {
  'certified-p2+validation-data.pdf': 'unchanged',
  'signed+look-of-unsigned-field.pdf': 'permitted',
  'signed+field-drawing.pdf': 'permitted',
  'signed+field-drawing-and-field-again.pdf': 'permitted',
  'signed+validation-data-and-field-drawing.pdf': 'permitted',
  'signed+page-text-again.pdf': 'unchanged',
  'signed+page-font-again.pdf': 'unchanged',
};

/** Where something in the document changed, and a later revision restored it. */
const RESTORED = new Set(['signed+fill-and-back.pdf']);

describe('what follows the last signature, as Acrobat judges it', () => {
  let engine: Engine;

  beforeAll(() => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  });
  afterAll(async () => {
    await engine.destroy();
  });

  async function verdictsOf(folder: string, { file, sha256 }: Observation) {
    const bytes = new Uint8Array(await readFile(resolve(fixtures, folder, file)));
    expect(createHash('sha256').update(bytes).digest('hex')).toBe(sha256);
    const doc = await engine.open({ kind: 'bytes', id: file, bytes });
    try {
      return await validateSignatures(doc);
    } finally {
      await doc.close();
    }
  }

  test.each(cases)('$file', async (observed) => {
    const { last, complete } = documentVerdict(
      await verdictsOf('signature-validation-data', observed),
    )!.coverage;
    const said = observed.signatures.find(({ field }) => field === last.signature.fieldName)!;
    const expected = DIFFERENT[observed.file] ?? verdictIn(said.statusText);
    expect(last.modifications.verdict, last.modifications.detail).toBe(expected);
    // Something still follows the signature, whatever it is.
    expect(complete).toBe(false);
    expect(last.modifications.laterRevisions).toBeGreaterThan(0);
    expect(last.modifications.undone).toBe(RESTORED.has(observed.file) || undefined);
  });

  // The same data as Acrobat and pyHanko write it. They touch more than the store: Acrobat also
  // writes the document information, the metadata and the form, and pyHanko objects that didn't
  // change.
  test.each(
    longTerm.filter(({ file }) =>
      [
        'acrobat-lt.pdf',
        'acrobat-lta.pdf',
        'acrobat-lta+acrobat-timestamp.pdf',
        'ours-b-t+lt-no-vri.pdf',
        'ours-b-t+lt-no-vri+lta.pdf',
      ].includes(file),
    ),
  )('$file, made by other software', async (observed) => {
    const { last } = documentVerdict(await verdictsOf('signature-long-term', observed))!.coverage;
    const said = observed.signatures.find(({ field }) => field === last.signature.fieldName)!;
    expect(verdictIn(said.statusText)).toBe('unchanged');
    expect(last.modifications).toMatchObject({ verdict: 'unchanged', laterRevisions: 1 });
    expect(last.modifications.undone).toBeUndefined();
  });
});
