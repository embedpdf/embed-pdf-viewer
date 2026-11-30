/**
 * A field a signed signature locked, on a real engine: the form plugin hands the engine the whole
 * field, so the engine finds the lock by the field's name. `canFill()` is `false` for it and its
 * box is `disabled`, whether or not the field is marked read-only, in a file opened signed and
 * right after a signing in the same session.
 */
import { createKernel, type DocumentHandle, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import {
  ANYONE_FIELDS_PDF,
  ANYONE_FIELD_TOKENS,
  FIELD_LOCKS_PDF,
} from '@embedpdf/engine-core/conformance';
import type { FormFieldRef, PageRef } from '@embedpdf/engine-core/runtime';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { formPlugin } from '../src/form.plugin';
import { FormToken } from '../src/host-contract';

let engine: Engine;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });

/** A signature's bytes: the engine stores them and judges nothing by them. */
const PLACEHOLDER_CMS = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);

async function boot(
  bytes: Uint8Array,
  session: { scope: readonly string[]; identity: object } = { scope: ['*'], identity: {} },
) {
  let inner: DocumentHandle | null = null;
  // The engine, with the handle the kernel opens kept: the test signs through it.
  const keeping = new Proxy(engine, {
    get(target, prop) {
      if (prop === 'open') {
        return async (...args: Parameters<Engine['open']>) => (inner = await target.open(...args));
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const kernel = createKernel({
    engine: keeping,
    plugins: [interactionPlugin(), annotationPlugin(), formPlugin()],
  });
  const id = `locks-${Math.random()}`;
  await kernel.documents.open({ kind: 'bytes', id, bytes }, {
    scope: [...session.scope],
    identity: session.identity,
  } as never);
  const form = kernel.capability(FormToken);
  await form.refresh();
  const page = kernel.documents.getPage(0, id)!.ref as PageRef;
  await form.ensureLoaded(page);
  const doc = inner as DocumentHandle | null;
  if (!doc) throw new Error('the document did not open');
  /** The box of a field as the form layer draws it. */
  const boxOf = (name: string) =>
    form.listWidgets(page).find((item) => form.get(item.fieldRef)?.name === name)!;
  return { kernel, form, doc, boxOf };
}

describe('a field a signature locked, on a real engine', () => {
  it('is closed in a file opened signed, though nothing marks it read-only', async () => {
    const session = await boot(FIELD_LOCKS_PDF.slice());
    try {
      const { form, boxOf } = session;
      // The lock is another producer's: the fields it covers carry no read-only flag.
      for (const name of ['text', 'open_sig']) {
        expect(form.get(ref(name))).toMatchObject({
          readOnly: false,
          lockedBy: { signatureIndex: 0, source: 'fieldmdp' },
        });
        expect(form.canFill(ref(name))).toBe(false);
        expect(boxOf(name)).toMatchObject({ canFill: false, disabled: true, yours: false });
      }
      // The fields no signature locked are the user's.
      for (const name of ['free', 'free_sig']) {
        expect(form.get(ref(name))!.lockedBy).toBeNull();
        expect(form.canFill(ref(name))).toBe(true);
        expect(boxOf(name)).toMatchObject({ canFill: true, disabled: false, yours: true });
      }
      // A write to the locked field is refused here, before the engine refuses it.
      await expect(form.setValue(ref('text'), { value: 'late' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await form.setValue(ref('free'), { value: 'still open' });
      expect(form.getValue(ref('free'))).toEqual({ value: 'still open' });
    } finally {
      await session.kernel.destroy();
    }
  });

  it('closes right after a signing in the same session, and the open fields stay open', async () => {
    const token = ANYONE_FIELD_TOKENS.dana;
    const dana = await boot(ANYONE_FIELDS_PDF.slice(), {
      scope: [...token.scope, 'doc.forms.read'],
      identity: token.identity,
    });
    try {
      const { form, doc, boxOf } = dana;
      await form.setValue(ref('reference'), { value: 'PO-7' });
      await form.setValue(ref('dana_name'), { value: 'Dana Smith' });
      for (const name of ['reference', 'dana_name', 'notes']) {
        expect(form.canFill(ref(name))).toBe(true);
        expect(boxOf(name)).toMatchObject({ canFill: true, disabled: false });
      }

      // Dana signs: her signature locks her own fields and what she filled in for anyone.
      const prepared = await doc.signatures.prepare({ field: ref('dana_sig') });
      await doc.signatures.complete({
        signingId: prepared.signingId,
        cms: PLACEHOLDER_CMS,
        expectedVersion: prepared.expectedVersion,
      });
      // At once, before the form has read its fields again: the engine's answer is the lock's.
      for (const name of ['reference', 'dana_name']) {
        expect(form.canFill(ref(name))).toBe(false);
        expect(boxOf(name)).toMatchObject({ canFill: false, disabled: true, yours: false });
      }
      // The field anyone fills in that she left empty stays open, for her and the next signer.
      expect(form.canFill(ref('notes'))).toBe(true);
      expect(boxOf('notes')).toMatchObject({ canFill: true, disabled: false, yours: true });

      // And once it has: the fields say which signature locked them, and the answers hold.
      await vi.waitFor(() =>
        expect(form.get(ref('reference'))!.lockedBy).toEqual({
          signatureIndex: 0,
          source: 'fieldmdp',
        }),
      );
      for (const name of ['reference', 'dana_name']) {
        expect(form.canFill(ref(name))).toBe(false);
        expect(boxOf(name)).toMatchObject({ canFill: false, disabled: true, yours: false });
      }
      expect(boxOf('notes')).toMatchObject({ canFill: true, disabled: false, yours: true });
      await expect(form.setValue(ref('reference'), { value: 'PO-8' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
    } finally {
      await dana.kernel.destroy();
    }
  });
});
