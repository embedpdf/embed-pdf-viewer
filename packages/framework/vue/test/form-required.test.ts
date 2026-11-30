import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computed, h, shallowRef } from 'vue';
import type { Ref, VNodeChild } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { pageTransform } from '@embedpdf/core-geometry';
import type { Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { interactionPlugin } from '../src/interaction';
import { FormLayer, FormToken, formPlugin } from '../src/form';
import { makePageContext, providePage } from '../src/runtime';
import { signaturePlugin, SignatureToken } from '../src/signature';
import type { PageContextValue } from '../src/runtime';
import { probe, settle, viewerWith } from './counter-plugin';

/**
 * A required field in the form layer: its control says so to a screen reader, whatever the
 * settings, and once `fields.required` gives a color, one of the user's that is still empty has
 * its edge in it, until it holds something. A signature field holds something with a mark drawn
 * in it, before it is signed.
 */

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
const wasm = resolve(
  here,
  '..',
  '..',
  '..',
  'engine',
  'runtime',
  'npm',
  'wasm32',
  'lib',
  'embedpdf.wasm',
);

/** The edge a box shows, as the layer writes it. */
const edge = (color: string) => `inset 0 0 0 1px ${color}`;
const REQUIRED = '#b45309';
const REQUIRED_EDGE = edge(`var(--epdf-form-field-required, ${REQUIRED})`);

/** The real engine. happy-dom's browser-shaped globals would steer the wasm toward fetch(): hand it over. */
async function realEngine(): Promise<Engine> {
  const wasmBinary = new Uint8Array(await readFile(wasm));
  return createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } }) as unknown as Engine;
}

/** A page context at scale 1 for a US Letter page: the layers only need the transform. */
const letterPage = (documentId: string, ref: PageContextValue['ref']) =>
  makePageContext(
    documentId,
    'test-view',
    ref,
    0,
    { top: 0, right: 0, bottom: 0, left: 0 },
    pageTransform({ pageSize: { width: 612, height: 792 }, rotation: 0, scale: 1, dpr: 1 }),
    () => new DOMRect(0, 0, 612, 792),
  );

/** A page that shows `content` once the test hands it a page context. */
function pageWith(context: Ref<PageContextValue | null>, content: () => VNodeChild) {
  return probe(() => {
    providePage(computed(() => context.value as PageContextValue));
    return () => (context.value ? content() : null);
  });
}

