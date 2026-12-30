/**
 * `reveal()` with the real form plugin on a real engine: it takes the stage to a signature
 * field's box, on a page nobody has shown yet too, however the field is named, and leaves the
 * stage alone for a field with no box to show.
 */
import { createKernel, definePlugin, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { pdfOf } from '@embedpdf/engine-core/conformance';
import type { FormFieldRef } from '@embedpdf/engine-core/runtime';
import { formPlugin } from '@embedpdf/plugin-form';
import { FormToken } from '@embedpdf/plugin-form/contract';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { StageToken, type StageCapability } from '@embedpdf/plugin-stage/contract';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { SignatureToken } from '../src/contract';
import { signaturePlugin } from '../src/signature.plugin';

/**
 * Two pages of 600 by 800 points. The second has three empty signature fields: `approval`, with
 * a box, `invisible`, whose box has no size, and `unplaced`, whose box is on no page.
 */
const FIELDS_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [5 0 R 6 0 R 7 0 R] >> >>',
  '<< /Type /Pages /Count 2 /Kids [3 0 R 4 0 R] >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 600 800] /Resources << >> /Annots [5 0 R 6 0 R] >>',
  '<< /Type /Annot /Subtype /Widget /FT /Sig /T (approval) /Rect [100 200 300 260] /P 4 0 R /F 4 >>',
  '<< /Type /Annot /Subtype /Widget /FT /Sig /T (invisible) /Rect [0 0 0 0] /P 4 0 R /F 132 >>',
  '<< /Type /Annot /Subtype /Widget /FT /Sig /T (unplaced) /Rect [100 200 300 260] /F 4 >>',
]);

let engine: Engine;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });

/** The document with the signature plugin over it, and a stage that only counts its reveals. */
async function boot({ stage = true }: { stage?: boolean } = {}) {
  const reveal = vi.fn<StageCapability['reveal']>();
  const kernel = createKernel({
    engine,
    plugins: [
      interactionPlugin(),
      formPlugin(),
      signaturePlugin(),
      ...(stage
        ? [
            definePlugin({
              id: 'stage',
              token: StageToken,
              scope: 'document',
              create: () => ({ api: { reveal } as unknown as StageCapability }),
            }),
          ]
        : []),
    ],
  });
  const id = `reveal-${Math.random()}`;
  await kernel.documents.open({ kind: 'bytes', id, bytes: FIELDS_PDF.slice() });
  const signature = kernel.capability(SignatureToken);
  await kernel.capability(FormToken).refresh();
  await signature.refresh();
  return { kernel, signature, reveal, lastPage: kernel.documents.getPage(1, id)!.ref };
}

describe('reveal()', () => {
  it('takes the stage to the field’s box, named by its name, its ref or its box', async () => {
    const { kernel, signature, reveal, lastPage } = await boot();
    const facts = signature.getSignature(ref('approval'))!;
    for (const field of [ref('approval'), facts.field, facts.widget!]) {
      reveal.mockClear();
      signature.reveal(field);
      expect(reveal).toHaveBeenCalledTimes(1);
      expect(reveal).toHaveBeenCalledWith(lastPage, {
        // From the page's top-left: 800 - 260 = 540.
        rect: { x: 100, y: 540, width: 200, height: 60 },
        align: { x: 'center', y: 0.35 },
        behavior: 'smooth',
      });
    }
    await kernel.destroy();
  });

  it('leaves the stage alone for a field that shows nowhere, and for none', async () => {
    const { kernel, signature, reveal } = await boot();
    for (const name of ['invisible', 'unplaced']) {
      expect(signature.getSignature(ref(name)), name).not.toBeNull();
      signature.reveal(ref(name));
    }
    signature.reveal(ref('no such field'));
    expect(reveal).not.toHaveBeenCalled();
    await kernel.destroy();
  });

  it('does nothing without the stage plugin', async () => {
    const { kernel, signature } = await boot({ stage: false });
    expect(() => signature.reveal(ref('approval'))).not.toThrow();
    await kernel.destroy();
  });
});
