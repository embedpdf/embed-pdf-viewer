// @vitest-environment happy-dom
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import type { Kernel } from '@embedpdf/core';
import { pageTransform } from '@embedpdf/core-geometry';
import { createLocalEngine } from '@embedpdf/engine';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { formPlugin, FormToken } from '@embedpdf/plugin-form';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { act, cleanup, render, screen, waitFor } from '@testing-library/react';
import { useEffect, useState } from 'react';
import * as React from 'react';
import { afterEach, describe, expect, it } from 'vitest';

import { FormLayer } from '../src/form';
import { signaturePlugin } from '../src/signature';
import { makePageContext, PageProvider, useKernel, Viewer } from '../src/runtime';
import type { PageContextValue } from '../src/runtime';

const here = dirname(fileURLToPath(import.meta.url));
const packages = resolve(here, '..', '..', '..');
const blank = resolve(packages, 'engine', 'main', 'test', 'fixtures', 'hello_world.pdf');
const wasm = resolve(packages, 'engine', 'runtime', 'npm', 'wasm32', 'lib', 'embedpdf.wasm');

const RING = '[data-embedpdf-form-focus-ring]';
const PLACEHOLDER = '[data-epdf-placeholder]';

/**
 * A press by hand on `element`: the click a mouse or a finger ends with. Only the browser can
 * make one, so the test marks it; `trusted: false` is a click a script made with a click count.
 */
const pressed = (element: HTMLElement, trusted = true) => {
  const event = new MouseEvent('click', { bubbles: true, cancelable: true, detail: 1 });
  Object.defineProperty(event, 'isTrusted', { value: trusted });
  element.dispatchEvent(event);
};

/**
 * Whichever control holds the cursor shows the form's focus ring: a push button, an image field
 * and a signature field as a checkbox does, while their button has the focus and no longer.
 */
describe('the focus ring of a push button, an image field and a signature field', () => {
  afterEach(cleanup);

  it(
    'shows the ring a checkbox shows while the button has the focus, and never the browser’s outline',
    { timeout: 60_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(blank));
      const wasmBinary = new Uint8Array(await readFile(wasm));
      const engine = await createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });
      const plugins = [interactionPlugin(), annotationPlugin(), formPlugin(), signaturePlugin()];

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
        const at = (y: number) => ({ x: 72, y, width: 120, height: 30 });
        await form.create({ kind: 'checkbox', name: 'agree', widgets: [{ page, rect: at(60) }] });
        await form.create({
          kind: 'pushbutton',
          name: 'send',
          widgets: [{ page, rect: at(100), caption: 'Send' }],
        });
        await form.create({
          kind: 'pushbutton',
          name: 'initials',
          purpose: 'initials',
          takesImage: true,
          widgets: [{ page, rect: at(140), layout: 'image' }],
        });
        const { field: signed } = await form.create({
          kind: 'signature',
          name: 'sign',
          widgets: [{ page, rect: at(180) }],
        });
        await form.create({
          kind: 'checkbox',
          name: 'fixed',
          readOnly: true,
          widgets: [{ page, rect: at(220) }],
        });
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

        // The ring a checkbox shows: what the three buttons are held to.
        const checkbox = (await waitFor(() => screen.getByLabelText('agree'))) as HTMLElement;
        act(() => checkbox.focus());
        const checkboxRing = checkbox.querySelector(RING) as HTMLElement;
        expect(checkboxRing).not.toBeNull();
        const ringStyle = checkboxRing.getAttribute('style');
        act(() => checkbox.blur());
        expect(document.querySelector(RING)).toBeNull();

        for (const name of ['send', 'initials', 'sign']) {
          const button = (await waitFor(() => screen.getByLabelText(name))) as HTMLElement;
          expect(button.tagName).toBe('BUTTON');
          const box = button.parentElement as HTMLElement;
          // Never the browser's own outline: the layer draws the ring.
          expect(button.style.outlineStyle).toBe('none');
          expect(box.querySelector(RING)).toBeNull();

          act(() => button.focus());
          const ring = box.querySelector(RING) as HTMLElement;
          expect(ring, name).not.toBeNull();
          expect(ring.getAttribute('style'), name).toBe(ringStyle);
          // It takes no pointer, so a press still reaches the button.
          expect(ring.style.pointerEvents).toBe('none');
          expect(document.querySelectorAll(RING)).toHaveLength(1);

          act(() => button.blur());
          expect(box.querySelector(RING), name).toBeNull();
        }

        // A press puts the cursor in the layer's own control where the browser left it out, as
        // Safari does for a button: the push button takes it and shows the ring.
        const send = screen.getByLabelText('send');
        expect(document.activeElement).not.toBe(send);
        act(() => pressed(send));
        expect(document.activeElement).toBe(send);
        expect((send.parentElement as HTMLElement).querySelector(RING)).not.toBeNull();
        act(() => send.blur());
        // A click a script makes moves no cursor, whatever click count it gives itself.
        act(() => pressed(send, false));
        expect(document.activeElement).not.toBe(send);
        expect(document.querySelector(RING)).toBeNull();
        // A box the form's cursor passes over is bound too: a read-only checkbox takes a press.
        const fixed = screen.getByLabelText('fixed');
        act(() => pressed(fixed));
        expect(document.activeElement).toBe(fixed);
        act(() => fixed.blur());

        // An empty image field keeps saying what it is for under the ring.
        const initials = screen.getByLabelText('initials');
        act(() => initials.focus());
        const initialsBox = initials.parentElement as HTMLElement;
        expect(initialsBox.querySelector(PLACEHOLDER)!.textContent).toBe('Initials');
        expect(initialsBox.querySelector(RING)).not.toBeNull();
        act(() => initials.blur());

        // A button that goes away while it holds the cursor takes its ring with it, and the
        // one that comes back starts without one.
        const sign = screen.getByLabelText('sign');
        const signBox = sign.parentElement as HTMLElement;
        act(() => sign.focus());
        expect(signBox.querySelector(RING)).not.toBeNull();
        await act(async () => {
          await form.update(signed.ref, { readOnly: true });
        });
        await waitFor(() => expect(screen.queryByLabelText('sign')).toBeNull());
        expect(document.querySelector(RING)).toBeNull();
        await act(async () => {
          await form.update(signed.ref, { readOnly: false });
        });
        await waitFor(() => expect(screen.getByLabelText('sign')).not.toBeNull());
        expect(document.querySelector(RING)).toBeNull();
      } finally {
        view.unmount();
        await engine.destroy();
      }
    },
  );
});