describe('a required field', () => {
  it(
    'says so on its control, and shows the required edge while it is empty, once a color is given',
    { timeout: 60_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await realEngine();
      const context = shallowRef<PageContextValue | null>(null);
      const Page = pageWith(context, () => [h('div', { 'data-layer': 'form' }, [h(FormLayer)])]);
      const { kernel, wrapper } = await viewerWith(
        [interactionPlugin(), formPlugin(), signaturePlugin()],
        () => [h(Page)],
        engine,
      );

      try {
        await kernel.documents.open({ kind: 'bytes', id: 'blank', bytes });
        await vi.waitFor(() => expect(kernel.tryCapability(FormToken, undefined)).toBeTruthy(), {
          timeout: 20_000,
        });
        const form = kernel.capability(FormToken);
        await form.refresh();
        const page = kernel.documents.getPage(0, 'blank')!.ref;
        const at = (y: number, width = 160, height = 20) => ({ x: 72, y, width, height });
        const text = (name: string, y: number, required: boolean) =>
          form.create({ kind: 'text', name, required, widgets: [{ page: page, rect: at(y) }] });
        await text('who', 100, true);
        await text('mail', 130, true);
        await text('plain', 160, false);
        await form.create({
          kind: 'checkbox',
          name: 'agree',
          required: true,
          widgets: [{ page: page, rect: at(190, 18, 18) }],
        });
        await form.create({
          kind: 'radio',
          name: 'plan',
          required: true,
          widgets: [
            { page: page, rect: at(220, 18, 18), exportValue: 'monthly' },
            { page: page, rect: { ...at(220, 18, 18), x: 120 }, exportValue: 'yearly' },
          ],
        });
        const options = [
          { label: 'Netherlands', value: 'NL' },
          { label: 'Belgium', value: 'BE' },
        ];
        await form.create({
          kind: 'combobox',
          name: 'country',
          required: true,
          options,
          widgets: [{ page: page, rect: at(250) }],
        });
        await form.create({
          kind: 'listbox',
          name: 'regions',
          required: true,
          options,
          widgets: [{ page: page, rect: at(280, 160, 40) }],
        });
        await form.create({
          kind: 'signature',
          name: 'sign',
          required: true,
          widgets: [{ page: page, rect: at(340, 160, 48) }],
        });
        await form.setValue({ kind: 'fqn', name: 'mail' }, { value: 'dana@fernquill.example' });
        context.value = letterPage('blank', page);
        await settle();

        const layer = wrapper.find<HTMLElement>('[data-layer="form"]').element;
        const control = (label: string) =>
          layer.querySelector<HTMLElement>(`[aria-label="${label}"]`)!;
        const boxOf = (label: string) => control(label).parentElement as HTMLElement;
        const required = (label: string) => control(label).getAttribute('aria-required');

        // The control of a required field says so: a text box, filled in or not, a checkbox, a
        // dropdown and a list.
        await vi.waitFor(() => expect(control('who')).not.toBeNull());
        for (const label of ['who', 'mail', 'agree', 'country', 'regions']) {
          expect(required(label)).toBe('true');
        }
        // A radio button doesn't: the state is a radio group's, and the buttons have no group
        // element around them.
        expect(control('plan: monthly').hasAttribute('aria-required')).toBe(false);
        expect(control('plan: yearly').hasAttribute('aria-required')).toBe(false);
        // One that isn't required says nothing, and a button has no such state.
        expect(control('plain').hasAttribute('aria-required')).toBe(false);
        expect(control('sign').tagName).toBe('BUTTON');
        expect(control('sign').hasAttribute('aria-required')).toBe(false);

        // With no color given, a required field has the edge every field of the user's has.
        const plainEdge = boxOf('plain').style.boxShadow;
        expect(plainEdge).toContain('--epdf-form-field-border');
        expect(boxOf('who').style.boxShadow).toBe(plainEdge);
        expect(control('agree').style.boxShadow).toBe(plainEdge);
        expect(layer.innerHTML).not.toContain('--epdf-form-field-required');

        // A color is given: the required fields that are still empty have their edge in it.
        form.updateSettings({ fields: { required: REQUIRED } });
        await vi.waitFor(() => expect(boxOf('who').style.boxShadow).toBe(REQUIRED_EDGE));
        // A checkbox and a radio button are their own box.
        expect(control('agree').style.boxShadow).toBe(REQUIRED_EDGE);
        expect(control('plan: monthly').style.boxShadow).toBe(REQUIRED_EDGE);
        expect(control('plan: yearly').style.boxShadow).toBe(REQUIRED_EDGE);
        expect(boxOf('country').style.boxShadow).toBe(REQUIRED_EDGE);
        expect(boxOf('sign').style.boxShadow).toBe(REQUIRED_EDGE);
        // A list draws its own border in the same color (`listBoxStyleOf`, tested in
        // `@embedpdf/web`): happy-dom keeps no border color that holds a `var()`.
        // One that holds a value, and one that isn't required, keep the edge they had.
        expect(boxOf('mail').style.boxShadow).toBe(plainEdge);
        expect(boxOf('plain').style.boxShadow).toBe(plainEdge);

        // Filled in, each loses the edge: the name, the checkbox, the whole radio group.
        await form.setValue({ kind: 'fqn', name: 'who' }, { value: 'Dana Smith' });
        await form.setValue({ kind: 'fqn', name: 'agree' }, { checked: true });
        await form.setValue({ kind: 'fqn', name: 'plan' }, { value: 'yearly' });
        await vi.waitFor(() => expect(boxOf('who').style.boxShadow).toBe(plainEdge));
        expect(control('agree').style.boxShadow).toBe(plainEdge);
        expect(control('plan: monthly').style.boxShadow).toBe(plainEdge);
        // Still required, so still said.
        expect(required('who')).toBe('true');

        // A mark drawn into the signature field, without signing, fills it in: the edge goes, and
        // the form asks no more of it. Taken out, both are back.
        const signature = kernel.capability(SignatureToken);
        const signField = { kind: 'fqn' as const, name: 'sign' };
        const missing = () => form.validate().missing.map((field) => field.name);
        expect(missing()).toEqual(['country', 'regions', 'sign']);
        await signature.fillField(signField, {
          source: new Uint8Array(await readFile(resolve(fixtures, 'signature_artwork.pdf'))),
        });
        await vi.waitFor(() => expect(boxOf('sign').style.boxShadow).toBe(plainEdge));
        expect(missing()).toEqual(['country', 'regions']);
        await signature.clearField(signField);
        await vi.waitFor(() => expect(boxOf('sign').style.boxShadow).toBe(REQUIRED_EDGE));
        expect(missing()).toEqual(['country', 'regions', 'sign']);

        // The color taken away again, no field shows the edge.
        form.updateSettings({ fields: { required: null } });
        await vi.waitFor(() => expect(boxOf('sign').style.boxShadow).toBe(plainEdge));
        expect(boxOf('country').style.boxShadow).toBe(plainEdge);
      } finally {
        wrapper.unmount();
        // The kernel closes its documents first (a second destroy joins the Viewer's).
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});
