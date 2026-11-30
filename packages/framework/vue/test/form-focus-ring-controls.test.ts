import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computed, h, shallowRef } from 'vue';
import type { Ref, VNodeChild } from 'vue';
import { describe, expect, it, vi } from 'vitest';
import { pageTransform } from '@embedpdf/core-geometry';
import type { Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { annotationPlugin } from '../src/annotation';
import { interactionPlugin } from '../src/interaction';
import { FormLayer, FormToken, formPlugin } from '../src/form';
import { makePageContext, providePage } from '../src/runtime';
import { signaturePlugin } from '../src/signature';
import type { PageContextValue } from '../src/runtime';
import { probe, settle, viewerWith } from './counter-plugin';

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

/** The control named `name`, as its `aria-label` says. */
const labelled = (name: string) => `[aria-label="${name}"]`;

/** The one element `selector` finds, once it is there. */
const found = <Found extends Element>(selector: string) =>
  vi.waitFor(() => {
    const element = document.querySelector<Found>(selector);
    if (!element) throw new Error(`nothing matches ${selector} yet`);
    return element;
  });

/**
 * Whichever control holds the cursor shows the form's focus ring: a push button, an image field
 * and a signature field as a checkbox does, while their button has the focus and no longer.
 */
describe('the focus ring of a push button, an image field and a signature field', () => {
  it(
    'shows the ring a checkbox shows while the button has the focus, and never the browser’s outline',
    { timeout: 60_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await realEngine();
      const context = shallowRef<PageContextValue | null>(null);
      const Page = pageWith(context, () => [h('div', { 'data-layer': 'form' }, [h(FormLayer)])]);
      const { kernel, wrapper } = await viewerWith(
        [interactionPlugin(), annotationPlugin(), formPlugin(), signaturePlugin()],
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
        context.value = letterPage('blank', page);
        await settle();

        // The ring a checkbox shows: what the three buttons are held to.
        const checkbox = await found<HTMLElement>(labelled('agree'));
        checkbox.focus();
        await settle();
        const checkboxRing = checkbox.querySelector(RING) as HTMLElement;
        expect(checkboxRing).not.toBeNull();
        const ringStyle = checkboxRing.getAttribute('style');
        checkbox.blur();
        await settle();
        expect(document.querySelector(RING)).toBeNull();

        for (const name of ['send', 'initials', 'sign']) {
          const button = await found<HTMLElement>(labelled(name));
          expect(button.tagName).toBe('BUTTON');
          const box = button.parentElement as HTMLElement;
          // Never the browser's own outline: the layer draws the ring.
          expect(button.style.outlineStyle).toBe('none');
          expect(box.querySelector(RING)).toBeNull();

          button.focus();
          await settle();
          const ring = box.querySelector(RING) as HTMLElement;
          expect(ring, name).not.toBeNull();
          expect(ring.getAttribute('style'), name).toBe(ringStyle);
          // It takes no pointer, so a press still reaches the button.
          expect(ring.style.pointerEvents).toBe('none');
          expect(document.querySelectorAll(RING)).toHaveLength(1);

          button.blur();
          await settle();
          expect(box.querySelector(RING), name).toBeNull();
        }

        // A press puts the cursor in the layer's own control where the browser left it out, as
        // Safari does for a button: the push button takes it and shows the ring.
        const send = document.querySelector<HTMLElement>(labelled('send'))!;
        expect(document.activeElement).not.toBe(send);
        pressed(send);
        await settle();
        expect(document.activeElement).toBe(send);
        expect((send.parentElement as HTMLElement).querySelector(RING)).not.toBeNull();
        send.blur();
        await settle();
        // A click a script makes moves no cursor, whatever click count it gives itself.
        pressed(send, false);
        await settle();
        expect(document.activeElement).not.toBe(send);
        expect(document.querySelector(RING)).toBeNull();
        // A box the form's cursor passes over is bound too: a read-only checkbox takes a press.
        const fixed = document.querySelector<HTMLElement>(labelled('fixed'))!;
        pressed(fixed);
        await settle();
        expect(document.activeElement).toBe(fixed);
        fixed.blur();
        await settle();

        // An empty image field keeps saying what it is for under the ring.
        const initials = document.querySelector<HTMLElement>(labelled('initials'))!;
        initials.focus();
        await settle();
        const initialsBox = initials.parentElement as HTMLElement;
        expect(initialsBox.querySelector(PLACEHOLDER)!.textContent).toBe('Initials');
        expect(initialsBox.querySelector(RING)).not.toBeNull();
        initials.blur();
        await settle();

        // A button that goes away while it holds the cursor takes its ring with it, and the
        // one that comes back starts without one.
        const sign = document.querySelector<HTMLElement>(labelled('sign'))!;
        const signBox = sign.parentElement as HTMLElement;
        sign.focus();
        await settle();
        expect(signBox.querySelector(RING)).not.toBeNull();
        await form.update(signed.ref, { readOnly: true });
        await settle();
        await vi.waitFor(() => expect(document.querySelector(labelled('sign'))).toBeNull());
        expect(document.querySelector(RING)).toBeNull();
        await form.update(signed.ref, { readOnly: false });
        await settle();
        await vi.waitFor(() => expect(document.querySelector(labelled('sign'))).not.toBeNull());
        expect(document.querySelector(RING)).toBeNull();
      } finally {
        wrapper.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});
