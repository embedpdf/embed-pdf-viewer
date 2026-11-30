/**
 * A signature field an earlier signature locked, with the real plugins on a real engine: the
 * signature plugin asks about the whole field, so the engine finds the lock by the field's name.
 * `canSign()` and `canFill()` are `false` for it, signing it and drawing a mark into it are
 * refused before anything starts, and an armed mark over it does nothing and stays armed. A
 * signature field no signature locked takes the mark.
 */
import { createKernel, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { BANDS_PNG, FIELD_LOCKS_PDF } from '@embedpdf/engine-core/conformance';
import type { FormFieldRef, PageRef } from '@embedpdf/engine-core/runtime';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { AnnotationToken } from '@embedpdf/plugin-annotation/contract/host';
import { formPlugin } from '@embedpdf/plugin-form';
import { FormToken } from '@embedpdf/plugin-form/contract/host';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract/host';
import { stampPlugin } from '@embedpdf/plugin-stamp';
import { StampToken } from '@embedpdf/plugin-stamp/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SIGNATURES_LIBRARY_KIND, SignatureToken } from '../src/contract';
import { signaturePlugin } from '../src/signature.plugin';

let engine: Engine;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });

async function boot() {
  const kernel = createKernel({
    engine,
    plugins: [
      interactionPlugin(),
      annotationPlugin(),
      stampPlugin(),
      formPlugin(),
      signaturePlugin({ mode: 'visual' }),
    ],
  });
  const id = `locks-${Math.random()}`;
  await kernel.documents.open({ kind: 'bytes', id, bytes: FIELD_LOCKS_PDF.slice() }, {
    scope: ['*'],
    identity: {},
  } as never);
  const form = kernel.capability(FormToken);
  const annotation = kernel.capability(AnnotationToken);
  const interaction = kernel.capability(InteractionToken);
  const stamp = kernel.capability(StampToken);
  const signature = kernel.capability(SignatureToken);
  await form.refresh();
  await annotation.whenSynced();
  const page = kernel.documents.getPage(0, id)!.ref as PageRef;
  await form.ensureLoaded(page);
  /** The box of a field as the form layer draws it. */
  const boxOf = (name: string) =>
    form.listWidgets(page).find((item) => form.get(item.fieldRef)?.name === name)!;
  /** The middle of a field's box, on the page. */
  const middleOf = (name: string) => {
    const { rect } = boxOf(name);
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  };
  const pointer = (phase: 'move' | 'down' | 'up', point: { x: number; y: number }) =>
    interaction.dispatchPointer({
      phase,
      viewport: { x: 0, y: 0 },
      page: { ref: page, point },
      modifiers: { shift: false, alt: false, ctrl: false, meta: false },
    });
  /** The stamps on the page, as the annotation plugin holds them. */
  const stamps = () =>
    annotation.listPageItems(page).flatMap((item) => {
      const placed = item.source === 'ghost' ? undefined : item.annotation;
      return placed?.subtype === 'stamp' ? [placed] : [];
    });
  return { kernel, form, annotation, stamp, signature, page, boxOf, middleOf, pointer, stamps };
}

describe('a signature field an earlier signature locked', () => {
  it('is not the user’s to sign or to draw a mark into, and an armed mark over it does nothing', async () => {
    const session = await boot();
    try {
      const { form, annotation, stamp, signature, page, boxOf, middleOf, pointer, stamps } =
        session;
      // Locked by the signed signature's lock, with no read-only flag to say so.
      expect(form.get(ref('open_sig'))).toMatchObject({
        readOnly: false,
        lockedBy: { signatureIndex: 0, source: 'fieldmdp' },
      });
      expect(signature.canSign(ref('open_sig'))).toBe(false);
      expect(signature.canFill(ref('open_sig'))).toBe(false);
      expect(boxOf('open_sig')).toMatchObject({ canFill: false, disabled: true, yours: false });
      // The one no signature locked is the user's.
      expect(signature.canSign(ref('free_sig'))).toBe(true);
      expect(signature.canFill(ref('free_sig'))).toBe(true);
      expect(boxOf('free_sig')).toMatchObject({ canFill: true, disabled: false, yours: true });

      // From code: refused before anything starts.
      await expect(
        signature.fillField(ref('open_sig'), { source: BANDS_PNG }),
      ).rejects.toMatchObject({ code: 'permission-denied' });

      const { library } = await stamp.createLibrary('Dana Smith', {
        kind: SIGNATURES_LIBRARY_KIND,
      });
      const { asset } = await stamp.createAsset({
        libraryId: library.id,
        name: 'signature',
        source: BANDS_PNG,
      });
      const filled: FormFieldRef[] = [];
      signature.onFilled((event) => filled.push(event.field));
      await stamp.armAsset(asset.id);

      // Over the locked field: no preview in it, and a click places nothing and keeps the mark.
      pointer('move', middleOf('open_sig'));
      expect(annotation.getImageGhost(page)).toBeNull();
      pointer('down', middleOf('open_sig'));
      pointer('up', middleOf('open_sig'));
      expect(stamp.getArmedAsset()?.id).toBe(asset.id);
      expect(stamps()).toHaveLength(0);
      expect(filled).toEqual([]);

      // Over the open one: the preview sits in it, and the click draws the mark there.
      pointer('move', middleOf('free_sig'));
      const { rect } = boxOf('free_sig');
      const preview = annotation.getImageGhost(page)!.box;
      expect(preview.x).toBeGreaterThanOrEqual(rect.x);
      expect(preview.x + preview.width).toBeLessThanOrEqual(rect.x + rect.width);
      pointer('down', middleOf('free_sig'));
      pointer('up', middleOf('free_sig'));
      await vi.waitFor(() => expect(filled).toEqual([form.get(ref('free_sig'))!.ref]));
      expect(stamp.getArmedAsset()).toBeNull();
      expect(stamps()).toHaveLength(0);
    } finally {
      await session.kernel.destroy();
    }
  });
});
