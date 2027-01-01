import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { computed, h, nextTick, shallowRef, watch } from 'vue';
import type { Ref } from 'vue';
import { afterEach, describe, expect, it, vi } from 'vitest';
import { pageTransform } from '@embedpdf/core-geometry';
import { annotationKey, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import { FormToken as FormHostToken } from '@embedpdf/plugin-form/contract/host';
import type { AnnotationRef } from '@embedpdf/plugin-annotation/contract';
import { RenderToken as RenderHostToken } from '@embedpdf/plugin-render/contract/host';
import { InteractionToken, interactionPlugin } from '../src/interaction';
import { renderPlugin } from '../src/render';
import {
  FormLayer,
  FormToken,
  formPlugin,
  toFieldRef,
  useFormState,
  useFormValue,
} from '../src/form';
import type { FormFieldValue } from '../src/form';
import { makePageContext, providePage } from '../src/runtime';
import type { PageContextValue } from '../src/runtime';
import { probe, settle, viewerWith } from './counter-plugin';

/**
 * `<FormLayer>` without the annotation plugin, against the real engine: the
 * layer puts a real control over each field box, in the colors of the form
 * settings. Typing commits on blur, a click toggles, and a press stays out of
 * the page below while still reaching the field's PDF actions. With the render
 * plugin, it paints each field's picture too.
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

/** The real engine. happy-dom's browser-shaped globals would steer the wasm toward fetch(): hand it over. */
async function realEngine(): Promise<Engine> {
  const wasmBinary = new Uint8Array(await readFile(wasm));
  return createLocalEngine({ runtime: { prefer: 'wasm', wasmBinary } }) as unknown as Engine;
}

/** A page context at scale 1 for a US Letter page: the layer only needs the transform. */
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
function pageWith(context: Ref<PageContextValue | null>, content: () => ReturnType<typeof h>) {
  return probe(() => {
    providePage(computed(() => context.value as PageContextValue));
    return () => (context.value ? content() : null);
  });
}

afterEach(() => vi.restoreAllMocks());

describe('<FormLayer> over fields made from code', () => {
  it(
    'fills in a text box and a checkbox, and draws the edge of a field without a border',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await realEngine();
      const context = shallowRef<PageContextValue | null>(null);
      // What app code reads next to the layer: one field's value, and the fields.
      let name!: Readonly<Ref<FormFieldValue | null>>;
      let fieldCount!: Readonly<Ref<number>>;
      const nameChanges: Array<FormFieldValue | null> = [];
      const Reader = probe(() => {
        name = useFormValue(toFieldRef('name'));
        fieldCount = useFormState((state) => state.fields.length);
        watch(name, (value) => nameChanges.push(value));
      });
      const { kernel, wrapper } = await viewerWith(
        [interactionPlugin(), formPlugin({ fields: { border: '#ea580c' } })],
        () => [h(Reader), h(pageWith(context, () => h(FormLayer)))],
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
        await form.create({
          kind: 'text',
          name: 'name',
          widgets: [{ page, rect: { x: 72, y: 100, width: 160, height: 20 }, color: '#94a3b8' }],
        });
        await form.create({
          kind: 'checkbox',
          name: 'agree',
          widgets: [{ page, rect: { x: 72, y: 140, width: 14, height: 14 } }],
        });
        context.value = letterPage('blank', page);
        await settle();
        expect(fieldCount.value).toBe(2);

        const input = await vi.waitFor(() => {
          const found = document.querySelector<HTMLInputElement>('input[aria-label="name"]');
          if (!found) throw new Error('no text box yet');
          return found;
        });
        // The editor's listeners attach once the box is there.
        await nextTick();
        input.dispatchEvent(new FocusEvent('focus'));
        input.value = 'Ada Lovelace';
        input.dispatchEvent(new Event('input'));
        input.dispatchEvent(new FocusEvent('blur'));
        await vi.waitFor(() =>
          expect(form.getValue(toFieldRef('name'))).toEqual({ value: 'Ada Lovelace' }),
        );
        await settle();
        expect(name.value).toEqual({ value: 'Ada Lovelace' });

        const checkbox = document.querySelector<HTMLElement>(
          '[role="checkbox"][aria-label="agree"]',
        )!;
        checkbox.click();
        await vi.waitFor(() =>
          expect(form.getValue(toFieldRef('agree'))).toEqual({ checked: true }),
        );
        await settle();
        // Another field changed: the name's ref kept its value.
        expect(nameChanges.at(-1)).toEqual({ value: 'Ada Lovelace' });
        expect(
          nameChanges.filter(
            (value) => value && 'value' in value && value.value === 'Ada Lovelace',
          ),
        ).toHaveLength(1);

        // The cursor is in the box and nothing is typed: it follows its field, and text that was
        // all selected (as Tab selects it) stays so, so typing replaces the new value.
        input.dispatchEvent(new FocusEvent('focus'));
        input.select();
        await form.setValue(toFieldRef('name'), { value: 'Grace' });
        await vi.waitFor(() => expect(input.value).toBe('Grace'));
        await settle();
        expect([input.selectionStart, input.selectionEnd]).toEqual([0, 5]);
        // What someone typed stays until the edit ends; Escape shows what the field holds by then.
        input.value = 'Gra';
        input.dispatchEvent(new Event('input'));
        await form.setValue(toFieldRef('name'), { value: 'Ada Lovelace' });
        await settle();
        expect(input.value).toBe('Gra');
        input.dispatchEvent(new KeyboardEvent('keydown', { key: 'Escape' }));
        input.dispatchEvent(new FocusEvent('blur'));
        await vi.waitFor(() => expect(input.value).toBe('Ada Lovelace'));

        // The checkbox has no border of its own: the layer draws its edge in the setting's color.
        expect(checkbox.style.boxShadow).toContain('#ea580c');
        // The text box has its own border: no edge.
        expect((input.parentElement as HTMLElement).style.boxShadow).toBe('');

        // A press on a field stops at its box, before the page below sees it, and still reaches
        // the field's PDF actions as "mouse down" (the box's own native listener sends it).
        const host = kernel.capability(FormHostToken);
        const events: string[] = [];
        vi.spyOn(host, 'notifyWidgetEvent').mockImplementation((_field, _widget, event) => {
          events.push(event);
        });
        const pagePresses: Event[] = [];
        const pageBelow = wrapper.find('[data-testid="mounted"]').element;
        const onPagePress = (event: Event) => pagePresses.push(event);
        pageBelow.addEventListener('pointerdown', onPagePress);
        input.parentElement!.dispatchEvent(new PointerEvent('pointerdown', { bubbles: true }));
        pageBelow.removeEventListener('pointerdown', onPagePress);
        expect(events).toContain('mouseDown');
        expect(pagePresses).toHaveLength(0);

        // Under a tool that neither fills nor designs (zoom, a stamp, a pen), the controls still
        // show, their edges too, but the layer is inert: no pointer and no input, so the tool
        // works over them. Back on the pointer, they take input again.
        const agree = () =>
          document.querySelector<HTMLElement>('[role="checkbox"][aria-label="agree"]');
        const interaction = kernel.capability(InteractionToken);
        expect(agree()!.closest('[inert]')).toBeNull();
        interaction.activateTool('zoom');
        await settle();
        expect(host.getLayerMode()).toBe('show');
        expect(agree()!.closest('[inert]')).not.toBeNull();
        expect(agree()!.style.boxShadow).toContain('#ea580c');
        expect(document.querySelector('input[aria-label="name"]')).not.toBeNull();
        interaction.activateTool('pointer');
        await settle();
        expect(agree()!.closest('[inert]')).toBeNull();
      } finally {
        wrapper.unmount();
        // The kernel closes its documents first (a second destroy joins the Viewer's).
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});

/**
 * A dropdown is one select for as long as its field shows: a choice keeps the
 * focus where it is, and the focus ring leaves with the focus.
 */
describe('<FormLayer> dropdown', () => {
  it(
    'keeps the focus through a choice, and drops its ring on blur',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await realEngine();
      const context = shallowRef<PageContextValue | null>(null);
      const { kernel, wrapper } = await viewerWith(
        [interactionPlugin(), formPlugin()],
        () => [h(pageWith(context, () => h(FormLayer)))],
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
        await form.create({
          kind: 'combobox',
          name: 'framework',
          options: [
            { label: 'React', value: 'React' },
            { label: 'Vue', value: 'Vue' },
          ],
          widgets: [{ page, rect: { x: 72, y: 100, width: 160, height: 20 } }],
        });
        context.value = letterPage('blank', page);
        await settle();
        const ring = () => document.querySelector('[data-embedpdf-form-focus-ring]');

        const select = await vi.waitFor(() => {
          const found = document.querySelector<HTMLSelectElement>('select[aria-label="framework"]');
          if (!found) throw new Error('no dropdown yet');
          return found;
        });
        select.focus();
        await nextTick();
        expect(ring()).not.toBeNull();

        select.value = 'Vue';
        select.dispatchEvent(new Event('change'));
        await vi.waitFor(() =>
          expect(form.getValue(toFieldRef('framework'))).toEqual({ value: 'Vue' }),
        );
        await settle();

        // The same select, still focused, showing the choice.
        expect(document.querySelector('select[aria-label="framework"]')).toBe(select);
        expect(document.activeElement).toBe(select);
        expect(select.value).toBe('Vue');
        expect(ring()).not.toBeNull();

        select.blur();
        await nextTick();
        expect(ring()).toBeNull();
      } finally {
        wrapper.unmount();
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
      const engine = await realEngine();
      const context = shallowRef<PageContextValue | null>(null);
      const { kernel, wrapper } = await viewerWith(
        [interactionPlugin(), formPlugin()],
        () => [h(pageWith(context, () => h(FormLayer)))],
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
        await form.create({
          kind: 'radio',
          name: 'plan',
          alternateName: 'Plan',
          widgets: [
            { page, rect: { x: 72, y: 100, width: 16, height: 16 }, exportValue: 'Monthly' },
            { page, rect: { x: 200, y: 100, width: 16, height: 16 }, exportValue: 'Yearly' },
          ],
        });
        context.value = letterPage('blank', page);
        await settle();

        const radio = (name: string) =>
          document.querySelector<HTMLElement>(`[role="radio"][aria-label="${name}"]`);
        const monthly = await vi.waitFor(() => {
          const found = radio('Plan: Monthly');
          if (!found) throw new Error('no radio button yet');
          return found;
        });
        const yearly = radio('Plan: Yearly')!;
        expect(monthly.getAttribute('aria-posinset')).toBe('1');
        expect(monthly.getAttribute('aria-setsize')).toBe('2');
        expect(yearly.getAttribute('aria-posinset')).toBe('2');
        expect(yearly.getAttribute('aria-setsize')).toBe('2');
      } finally {
        wrapper.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});

/**
 * A field turned a quarter (`/MK /R`): its control sits in the field's frame,
 * turned with it about its middle, so what's typed reads the way the field
 * does. An unturned field's control is placed as it always was.
 */
describe('<FormLayer> over a turned field', () => {
  it(
    'places the control in the field’s frame and turns it with the field',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await realEngine();
      const context = shallowRef<PageContextValue | null>(null);
      const { kernel, wrapper } = await viewerWith(
        [interactionPlugin(), formPlugin()],
        () => [h(pageWith(context, () => h(FormLayer)))],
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
        // Its frame is 160 × 20; turned 270° it stands 20 wide and 160 tall.
        await form.create({
          kind: 'text',
          name: 'side',
          widgets: [{ page, box: { x: 72, y: 300, width: 160, height: 20 }, rotation: 270 }],
        });
        await form.create({
          kind: 'text',
          name: 'flat',
          widgets: [{ page, rect: { x: 72, y: 100, width: 160, height: 20 } }],
        });
        context.value = letterPage('blank', page);
        await settle();

        const side = await vi.waitFor(() => {
          const found = document.querySelector<HTMLInputElement>('input[aria-label="side"]');
          if (!found) throw new Error('no text box yet');
          return found;
        });
        const box = side.parentElement as HTMLElement;
        expect(box.style.left).toBe('72px');
        expect(box.style.top).toBe('300px');
        expect(box.style.width).toBe('160px');
        expect(box.style.height).toBe('20px');
        expect(box.style.transform).toBe('rotate(270deg)');
        // The item says where it stands: the frame turned about its middle.
        const item = form.listWidgets(page).find((each) => each.label === 'side')!;
        expect(item.rotation).toBe(270);
        expect(item.rect).toEqual({ x: 142, y: 230, width: 20, height: 160 });

        const flat = document.querySelector<HTMLInputElement>('input[aria-label="flat"]')!;
        expect((flat.parentElement as HTMLElement).style.transform).toBe('');
        expect((flat.parentElement as HTMLElement).style.left).toBe('72px');

        // Typing into the turned field fills it in, and it keeps its turn.
        await nextTick();
        side.dispatchEvent(new FocusEvent('focus'));
        side.value = 'Up the page';
        side.dispatchEvent(new Event('input'));
        side.dispatchEvent(new FocusEvent('blur'));
        await vi.waitFor(() =>
          expect(form.getValue(toFieldRef('side'))).toEqual({ value: 'Up the page' }),
        );
        expect(form.listWidgets(page).find((each) => each.label === 'side')!.rotation).toBe(270);
      } finally {
        wrapper.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});

/**
 * With the render plugin, `<FormLayer>` paints each field as the engine draws
 * it: one picture per widget, the one of the state it shows. The engine
 * encodes pictures with a 2D canvas, which happy-dom doesn't have, so the
 * render plugin's pictures are stand-ins here: a URL naming widget and state.
 */
describe('<FormLayer> field pictures', () => {
  it(
    'paints each field, and a checkbox its new state once it changes',
    { timeout: 45_000 },
    async () => {
      const bytes = new Uint8Array(await readFile(resolve(fixtures, 'hello_world.pdf')));
      const engine = await realEngine();
      const context = shallowRef<PageContextValue | null>(null);
      const { kernel, wrapper } = await viewerWith(
        [interactionPlugin(), renderPlugin(), formPlugin()],
        () => h(pageWith(context, () => h(FormLayer))),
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
        await form.create({
          kind: 'text',
          name: 'name',
          widgets: [{ page, rect: { x: 72, y: 100, width: 160, height: 20 } }],
        });
        await form.create({
          kind: 'checkbox',
          name: 'agree',
          widgets: [{ page, rect: { x: 72, y: 140, width: 14, height: 14 } }],
        });
        const [text, check] = kernel.capability(FormHostToken).listShownWidgets(page);
        const checkBox = { x: 72, y: 140, width: 14, height: 14 };
        const picture = (ref: AnnotationRef, state: string | null, rect: typeof checkBox) => ({
          ref,
          mode: 'normal' as const,
          state,
          rect,
          image: {
            objectUrl: () => ({
              abortWith: async () => ({
                url: `blob:${annotationKey(ref)}:${state}`,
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
        context.value = letterPage('blank', page);

        const pictures = () =>
          [...wrapper.element.ownerDocument.querySelectorAll('img')].map((image) =>
            image.getAttribute('src'),
          );
        await vi.waitFor(() => expect(pictures()).toHaveLength(2));
        const checkKey = annotationKey(check!.ref);
        expect(pictures()).toEqual([
          `blob:${annotationKey(text!.ref)}:null`,
          `blob:${checkKey}:Off`,
        ]);
        // Placed at its widget's box, in page pixels.
        expect(document.querySelectorAll('img')[1]!.style.top).toBe('140px');

        // A checkbox switches to the picture it holds: nothing is fetched.
        const asked = fetches.mock.calls.length;
        document.querySelector<HTMLElement>('[role="checkbox"][aria-label="agree"]')!.click();
        await vi.waitFor(() =>
          expect(form.getValue(toFieldRef('agree'))).toEqual({ checked: true }),
        );
        await vi.waitFor(() => expect(pictures()[1]).toBe(`blob:${checkKey}:Yes`));
        expect(fetches.mock.calls.length).toBe(asked);

        // A move takes the picture along: it is drawn where the widget is now, not where the
        // engine drew it, and nothing is fetched.
        await form.updateWidget(check!.ref, { rect: { x: 300, y: 400, width: 14, height: 14 } });
        const moved = () => document.querySelectorAll('img')[1]!.style;
        await vi.waitFor(() => expect(moved().top).toBe('400px'));
        expect(moved().left).toBe('300px');
        expect(pictures()[1]).toBe(`blob:${checkKey}:Yes`);
        expect(fetches.mock.calls.length).toBe(asked);

        // A fill shows at once: the painter draws the new value while the page's newer pictures
        // load (here they never do). The check box keeps its picture: it didn't change.
        fetches.mockReturnValue(new Promise(() => {}) as never);
        await form.setValue(toFieldRef('name'), { value: 'Ada' });
        const painted = () =>
          [...document.querySelectorAll('svg text')].map((text) => text.textContent).join(' ');
        await vi.waitFor(() => expect(painted()).toBe('Ada'));
        expect(pictures()).toEqual([`blob:${checkKey}:Yes`]);
      } finally {
        wrapper.unmount();
        await kernel.destroy();
        await engine.destroy();
      }
    },
  );
});
