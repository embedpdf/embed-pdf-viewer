import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { flushSync } from 'svelte';
import { fireEvent, waitFor } from '@testing-library/svelte';
import { describe, expect, it, vi } from 'vitest';
import { pageTransform } from '@embedpdf/core-geometry';
import { annotationKey, type Engine, type PageRef } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { actionsPlugin, ActionsToken } from '@embedpdf/plugin-actions';
import type { ActionExecutedEvent } from '@embedpdf/plugin-actions';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import type { AnnotationRef } from '@embedpdf/plugin-annotation/contract';
import { FormToken as FormHostToken } from '@embedpdf/plugin-form/contract/host';
import { RenderToken as RenderHostToken } from '@embedpdf/plugin-render/contract/host';
import { FormToken, formPlugin, toFieldRef } from '../../src/form';
import { InteractionToken, interactionPlugin } from '../../src/interaction';
import { renderPlugin } from '../../src/render';
import { makePageContext, type PageContextValue } from '../../src/runtime';
import FormHarness from '../fixtures/FormHarness.svelte';
import { signal } from '../fixtures/signal.svelte';
import { viewerWith } from '../fixtures/viewer';

/**
 * `<FormLayer>` over a real kernel and engine, without the annotation plugin: the layer puts a
 * real control over each field box, in the colors of the form settings: typing commits on blur, a
 * click toggles, and a press stops at the box yet still reaches the field's "mouse down" action. A
 * click on a widget runs its `/A` action, the read-only "fake button" too. With the render plugin
 * it paints each field's picture.
 */

const here = dirname(fileURLToPath(import.meta.url));
const packages = resolve(here, '..', '..', '..', '..');
const fixtures = resolve(packages, 'engine', 'main', 'test', 'fixtures');
const wasmPath = resolve(packages, 'engine', 'runtime', 'npm', 'wasm32', 'lib', 'embedpdf.wasm');

const NO_FRAME = { top: 0, right: 0, bottom: 0, left: 0 };

/** A real engine on the wasm runtime. */
async function wasmEngine(): Promise<Engine> {
  // happy-dom's browser-shaped globals would steer the wasm toward fetch(): hand it over.
  const wasmBinary = new Uint8Array(await readFile(wasmPath));
  const engine = await createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } });
  return engine as unknown as Engine;
}

/** A 612 × 792 page at 100%, its box at the client origin: the layer only needs the transform. */
const letterPage = (documentId: string, ref: PageRef): PageContextValue =>
  makePageContext(
    documentId,
    'test-view',
    ref,
    0,
    NO_FRAME,
    pageTransform({ pageSize: { width: 612, height: 792 }, rotation: 0, scale: 1, dpr: 1 }),
    () => new DOMRect(0, 0, 612, 792),
  );

/**
 * A field turned a quarter (`/MK /R`): its control sits in the field's frame, turned with it
 * about its middle, so what's typed reads the way the field does. An unturned field's control
 * is placed as it always was.
 */
