/**
 * A document's events come in the order of the calls that caused them, and
 * before each call's own answer. A signing that was announced ahead of the
 * cancel asked before it would look cancelled itself. Reads asked first make
 * the answers come right after each other, with no time in between.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { expect, test } from 'vitest';

import { createLocalEngine } from '../src/index';

const SIG = { kind: 'fqn', name: 'sig' } as const;

test.each([0, 1, 2, 8])('a signing is announced in its turn, behind %i reads', async (reads) => {
  const bytes = new Uint8Array(
    await readFile(resolve(__dirname, 'fixtures', 'unsigned_sigfield.pdf')),
  );
  const engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  try {
    const doc = await engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
    const seen: string[] = [];
    doc.events.on('metadata.updated', () => seen.push('updated'));
    doc.events.on('signatures.prepared', (event) => seen.push(`prepared ${event.signingId}`));
    doc.events.on('signatures.cancelled', (event) => seen.push(`cancelled ${event.signingId}`));
    const read = () => Promise.all(Array.from({ length: reads }, () => doc.pages.list()));
    const prepare = async () => {
      const { signingId } = await doc.signatures.prepare({ field: SIG });
      seen.push(`answered ${signingId}`);
      return signingId;
    };

    const [, , first] = await Promise.all([
      read(),
      doc.metadata.update({ title: 'Signed' }),
      prepare(),
    ]);
    const [, , second] = await Promise.all([read(), doc.signatures.cancel(first), prepare()]);
    expect(seen).toEqual([
      'updated',
      `prepared ${first}`,
      `answered ${first}`,
      `cancelled ${first}`,
      `prepared ${second}`,
      `answered ${second}`,
    ]);

    await doc.signatures.cancel(second);
    await doc.close();
  } finally {
    await engine.destroy();
  }
});

test('a document closed after prepare has no more signing events to deliver', async () => {
  const bytes = new Uint8Array(
    await readFile(resolve(__dirname, 'fixtures', 'unsigned_sigfield.pdf')),
  );
  const engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  try {
    const doc = await engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
    const seen: string[] = [];
    doc.events.on('signatures.prepared', () => seen.push('prepared'));
    const pending = doc.signatures.prepare({ field: SIG });
    await doc.close();
    seen.push('closed');
    await pending;
    expect(seen).toEqual(['prepared', 'closed']);
  } finally {
    await engine.destroy();
  }
});
