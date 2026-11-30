// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Kernel } from '@embedpdf/core';
import { pageTransform } from '@embedpdf/core-geometry';
import { createLocalEngine } from '@embedpdf/engine';
import { formPlugin, FormToken } from '@embedpdf/plugin-form';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { FormLayer } from '../src/form';
import { signaturePlugin, SignatureToken } from '../src/signature';
import { makePageContext, PageProvider, useKernel, Viewer } from '../src/runtime';
import type { PageContextValue } from '../src/runtime';

const here = dirname(fileURLToPath(import.meta.url));
const packages = resolve(here, '..', '..', '..');
const blank = resolve(packages, 'engine', 'main', 'test', 'fixtures', 'hello_world.pdf');
const wasm = resolve(packages, 'engine', 'runtime', 'npm', 'wasm32', 'lib', 'embedpdf.wasm');
/** A one-page PDF to draw into a signature field as its mark. */
const artwork = resolve(packages, 'engine', 'main', 'test', 'fixtures', 'signature_artwork.pdf');

/** The edge a box shows, as the layer writes it. */
const edge = (color: string) => `inset 0 0 0 1px ${color}`;
const REQUIRED = '#b45309';
const REQUIRED_EDGE = edge(`var(--epdf-form-field-required, ${REQUIRED})`);

/**
 * A required field in the form layer: its control says so to a screen reader, whatever the
 * settings, and once `fields.required` gives a color, one of the user's that is still empty has
 * its edge in it, until it holds something. A signature field holds something with a mark drawn
 * in it, before it is signed.
 */
describe('a required field', () => {
  afterEach(cleanup);

  it(
    'says so on its control, and shows the required edge while it is empty, once a color is given',
    { timeout: 60_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(blank));
      const wasmBinary = new Uint8Array(await readFile(wasm));
      const engine = await createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });
      const plugins = [interactionPlugin(), formPlugin(), signaturePlugin()];

      let kernel: Kernel | null = null;
      let setPage!: (page: PageContextValue) => void;
      function Grab() {
        const current = useKernel();
        useEffect(() => {
          kernel = current;
        }, [current]);
        return null;
      }
      function Page() {
        const [page, set] = useState<PageContextValue | null>(null);
        setPage = set;
        return page ? (
          <PageProvider value={page}>
            <FormLayer />
          </PageProvider>
        ) : null;
      }

      const view = render(
        <Viewer
          engine={engine}
          plugins={plugins}
          initialDocuments={[{ source: { kind: 'bytes', id: 'blank', bytes } }]}
        >
          <Grab />
          <Page />
        </Viewer>,
      );

      try {
        await waitFor(() => expect(kernel?.tryCapability(FormToken, undefined)).toBeTruthy(), {
          timeout: 20_000,
        });
        const form = kernel!.capability(FormToken);
        await form.refresh();
        const page = kernel!.documents.getPage(0, 'blank')!.ref;
        const at = (y: number, width = 160, height = 20) => ({ x: 72, y, width, height });
        const text = (name: string, y: number, required: boolean) =>
          form.create({ kind: 'text', name, required, widgets: [{ page, rect: at(y) }] });
        await text('who', 100, true);
        await text('mail', 130, true);
        await text('plain', 160, false);
        await form.create({
          kind: 'checkbox',
          name: 'agree',
          required: true,
          widgets: [{ page, rect: at(190, 18, 18) }],
        });
        await form.create({
          kind: 'radio',
          name: 'plan',
          required: true,
          widgets: [
            { page, rect: at(220, 18, 18), exportValue: 'monthly' },
            { page, rect: { ...at(220, 18, 18), x: 120 }, exportValue: 'yearly' },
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
          widgets: [{ page, rect: at(250) }],
        });
        await form.create({
          kind: 'listbox',
          name: 'regions',
          required: true,
          options,
          widgets: [{ page, rect: at(280, 160, 40) }],
        });
        await form.create({
          kind: 'signature',
          name: 'sign',
          required: true,
          widgets: [{ page, rect: at(340, 160, 48) }],
        });
        await form.setValue({ kind: 'fqn', name: 'mail' }, { value: 'dana@fernquill.example' });

        act(() =>
          setPage(
            makePageContext(
              'blank',
              'test-view',
              page,
              0,
              { top: 0, right: 0, bottom: 0, left: 0 },
              pageTransform({
                pageSize: { width: 612, height: 792 },
                rotation: 0,
                scale: 1,
                dpr: 1,
              }),
              () => new DOMRect(0, 0, 612, 792),
            ),
          ),
        );

        const control = (label: string) => screen.getByLabelText(label) as HTMLElement;
        const boxOf = (label: string) => control(label).parentElement as HTMLElement;
        const required = (label: string) => control(label).getAttribute('aria-required');

        // The control of a required field says so: a text box, filled in or not, a checkbox, a
        // dropdown and a list.
        await waitFor(() => screen.getByLabelText('who'));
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
        expect(view.container.innerHTML).not.toContain('--epdf-form-field-required');

        // A color is given: the required fields that are still empty have their edge in it.
        act(() => form.updateSettings({ fields: { required: REQUIRED } }));
        await waitFor(() => expect(boxOf('who').style.boxShadow).toBe(REQUIRED_EDGE));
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
        await act(async () => {
          await form.setValue({ kind: 'fqn', name: 'who' }, { value: 'Dana Smith' });
          await form.setValue({ kind: 'fqn', name: 'agree' }, { checked: true });
          await form.setValue({ kind: 'fqn', name: 'plan' }, { value: 'yearly' });
          await form.setValue({ kind: 'fqn', name: 'regions' }, { selectedValues: ['NL'] });
        });
        await waitFor(() => expect(boxOf('who').style.boxShadow).toBe(plainEdge));
        expect(control('agree').style.boxShadow).toBe(plainEdge);
        expect(control('plan: monthly').style.boxShadow).toBe(plainEdge);
        // Still required, so still said.
        expect(required('who')).toBe('true');

        // A mark drawn into the signature field, without signing, fills it in: the edge goes,
        // and the form asks no more of it. Taken out, both are back.
        const signature = kernel!.capability(SignatureToken);
        const signField = { kind: 'fqn' as const, name: 'sign' };
        const missing = () => form.validate().missing.map((field) => field.name);
        expect(missing()).toEqual(['country', 'sign']);
        await act(async () => {
          await signature.fillField(signField, { source: new Uint8Array(await readFile(artwork)) });
        });
        await waitFor(() => expect(boxOf('sign').style.boxShadow).toBe(plainEdge));
        expect(missing()).toEqual(['country']);
        await act(async () => {
          await signature.clearField(signField);
        });
        await waitFor(() => expect(boxOf('sign').style.boxShadow).toBe(REQUIRED_EDGE));
        expect(missing()).toEqual(['country', 'sign']);

        // The color taken away again, no field shows the edge.
        act(() => form.updateSettings({ fields: { required: null } }));
        await waitFor(() => expect(boxOf('sign').style.boxShadow).toBe(plainEdge));
        expect(boxOf('country').style.boxShadow).toBe(plainEdge);
      } finally {
        view.unmount();
        await engine.destroy();
      }
    },
  );
});