describe('<FormLayer> over a turned field', () => {
  it(
    'places the control in the field’s frame and turns it with the field',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await wasmEngine();
      const page = signal<PageContextValue | null>(null);
      const { kernel, view } = await viewerWith(
        [interactionPlugin(), formPlugin()],
        FormHarness,
        { page, stagePresses: [] },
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
        // Its frame is 160 × 20; turned 270° it stands 20 wide and 160 tall.
        await form.create({
          kind: 'text',
          name: 'side',
          widgets: [{ page: ref, box: { x: 72, y: 300, width: 160, height: 20 }, rotation: 270 }],
        });
        await form.create({
          kind: 'text',
          name: 'flat',
          widgets: [{ page: ref, rect: { x: 72, y: 100, width: 160, height: 20 } }],
        });
        page.value = letterPage('blank', ref);
        flushSync();

        const side = (await waitFor(() => view.getByLabelText('side'))) as HTMLInputElement;
        const box = side.parentElement as HTMLElement;
        expect(box.style.left).toBe('72px');
        expect(box.style.top).toBe('300px');
        expect(box.style.width).toBe('160px');
        expect(box.style.height).toBe('20px');
        expect(box.style.transform).toBe('rotate(270deg)');
        // The item says where it stands: the frame turned about its middle.
        const item = form.listWidgets(ref).find((each) => each.label === 'side')!;
        expect(item.rotation).toBe(270);
        expect(item.rect).toEqual({ x: 142, y: 230, width: 20, height: 160 });

        const flat = (await waitFor(() => view.getByLabelText('flat'))) as HTMLInputElement;
        expect((flat.parentElement as HTMLElement).style.transform).toBe('');
        expect((flat.parentElement as HTMLElement).style.left).toBe('72px');

        // Typing into the turned field fills it in, and it keeps its turn.
        await fireEvent.focus(side);
        await fireEvent.input(side, { target: { value: 'Up the page' } });
        await fireEvent.blur(side);
        await waitFor(() =>
          expect(form.getValue(toFieldRef('side'))).toEqual({ value: 'Up the page' }),
        );
        expect(form.listWidgets(ref).find((each) => each.label === 'side')!.rotation).toBe(270);
      } finally {
        view.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});

/**
 * A radio group's buttons are placed apart on the page, with no group element around them: each
 * button is named by its group's tooltip and its own option, and says where it comes in its group.
 */
describe('<FormLayer> radio buttons', () => {
  it(
    'names each button by its option, and says where it comes in its group',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await wasmEngine();
      const page = signal<PageContextValue | null>(null);
      const { kernel, view } = await viewerWith(
        [interactionPlugin(), formPlugin()],
        FormHarness,
        { page, stagePresses: [] },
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
        await form.create({
          kind: 'radio',
          name: 'plan',
          alternateName: 'Plan',
          widgets: [
            { page: ref, rect: { x: 72, y: 100, width: 16, height: 16 }, exportValue: 'Monthly' },
            { page: ref, rect: { x: 200, y: 100, width: 16, height: 16 }, exportValue: 'Yearly' },
          ],
        });
        page.value = letterPage('blank', ref);
        flushSync();

        const monthly = await waitFor(() => view.getByRole('radio', { name: 'Plan: Monthly' }));
        const yearly = view.getByRole('radio', { name: 'Plan: Yearly' });
        expect(monthly.getAttribute('aria-posinset')).toBe('1');
        expect(monthly.getAttribute('aria-setsize')).toBe('2');
        expect(yearly.getAttribute('aria-posinset')).toBe('2');
        expect(yearly.getAttribute('aria-setsize')).toBe('2');

        // Under a tool that neither fills nor designs (zoom, a stamp, a pen), the buttons still
        // show, but the layer is inert: no pointer and no input, so the tool works over them.
        // Back on the pointer, they take input again.
        const interaction = kernel.capability(InteractionToken);
        const host = kernel.capability(FormHostToken);
        expect(monthly.closest('[inert]')).toBeNull();
        interaction.activateTool('zoom');
        flushSync();
        expect(host.getLayerMode()).toBe('show');
        await waitFor(() =>
          expect(
            view.getByRole('radio', { name: 'Plan: Monthly', hidden: true }).closest('[inert]'),
          ).not.toBeNull(),
        );
        interaction.activateTool('pointer');
        flushSync();
        await waitFor(() =>
          expect(view.getByRole('radio', { name: 'Plan: Monthly' }).closest('[inert]')).toBeNull(),
        );
      } finally {
        view.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});

describe('<FormLayer> over fields made from code', () => {
  it(
    'fills in a text box and a checkbox, and draws the edge of a field without a border',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await wasmEngine();
      const page = signal<PageContextValue | null>(null);
      const stagePresses: Event[] = [];
      const { kernel, view } = await viewerWith(
        [interactionPlugin(), formPlugin({ fields: { border: '#ea580c' } })],
        FormHarness,
        { page, stagePresses },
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
        await form.create({
          kind: 'text',
          name: 'name',
          widgets: [
            { page: ref, rect: { x: 72, y: 100, width: 160, height: 20 }, color: '#94a3b8' },
          ],
        });
        await form.create({
          kind: 'checkbox',
          name: 'agree',
          widgets: [{ page: ref, rect: { x: 72, y: 140, width: 14, height: 14 } }],
        });
        page.value = letterPage('blank', ref);
        flushSync();

        const input = (await waitFor(() => view.getByLabelText('name'))) as HTMLInputElement;
        await fireEvent.focus(input);
        await fireEvent.input(input, { target: { value: 'Ada Lovelace' } });
        await fireEvent.blur(input);
        await waitFor(() =>
          expect(form.getValue(toFieldRef('name'))).toEqual({ value: 'Ada Lovelace' }),
        );

        // The cursor is in the box and nothing is typed: it follows its field, and text that was
        // all selected (as Tab selects it) stays so, so typing replaces the new value.
        await fireEvent.focus(input);
        input.select();
        await form.setValue(toFieldRef('name'), { value: 'Grace' });
        await waitFor(() => expect(input.value).toBe('Grace'));
        expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5]);
        // What someone typed stays until the edit ends; Escape shows what the field holds by then.
        await fireEvent.input(input, { target: { value: 'Gra' } });
        await form.setValue(toFieldRef('name'), { value: 'Ada Lovelace' });
        flushSync();
        expect(input.value).toBe('Gra');
        await fireEvent.keyDown(input, { key: 'Escape' });
        await fireEvent.blur(input);
        await waitFor(() => expect(input.value).toBe('Ada Lovelace'));

        const host = kernel.capability(FormHostToken);
        const checkbox = await waitFor(() => view.getByRole('checkbox', { name: 'agree' }));
        // A click toggles, and once the value is written runs the widget's action (Acrobat's
        // order): wait for that too, or it outlives the document.
        const activated = vi.spyOn(host, 'activateWidget');
        await fireEvent.click(checkbox);
        await waitFor(() => expect(form.getValue(toFieldRef('agree'))).toEqual({ checked: true }));
        await waitFor(() => expect(activated).toHaveBeenCalled());
        await activated.mock.results[0]!.value;

        // The checkbox has no border of its own: the layer draws its edge in the setting's color.
        expect(checkbox.style.boxShadow).toContain('#ea580c');
        // The text box has its own border: no edge.
        expect((input.parentElement as HTMLElement).style.boxShadow).toBe('');

        // A press on a field stops at its box, before the page below sees it, and still reaches
        // the field's PDF actions as "mouse down" (the box's native listener sends it).
        const events: string[] = [];
        vi.spyOn(host, 'notifyWidgetEvent').mockImplementation((_field, _widget, event) => {
          events.push(event);
        });
        await fireEvent.pointerDown(input.parentElement as HTMLElement);
        expect(events).toEqual(['mouseDown']);
        expect(stagePresses).toHaveLength(0);
      } finally {
        view.unmount();
        // The kernel closes its documents first (a second destroy joins the viewer's).
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});

/**
 * A dropdown is an invisible native select over the field's picture: it shows the field's value
 * whenever that changes, whoever changed it, and a choice in it writes through the plugin.
 */
describe('a dropdown in the form layer', () => {
  it('shows the field’s value and writes a choice', { timeout: 45_000 }, async () => {
    const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
    const engine = await wasmEngine();
    const page = signal<PageContextValue | null>(null);
    const { kernel, view } = await viewerWith(
      [interactionPlugin(), formPlugin()],
      FormHarness,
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
      await form.create({
        kind: 'combobox',
        name: 'country',
        options: [
          { label: 'Netherlands', value: 'NL' },
          { label: 'Belgium', value: 'BE' },
        ],
        widgets: [{ page: ref, rect: { x: 72, y: 100, width: 160, height: 20 } }],
      });
      page.value = letterPage('blank', ref);
      flushSync();

      const select = (await waitFor(() => view.getByLabelText('country'))) as HTMLSelectElement;
      // Nothing chosen yet: an empty row shows.
      expect(select.value).toBe('');

      await form.setValue(toFieldRef('country'), { value: 'BE' });
      await waitFor(() => expect(select.value).toBe('BE'));

      await fireEvent.change(select, { target: { value: 'NL' } });
      await waitFor(() => expect(form.getValue(toFieldRef('country'))).toEqual({ value: 'NL' }));
      expect(select.value).toBe('NL');
    } finally {
      view.unmount();
      // The kernel closes its documents first (a second destroy joins the viewer's).
      await kernel.destroy();
      await engine.destroy();
    }
  });
});

/**
 * The regression net for DOM click → activate routing: a real-world "fake button" (a read-only
 * text field carrying a widget `/A`) must run its action from a click on its box. The proof is
 * the actions dispatcher's own event stream: the `/A` Hide executed.
 */
describe('widget activation through the DOM (the fake-button pattern)', () => {
  it(
    'clicking a read-only text widget with /A dispatches and executes its action',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'action_buttons_form.pdf')));
      const engine = await wasmEngine();
      const page = signal<PageContextValue | null>(null);
      const { kernel, view } = await viewerWith(
        [
          interactionPlugin(),
          actionsPlugin({ openSequence: 'off' }), // scripting off: Hide is native
          annotationPlugin(),
          formPlugin(),
        ],
        FormHarness,
        { page },
        engine,
      );

      try {
        await kernel.documents.open({ kind: 'bytes', id: 'buttons', bytes });
        await waitFor(() => expect(kernel.tryCapability(FormToken, undefined)).not.toBeNull(), {
          timeout: 20_000,
        });
        const form = kernel.capability(FormToken);
        const actions = kernel.capability(ActionsToken);
        await form.refresh();
        const fake = form.getSnapshot()?.fields.find((field) => field.name === 'fakeButton');
        expect(fake?.readOnly).toBe(true); // the Test Lab shape, pinned

        const dispatched: ActionExecutedEvent[] = [];
        actions.onExecuted((event) => dispatched.push(event));
        page.value = letterPage('buttons', fake!.widgets[0]!.page!);
        flushSync();

        // The fake button is a text control with a disabled, pointer-transparent editor; its box
        // owns activation.
        const input = (await waitFor(() => view.getByLabelText('fakeButton'))) as HTMLInputElement;
        expect(input.disabled).toBe(true);

        await fireEvent.click(input.parentElement!);

        await waitFor(() => {
          const hide = dispatched.find((event) => event.tree.root?.type === 'hide');
          expect(hide).toBeTruthy();
          expect(hide!.result.nodes).toEqual([
            expect.objectContaining({ type: 'hide', status: 'executed' }),
          ]);
          expect(hide!.source).toMatchObject({ kind: 'widget' });
        });
      } finally {
        view.unmount();
        // The kernel closes its documents first (a second destroy joins the viewer's).
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});

/**
 * With the render plugin, `<FormLayer>` paints each field as the engine draws it: one picture per
 * widget, the one of the state it shows. The engine encodes pictures with a 2D canvas, which
 * happy-dom doesn't have, so the render plugin's pictures are stand-ins here: a URL naming widget
 * and state.
 */
describe('<FormLayer> field pictures', () => {
  it(
    'paints each field, and a checkbox its new state once it changes',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await wasmEngine();
      const page = signal<PageContextValue | null>(null);
      const { kernel, view } = await viewerWith(
        [interactionPlugin(), renderPlugin(), formPlugin()],
        FormHarness,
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
        await form.create({
          kind: 'text',
          name: 'name',
          widgets: [{ page: ref, rect: { x: 72, y: 100, width: 160, height: 20 } }],
        });
        await form.create({
          kind: 'checkbox',
          name: 'agree',
          widgets: [{ page: ref, rect: { x: 72, y: 140, width: 14, height: 14 } }],
        });
        const [text, check] = kernel.capability(FormHostToken).listShownWidgets(ref);
        const checkBox = { x: 72, y: 140, width: 14, height: 14 };
        const picture = (widget: AnnotationRef, state: string | null, rect: typeof checkBox) => ({
          ref: widget,
          mode: 'normal' as const,
          state,
          rect,
          image: {
            objectUrl: () => ({
              abortWith: async () => ({
                url: `blob:${annotationKey(widget)}:${state}`,
                revoke: () => {},
              }),
            }),
          },
        });
        const drawn = [
          picture(text!.ref, null, { x: 72, y: 100, width: 160, height: 20 }),
          picture(check!.ref, 'Off', checkBox),
          picture(check!.ref, 'Yes', checkBox),
        ];
        // The render plugin's door, as it answers: the asked widgets' pictures, each at its version.
        const fetches = vi.spyOn(kernel.capability(RenderHostToken), 'renderAppearances');
        fetches.mockImplementation(
          async (_page, { items }) =>
            drawn.map((each) => ({
              ...each,
              version:
                items.find((item) => annotationKey(item.ref) === annotationKey(each.ref))
                  ?.version ?? 0,
            })) as never,
        );
        page.value = letterPage('blank', ref);
        flushSync();

        const pictures = () =>
          [...view.container.querySelectorAll('img')].map((image) => image.getAttribute('src'));
        await waitFor(() => expect(pictures()).toHaveLength(2));
        const checkKey = annotationKey(check!.ref);
        expect(pictures()).toEqual([
          `blob:${annotationKey(text!.ref)}:null`,
          `blob:${checkKey}:Off`,
        ]);
        // Placed at its widget's box, in page pixels.
        expect(view.container.querySelectorAll('img')[1]!.style.top).toBe('140px');

        // A checkbox switches to the picture it holds: nothing is fetched.
        const asked = fetches.mock.calls.length;
        await fireEvent.click(await waitFor(() => view.getByRole('checkbox', { name: 'agree' })));
        await waitFor(() => expect(form.getValue(toFieldRef('agree'))).toEqual({ checked: true }));
        await waitFor(() => expect(pictures()[1]).toBe(`blob:${checkKey}:Yes`));
        expect(fetches.mock.calls.length).toBe(asked);

        // A move takes the picture along: it is drawn where the widget is now, not where the
        // engine drew it, and nothing is fetched.
        await form.updateWidget(check!.ref, { rect: { x: 300, y: 400, width: 14, height: 14 } });
        const moved = () => view.container.querySelectorAll('img')[1]!.style;
        await waitFor(() => expect(moved().top).toBe('400px'));
        expect(moved().left).toBe('300px');
        expect(pictures()[1]).toBe(`blob:${checkKey}:Yes`);
        expect(fetches.mock.calls.length).toBe(asked);

        // A fill shows at once: the painter draws the new value while the page's newer pictures
        // load (here they never do). The check box keeps its picture: it didn't change.
        fetches.mockReturnValue(new Promise(() => {}) as never);
        await form.setValue(toFieldRef('name'), { value: 'Ada' });
        const painted = () =>
          [...view.container.querySelectorAll('svg text')]
            .map((text) => text.textContent)
            .join(' ');
        await waitFor(() => expect(painted()).toBe('Ada'));
        expect(pictures()).toEqual([`blob:${checkKey}:Yes`]);
      } finally {
        view.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});
