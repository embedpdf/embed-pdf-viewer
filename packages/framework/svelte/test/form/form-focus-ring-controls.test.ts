import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { flushSync } from 'svelte';
import { waitFor } from '@testing-library/svelte';
import { describe, expect, it } from 'vitest';
import { pageTransform } from '@embedpdf/core-geometry';
import type { Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { FormToken, formPlugin } from '../../src/form';
import { interactionPlugin } from '../../src/interaction';
import { makePageContext, type PageContextValue } from '../../src/runtime';
import { signaturePlugin } from '../../src/signature';
import FormDesignHarness from '../fixtures/FormDesignHarness.svelte';
import { signal } from '../fixtures/signal.svelte';
import { viewerWith } from '../fixtures/viewer';

const here = dirname(fileURLToPath(import.meta.url));
const packages = resolve(here, '..', '..', '..', '..');
const blank = resolve(packages, 'engine', 'main', 'test', 'fixtures', 'hello_world.pdf');
const wasmPath = resolve(packages, 'engine', 'runtime', 'npm', 'wasm32', 'lib', 'embedpdf.wasm');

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
  it(
    'shows the ring a checkbox shows while the button has the focus, and never the browser’s outline',
    { timeout: 60_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(blank));
      // happy-dom's browser-shaped globals would steer the wasm toward fetch(): hand it over.
      const wasmBinary = new Uint8Array(await readFile(wasmPath));
      const engine = (await createLocalEngine({
        runtime: { prefer: 'wasm', wasmBinary },
      })) as unknown as Engine;
      const page = signal<PageContextValue | null>(null);
      const { kernel, view } = await viewerWith(
        [interactionPlugin(), annotationPlugin(), formPlugin(), signaturePlugin()],
        FormDesignHarness,
        { page },
        engine,
      );

      try {
        await kernel.documents.open({ kind: 'bytes', id: 'blank', bytes });
        await waitFor(() => expect(kernel.tryCapability(FormToken, undefined)).toBeTruthy(), {
          timeout: 20_000,
        });
        const form = kernel.capability(FormToken);
        await form.refresh();
        const ref = kernel.documents.getPage(0, 'blank')!.ref;
        const at = (y: number) => ({ x: 72, y, width: 120, height: 30 });
        await form.create({
          kind: 'checkbox',
          name: 'agree',
          widgets: [{ page: ref, rect: at(60) }],
        });
        await form.create({
          kind: 'pushbutton',
          name: 'send',
          widgets: [{ page: ref, rect: at(100), caption: 'Send' }],
        });
        await form.create({
          kind: 'pushbutton',
          name: 'initials',
          purpose: 'initials',
          takesImage: true,
          widgets: [{ page: ref, rect: at(140), layout: 'image' }],
        });
        const { field: signed } = await form.create({
          kind: 'signature',
          name: 'sign',
          widgets: [{ page: ref, rect: at(180) }],
        });
        await form.create({
          kind: 'checkbox',
          name: 'fixed',
          readOnly: true,
          widgets: [{ page: ref, rect: at(220) }],
        });
        page.value = makePageContext(
          'blank',
          'test-view',
          ref,
          0,
          { top: 0, right: 0, bottom: 0, left: 0 },
          pageTransform({ pageSize: { width: 612, height: 792 }, rotation: 0, scale: 1, dpr: 1 }),
          () => new DOMRect(0, 0, 612, 792),
        );
        flushSync();

        // The ring a checkbox shows: what the three buttons are held to.
        const checkbox = (await waitFor(() => view.getByLabelText('agree'))) as HTMLElement;
        checkbox.focus();
        flushSync();
        const checkboxRing = checkbox.querySelector(RING) as HTMLElement;
        expect(checkboxRing).not.toBeNull();
        const ringStyle = checkboxRing.getAttribute('style');
        checkbox.blur();
        flushSync();
        expect(document.querySelector(RING)).toBeNull();

        for (const name of ['send', 'initials', 'sign']) {
          const button = (await waitFor(() => view.getByLabelText(name))) as HTMLElement;
          expect(button.tagName).toBe('BUTTON');
          const box = button.parentElement as HTMLElement;
          // Never the browser's own outline: the layer draws the ring.
          expect(button.style.outlineStyle).toBe('none');
          expect(box.querySelector(RING)).toBeNull();

          button.focus();
          flushSync();
          const ring = box.querySelector(RING) as HTMLElement;
          expect(ring, name).not.toBeNull();
          expect(ring.getAttribute('style'), name).toBe(ringStyle);
          // It takes no pointer, so a press still reaches the button.
          expect(ring.style.pointerEvents).toBe('none');
          expect(document.querySelectorAll(RING)).toHaveLength(1);

          button.blur();
          flushSync();
          expect(box.querySelector(RING), name).toBeNull();
        }

        // A press puts the cursor in the layer's own control where the browser left it out, as
        // Safari does for a button: the push button takes it and shows the ring.
        const send = view.getByLabelText('send');
        expect(document.activeElement).not.toBe(send);
        pressed(send);
        flushSync();
        expect(document.activeElement).toBe(send);
        expect((send.parentElement as HTMLElement).querySelector(RING)).not.toBeNull();
        send.blur();
        flushSync();
        // A click a script makes moves no cursor, whatever click count it gives itself.
        pressed(send, false);
        flushSync();
        expect(document.activeElement).not.toBe(send);
        expect(document.querySelector(RING)).toBeNull();
        // A box the form's cursor passes over is bound too: a read-only checkbox takes a press.
        const fixed = view.getByLabelText('fixed');
        pressed(fixed);
        flushSync();
        expect(document.activeElement).toBe(fixed);
        fixed.blur();
        flushSync();

        // An empty image field keeps saying what it is for under the ring.
        const initials = view.getByLabelText('initials');
        initials.focus();
        flushSync();
        const initialsBox = initials.parentElement as HTMLElement;
        expect(initialsBox.querySelector(PLACEHOLDER)!.textContent).toBe('Initials');
        expect(initialsBox.querySelector(RING)).not.toBeNull();
        initials.blur();
        flushSync();

        // A button that goes away while it holds the cursor takes its ring with it, and the
        // one that comes back starts without one.
        const sign = view.getByLabelText('sign');
        const signBox = sign.parentElement as HTMLElement;
        sign.focus();
        flushSync();
        expect(signBox.querySelector(RING)).not.toBeNull();
        await form.update(signed.ref, { readOnly: true });
        flushSync();
        await waitFor(() => expect(view.queryByLabelText('sign')).toBeNull());
        expect(document.querySelector(RING)).toBeNull();
        await form.update(signed.ref, { readOnly: false });
        flushSync();
        await waitFor(() => expect(view.getByLabelText('sign')).not.toBeNull());
        expect(document.querySelector(RING)).toBeNull();
      } finally {
        view.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});
