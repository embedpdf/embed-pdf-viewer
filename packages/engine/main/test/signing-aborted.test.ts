/**
 * An aborted `prepare` leaves no signing pending: one that nobody has the id
 * of could never be completed or cancelled, and every write would be refused.
 */
import { readFile } from 'node:fs/promises';
import { resolve } from 'node:path';

import { isAbortError } from '@embedpdf/engine-core/runtime';
import { expect, test } from 'vitest';

import { createLocalEngine } from '../src/index';

const SIG = { kind: 'fqn', name: 'sig' } as const;
const TOTAL = { kind: 'fqn', name: 'group.total' } as const;

test('a prepare aborted at any moment is aborted whole, or hands its signing over', async () => {
  const bytes = new Uint8Array(
    await readFile(resolve(__dirname, 'fixtures', 'unsigned_sigfield.pdf')),
  );
  const engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
  try {
    const doc = await engine.open({ kind: 'bytes', bytes }, { scope: ['*'] });
    const announced: string[] = [];
    doc.events.on('signatures.prepared', (event) => announced.push(event.signingId));

    const handedOver: string[] = [];
    let aborted = 0;
    for (let turns = 0; turns <= 20; turns++) {
      const left = doc.signatures.prepare({ field: SIG });
      for (let turn = 0; turn < turns; turn++) await Promise.resolve();
      left.abort('left');
      try {
        const { signingId } = await left;
        handedOver.push(signingId);
        await doc.signatures.cancel(signingId);
      } catch (error) {
        expect(isAbortError(error)).toBe(true);
        aborted++;
      }
      // Refused with `SigningPending` while a signing is pending.
      await doc.forms.setValue(TOTAL, { value: `after ${turns}` });
    }

    expect(aborted).toBeGreaterThan(0);
    expect(handedOver.length).toBeGreaterThan(0);
    expect(announced).toEqual(handedOver);
    await doc.close();
  } finally {
    await engine.destroy();
  }
});
