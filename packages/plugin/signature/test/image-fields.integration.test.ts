/**
 * An armed mark over push buttons, with the real plugins on a real engine: the form plugin says
 * which box is an image field's (the button's `takesImage`), and the click follows it. Over an
 * image field the mark goes in as its picture and the tool disarms. Over a button that only
 * shows a picture, a logo, nothing is filled: the click is the stamp tool's, so the mark lands
 * on the page as a stamp and the logo stays as it was. While the mark hovers a field it goes
 * into, its preview sits in the field's box and the box shows no placeholder under it.
 */
import { createKernel, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { BANDS_PNG, IMAGE_FIELD_PDF } from '@embedpdf/engine-core/conformance';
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
  const id = `marks-${Math.random()}`;
  await kernel.documents.open({ kind: 'bytes', id, bytes: IMAGE_FIELD_PDF.slice() }, {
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
  /** The middle of a field's first box, on the page. */
  const middleOf = (name: string) => {
    const number = form.get(ref(name))!.widgets[0]!.objectNumber;
    const { rect } = form.listWidgets(page).find((item) => item.annotObjectNumber === number)!;
    return { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 };
  };
  const pointer = (phase: 'move' | 'down' | 'up', point: { x: number; y: number }) =>
    interaction.dispatchPointer({
      phase,
      viewport: { x: 0, y: 0 },
      page: { ref: page, point },
      modifiers: { shift: false, alt: false, ctrl: false, meta: false },
    });
  const click = (point: { x: number; y: number }) => {
    for (const phase of ['move', 'down', 'up'] as const) pointer(phase, point);
  };
  const hover = (point: { x: number; y: number }) => pointer('move', point);
  /** The stamps on the page, as the annotation plugin holds them. */
  const stamps = () =>
    annotation.listPageItems(page).flatMap((item) => {
      const placed = item.source === 'ghost' ? undefined : item.annotation;
      return placed?.subtype === 'stamp' ? [placed] : [];
    });
  /** The box of a field as the form layer draws it. */
  const boxOf = (name: string) =>
    form.listWidgets(page).find((item) => form.get(item.fieldRef)?.name === name)!;
  return {
    kernel,
    form,
    annotation,
    interaction,
    stamp,
    signature,
    page,
    middleOf,
    click,
    hover,
    stamps,
    boxOf,
  };
}

describe('an armed mark over push buttons', () => {
  it('goes into an image field, and lands as a stamp over a button that only shows a picture', async () => {
    const session = await boot();
    try {
      const { form, stamp, signature, middleOf, click, stamps } = session;
      const { library } = await stamp.createLibrary('Dana Smith', {
        kind: SIGNATURES_LIBRARY_KIND,
      });
      const { asset } = await stamp.createAsset({
        libraryId: library.id,
        name: 'initials',
        source: BANDS_PNG,
      });
      const filled: FormFieldRef[] = [];
      signature.onFilled((event) => filled.push(event.field));

      // The logo: a picture in a box that shows it alone, and no press. No image field.
      expect(form.get(ref('logo'))).toMatchObject({ hasImage: true, takesImage: false });
      expect(form.getWidgetAt(session.page, middleOf('logo'))).toMatchObject({ imageBox: false });
      await stamp.armAsset(asset.id);
      click(middleOf('logo'));
      await vi.waitFor(() => expect(stamps()).toHaveLength(1));
      // On the page, over the button: a stamp, where the click was.
      const { x, y } = middleOf('logo');
      const { rect } = stamps()[0]!;
      expect(rect.x).toBeLessThan(x);
      expect(rect.x + rect.width).toBeGreaterThan(x);
      expect(rect.y).toBeLessThan(y);
      expect(rect.y + rect.height).toBeGreaterThan(y);
      // Nothing was put into the button, and the mark stays armed for the next stamp.
      expect(filled).toEqual([]);
      expect(stamp.getArmedAsset()?.id).toBe(asset.id);

      // Acrobat's image field: the same click puts the mark in as its picture.
      expect(form.get(ref('Image10_af_image'))).toMatchObject({
        hasImage: false,
        takesImage: true,
      });
      click(middleOf('Image10_af_image'));
      await vi.waitFor(() =>
        expect(form.get(ref('Image10_af_image'))).toMatchObject({ hasImage: true }),
      );
      await vi.waitFor(() => expect(filled).toHaveLength(1));
      expect(stamps()).toHaveLength(1);
      expect(stamp.getArmedAsset()).toBeNull();

      // From code the same rule holds: a mark for the logo is refused.
      await expect(
        signature.placeMark({ assetId: asset.id }, { field: ref('logo') }),
      ).rejects.toMatchObject({ code: 'invalid-input' });
      expect(form.get(ref('logo'))).toMatchObject({ hasImage: true, takesImage: false });
    } finally {
      await session.kernel.destroy();
    }
  });

  it('shows its preview in a field it goes into, and that box shows no placeholder under it', async () => {
    const session = await boot();
    try {
      const { form, annotation, interaction, stamp, page, middleOf, hover, boxOf } = session;
      // An image field with its author's placeholder, and a signature field with its purpose's.
      await form.update(ref('Image10_af_image'), { placeholder: 'Your initials' });
      await form.create({
        kind: 'signature',
        name: 'sign',
        purpose: 'signature',
        widgets: [{ page, rect: { x: 300, y: 300, width: 160, height: 40 } }],
      });
      await vi.waitFor(() => expect(form.get(ref('sign'))).not.toBeNull());
      const words = () => [boxOf('Image10_af_image').placeholder, boxOf('sign').placeholder];
      expect(words()).toEqual(['Your initials', 'Signature']);

      const { library } = await stamp.createLibrary('Dana Smith', {
        kind: SIGNATURES_LIBRARY_KIND,
      });
      const { asset } = await stamp.createAsset({
        libraryId: library.id,
        name: 'initials',
        source: BANDS_PNG,
      });
      await stamp.armAsset(asset.id);
      // Under the stamp tool the fields show as they do while filling, placeholders included.
      expect(words()).toEqual(['Your initials', 'Signature']);

      // Over the image field: the preview sits in its box, and its words stand down.
      hover(middleOf('Image10_af_image'));
      expect(annotation.getImageGhost(page)?.into).toEqual(boxOf('Image10_af_image').ref);
      expect(words()).toEqual([null, 'Signature']);
      // Over the signature field: the same, and the image field says what it is for again.
      hover(middleOf('sign'));
      expect(annotation.getImageGhost(page)?.into).toEqual(boxOf('sign').ref);
      expect(words()).toEqual(['Your initials', null]);
      // Over the logo, a button that takes no mark from anyone: the preview is the pointer's.
      hover(middleOf('logo'));
      expect(annotation.getImageGhost(page)?.into).toBeUndefined();
      expect(words()).toEqual(['Your initials', 'Signature']);

      // Leaving the stamp tool over a field takes the preview with it.
      hover(middleOf('sign'));
      expect(words()).toEqual(['Your initials', null]);
      interaction.activateTool('pointer');
      expect(stamp.getArmedAsset()).toBeNull();
      expect(words()).toEqual(['Your initials', 'Signature']);
    } finally {
      await session.kernel.destroy();
    }
  });
});
