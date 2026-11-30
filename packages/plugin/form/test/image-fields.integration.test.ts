/**
 * Image fields on a real engine. A push button is an image field when the engine says it takes
 * an image (`takesImage`: every box's press runs Acrobat's import-icon script and nothing
 * else), and then every one of its boxes is an image box (`control: 'image'`). Nothing else
 * decides: a button that only shows a picture, such as a logo, is a button, and so is one with
 * the script on some of its boxes only. The plugin keeps the fact true as boxes change, with no
 * reload. `setButtonImage()` puts a picture into an image field as one change, gated by the
 * right to fill the field in, and refuses any other push button; cancelled while its picture
 * loads, it writes nothing. An empty one is empty, a required one is on `validate()`'s list, and
 * `prefill()` leaves it. The two tools place one, `addWidget()` keeps it one, and a picture
 * anyone put in is locked by the next signature.
 */
import { createKernel, timerClock, type DocumentHandle, type Engine } from '@embedpdf/core';
import { createLocalEngine } from '@embedpdf/engine';
import {
  ANYONE_FIELDS_PDF,
  ANYONE_FIELD_TOKENS,
  BANDS_PNG,
  IMAGE_FIELD_PDF,
  PICTURE_BUTTON_PDF,
} from '@embedpdf/engine-core/conformance';
import {
  annotationKey,
  type AnnotationRef,
  type Change,
  type ChangeOp,
  type FormField,
  type FormFieldRef,
  type PageRef,
  type PdfActionWrite,
} from '@embedpdf/engine-core/runtime';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { AnnotationToken } from '@embedpdf/plugin-annotation/contract/host';
import { historyPlugin, HistoryToken } from '@embedpdf/plugin-history';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract/host';
import { renderPlugin } from '@embedpdf/plugin-render';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { FormConfig } from '../src/contract';
import { formPlugin } from '../src/form.plugin';
import { FormToken } from '../src/host-contract';

let engine: Engine;
/** The picture-button fixture with its three picture-only buttons made image fields. */
let imageFields: Uint8Array;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  imageFields = await authored(PICTURE_BUTTON_PDF, async (doc) => {
    for (const name of ['acrobat_image', 'buyer_initials', 'seller_initials']) {
      await doc.forms.update(ref(name), { takesImage: true });
    }
  });
});
afterAll(async () => {
  await engine.destroy();
});

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const EVERYTHING = { scope: ['*'], identity: {} };
/** A tint for every field that takes a value: by default only a group's or anyone's field has one. */
const TINTED: FormConfig = { fields: { tintColor: '#fde68a' } };

/** A signature's bytes: the engine stores them and judges nothing by them. */
const PLACEHOLDER_CMS = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);

/** Acrobat's image field press, as a write. */
const IMPORT_ICON: PdfActionWrite = {
  type: 'javascript',
  script: 'event.target.buttonImportIcon();',
};

interface Session {
  readonly scope: readonly string[];
  readonly identity: Record<string, string>;
}

/** The engine, with every change this session sends written down before it goes on. */
function recording(inner: Engine, sent: ChangeOp[][], opened: (doc: DocumentHandle) => void) {
  const record = (doc: DocumentHandle): DocumentHandle =>
    new Proxy(doc, {
      get(target, prop) {
        if (prop === 'apply') {
          return (change: Change, options: unknown) => {
            if ('ops' in change) sent.push([...change.ops]);
            return target.apply(change, options as never);
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === 'with' && typeof value === 'function') {
          return (...args: unknown[]) => record(value.apply(target, args) as DocumentHandle);
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  return new Proxy(inner, {
    get(target, prop) {
      if (prop === 'open') {
        return async (...args: Parameters<Engine['open']>) => {
          const doc = await target.open(...args);
          opened(doc);
          return record(doc);
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  }) as Engine;
}

async function boot(bytes: Uint8Array, session: Session = EVERYTHING, config: FormConfig = {}) {
  const sent: ChangeOp[][] = [];
  let inner: DocumentHandle | null = null;
  const kernel = createKernel({
    clock: { ...timerClock, today: () => ({ year: 2026, month: 11, day: 27 }) },
    engine: recording(engine, sent, (doc) => (inner = doc)),
    plugins: [
      interactionPlugin(),
      renderPlugin(),
      annotationPlugin(),
      formPlugin(config),
      historyPlugin(),
    ],
  });
  await kernel.documents.open({ kind: 'bytes', id: `images-${Math.random()}`, bytes }, {
    scope: [...session.scope, 'doc.forms.read'],
    identity: session.identity,
  } as never);
  const doc = inner as DocumentHandle | null;
  if (!doc) throw new Error('the document did not open');
  const form = kernel.capability(FormToken);
  const annotation = kernel.capability(AnnotationToken);
  const interaction = kernel.capability(InteractionToken);
  const history = kernel.capability(HistoryToken);
  await form.refresh();
  await annotation.whenSynced();
  const page = (await doc.pages.list()).pages[0]!.ref as PageRef;
  await form.ensureLoaded(page);
  /** A field's boxes on the page, in the field's own order. */
  const boxesOf = (name: string) => {
    const items = form.listWidgets(page);
    return (form.get(ref(name))?.widgets ?? []).flatMap((widget) => {
      const item = items.find((candidate) => candidate.annotObjectNumber === widget.objectNumber);
      return item ? [item] : [];
    });
  };
  const boxOf = (name: string) => boxesOf(name)[0];
  /** What the box under the middle of each of a field's boxes is. */
  const hitsOn = (name: string) =>
    boxesOf(name).map(({ rect }) =>
      form.getWidgetAt(page, { x: rect.x + rect.width / 2, y: rect.y + rect.height / 2 }),
    );
  /** A field's boxes as the annotation plugin shows them while the form is designed. */
  const lentOf = (name: string) => {
    const items = annotation.listPageItems(page);
    return (form.get(ref(name))?.widgets ?? []).map((widget) =>
      items.find(
        (item) =>
          item.id ===
          annotationKey({
            kind: 'objectNumber',
            page: widget.page!,
            objectNumber: widget.objectNumber,
          }),
      ),
    );
  };
  const pointer = (phase: 'move' | 'down' | 'up', point: { x: number; y: number }) =>
    interaction.dispatchPointer({
      phase,
      viewport: { x: 0, y: 0 },
      page: { ref: page, point },
      modifiers: { shift: false, alt: false, ctrl: false, meta: false },
    });
  const place = async (tool: string, point: { x: number; y: number }): Promise<FormField> => {
    const before = new Set(form.list().map((field) => field.name));
    interaction.activateTool(tool);
    pointer('down', point);
    pointer('up', point);
    let placed: FormField | undefined;
    await vi.waitFor(async () => {
      placed = (await doc.forms.list()).fields.find((field) => !before.has(field.name));
      expect(placed).toBeDefined();
    });
    await vi.waitFor(() => expect(form.get(placed!.ref)).not.toBeNull());
    return form.get(placed!.ref)!;
  };
  const undo = (): Promise<void> =>
    new Promise((resolve, reject) => {
      const offDone = history.onUndone(() => {
        offDone();
        offFailed();
        resolve();
      });
      const offFailed = history.onUndoFailed((event) => {
        offDone();
        offFailed();
        reject(new Error(`undo failed: ${JSON.stringify(event)}`));
      });
      history.undo();
    });
  /** What the plugin says a push button is, beside what the engine reads now. */
  const factOf = async (name: string) => ({
    plugin: (form.get(ref(name)) as { takesImage?: boolean } | null)?.takesImage,
    engine: ((await doc.forms.get(ref(name))) as { takesImage?: boolean } | null)?.takesImage,
    controls: boxesOf(name).map((item) => item.control),
  });
  return {
    kernel,
    doc,
    form,
    annotation,
    interaction,
    page,
    sent,
    boxOf,
    boxesOf,
    hitsOn,
    lentOf,
    pointer,
    place,
    undo,
    factOf,
    destroy: () => kernel.destroy(),
  };
}

/** What a call rejects with: its code and, for a refusal, the permission it names. */
const refusalOf = (attempt: Promise<unknown>) =>
  attempt.then(
    () => 'resolved',
    (error: { code?: string; permission?: string }) =>
      error.permission ? { code: error.code, permission: error.permission } : error.code,
  );

/** `bytes` after `write` ran on a document opened with everything. */
async function authored(
  bytes: Uint8Array,
  write: (doc: DocumentHandle, page: PageRef) => Promise<void>,
): Promise<Uint8Array> {
  const doc = await engine.open(
    { kind: 'bytes', id: `author-${Math.random()}`, bytes: bytes.slice() },
    { scope: ['*'] },
  );
  const page = (await doc.pages.list()).pages[0]!.ref;
  await write(doc, page);
  const out = await doc.download();
  await doc.close();
  return out;
}

/** A field's box, as an annotation ref. */
function boxRefOf(field: FormField | null, at = 0): AnnotationRef {
  const widget = field!.widgets[at]!;
  return { kind: 'objectNumber', page: widget.page!, objectNumber: widget.objectNumber };
}

describe('which push button is an image field', () => {
  it('the engine’s fact decides, for every box of the button', async () => {
    const sender = await boot(IMAGE_FIELD_PDF);
    try {
      const controls = Object.fromEntries(
        [
          'Image10_af_image',
          'on_mouse_up',
          'spaced_script',
          'other_events',
          'logo',
          'submit_icon',
          'other_script',
          'more_statements',
          'chained',
          'both_events',
          'mixed_boxes',
          'two_boxes',
          'plain_button',
        ].map((name) => [name, sender.boxesOf(name).map((item) => item.control)]),
      );
      expect(controls).toEqual({
        // As Acrobat's Image field tool writes one: one object that is field and box, the
        // script as its activation action, icon only.
        Image10_af_image: ['image'],
        on_mouse_up: ['image'],
        spaced_script: ['image'],
        other_events: ['image'],
        // A picture in a box that shows it alone, and no action: a button.
        logo: ['button'],
        submit_icon: ['button'],
        other_script: ['button'],
        more_statements: ['button'],
        chained: ['button'],
        both_events: ['button'],
        // The script on one box and none on the other: a button, both boxes.
        mixed_boxes: ['button', 'button'],
        two_boxes: ['image', 'image'],
        plain_button: ['button'],
      });
      // The hit test says the same of each box.
      expect(sender.hitsOn('Image10_af_image').map((hit) => hit?.imageBox)).toEqual([true]);
      expect(sender.hitsOn('two_boxes').map((hit) => hit?.imageBox)).toEqual([true, true]);
      expect(sender.hitsOn('logo').map((hit) => hit?.imageBox)).toEqual([false]);
      expect(sender.hitsOn('mixed_boxes').map((hit) => hit?.imageBox)).toEqual([false, false]);
      expect(sender.hitsOn('submit_icon').map((hit) => hit?.imageBox)).toEqual([false]);
      // Acrobat's image field is one to fill in: empty, and the user's.
      expect(sender.boxOf('Image10_af_image')).toMatchObject({
        hasImage: false,
        empty: true,
        yours: true,
      });
    } finally {
      await sender.destroy();
    }
  });

  it('a button that only shows a picture, and one with the script on some boxes, are buttons in every answer', async () => {
    const bytes = await authored(IMAGE_FIELD_PDF, async (doc) => {
      for (const name of ['logo', 'mixed_boxes', 'Image10_af_image']) {
        await doc.forms.update(ref(name), {
          required: true,
          purpose: 'initials',
          placeholder: 'Put a picture here',
        });
      }
    });
    const sender = await boot(bytes, EVERYTHING, TINTED);
    try {
      const { form, sent, interaction } = sender;
      expect(form.get(ref('logo'))).toMatchObject({ hasImage: true, takesImage: false });
      expect(form.get(ref('mixed_boxes'))).toMatchObject({ takesImage: false });
      for (const name of ['logo', 'mixed_boxes']) {
        for (const box of sender.boxesOf(name)) {
          // A button holds no value: never empty, never the user's, as the PDF has it.
          expect(box).toMatchObject({
            control: 'button',
            yours: false,
            empty: false,
            accent: null,
            placeholder: null,
          });
        }
      }
      // The image field beside them is the user's, tinted, and says what goes in it.
      expect(sender.boxOf('Image10_af_image')).toMatchObject({
        control: 'image',
        yours: true,
        empty: true,
        accent: { color: '#fde68a' },
        placeholder: 'Put a picture here',
      });
      // Required, and still not asked for: only the image field is.
      expect(form.validate().missing.map((field) => field.name)).toEqual(['Image10_af_image']);
      // No picture goes in, and none comes out: nothing is sent.
      const before = sent.length;
      for (const name of ['logo', 'mixed_boxes']) {
        expect(await refusalOf(form.setButtonImage(ref(name), { source: BANDS_PNG }))).toBe(
          'invalid-input',
        );
        expect(await refusalOf(form.setButtonImage(ref(name), null))).toBe('invalid-input');
      }
      expect(sent.length).toBe(before);
      expect(form.get(ref('logo'))).toMatchObject({ hasImage: true });
      // Designed, a button shows no tint and no placeholder; the image field shows both.
      interaction.activateTool('form-edit');
      for (const name of ['logo', 'mixed_boxes']) {
        for (const lent of sender.lentOf(name)) {
          expect(lent).toBeDefined();
          expect(lent?.accent ?? null).toBeNull();
          expect(lent?.placeholder ?? null).toBeNull();
        }
      }
      const [image] = sender.lentOf('Image10_af_image');
      expect(image?.accent).toMatchObject({ color: '#fde68a' });
      expect(image?.placeholder).toMatchObject({ text: 'Put a picture here', align: 'center' });
    } finally {
      await sender.destroy();
    }
  });
});

describe('the fact follows the button’s boxes, with no reload', () => {
  it('a box’s new press changes what its button is, and undo changes it back', async () => {
    const sender = await boot(IMAGE_FIELD_PDF);
    try {
      const { form } = sender;
      expect(await sender.factOf('two_boxes')).toEqual({
        plugin: true,
        engine: true,
        controls: ['image', 'image'],
      });
      // One box's press goes: the button is a button, both boxes.
      await form.updateWidget(boxRefOf(form.get(ref('two_boxes'))), {
        actions: { activate: null },
      });
      expect(await sender.factOf('two_boxes')).toEqual({
        plugin: false,
        engine: false,
        controls: ['button', 'button'],
      });
      await sender.undo();
      await vi.waitFor(async () =>
        expect(await sender.factOf('two_boxes')).toEqual({
          plugin: true,
          engine: true,
          controls: ['image', 'image'],
        }),
      );
      // The box that lacked the script gets it: the button is an image field, both boxes.
      await form.updateWidget(boxRefOf(form.get(ref('mixed_boxes')), 1), {
        actions: { activate: IMPORT_ICON },
      });
      expect(await sender.factOf('mixed_boxes')).toEqual({
        plugin: true,
        engine: true,
        controls: ['image', 'image'],
      });
      // An event that is no press says nothing either way.
      await form.updateWidget(boxRefOf(form.get(ref('mixed_boxes'))), {
        actions: { cursorEnter: { type: 'named', name: 'NextPage' } },
      });
      expect(await sender.factOf('mixed_boxes')).toMatchObject({ plugin: true, engine: true });
    } finally {
      await sender.destroy();
    }
  });

  it('`update({ takesImage })` switches a button either way, and never over a press that does something', async () => {
    const sender = await boot(IMAGE_FIELD_PDF);
    try {
      const { form } = sender;
      // The logo made a field people fill in: it keeps its picture, and takes another.
      await form.update(ref('logo'), { takesImage: true });
      expect(await sender.factOf('logo')).toEqual({
        plugin: true,
        engine: true,
        controls: ['image'],
      });
      expect(sender.boxOf('logo')).toMatchObject({ hasImage: true, empty: false, yours: true });
      await form.update(ref('logo'), { takesImage: false });
      expect(await sender.factOf('logo')).toEqual({
        plugin: false,
        engine: false,
        controls: ['button'],
      });
      // A button whose press submits the form keeps its action: the write is refused.
      expect(await refusalOf(form.update(ref('submit_icon'), { takesImage: true }))).toBe(
        'invalid-input',
      );
      expect(await sender.factOf('submit_icon')).toEqual({
        plugin: false,
        engine: false,
        controls: ['button'],
      });
    } finally {
      await sender.destroy();
    }
  });

  it('a box that goes, and one that comes, change it too', async () => {
    const sender = await boot(IMAGE_FIELD_PDF);
    try {
      const { form } = sender;
      // The box without the script is deleted: what is left is an image field.
      await form.deleteWidget(boxRefOf(form.get(ref('mixed_boxes')), 1));
      expect(await sender.factOf('mixed_boxes')).toEqual({
        plugin: true,
        engine: true,
        controls: ['image'],
      });
      await sender.undo();
      await vi.waitFor(async () =>
        expect(await sender.factOf('mixed_boxes')).toEqual({
          plugin: false,
          engine: false,
          controls: ['button', 'button'],
        }),
      );
      // The same box taken out of the field, and left on the page.
      await form.removeWidget(ref('mixed_boxes'), boxRefOf(form.get(ref('mixed_boxes')), 1));
      expect(await sender.factOf('mixed_boxes')).toEqual({
        plugin: true,
        engine: true,
        controls: ['image'],
      });
      // One more place of an image field is an image box.
      const { widget } = await form.addWidget(ref('two_boxes'));
      expect(widget).toMatchObject({ layout: 'image' });
      expect(await sender.factOf('two_boxes')).toEqual({
        plugin: true,
        engine: true,
        controls: ['image', 'image', 'image'],
      });
      // A place with a press of its own makes the button a button.
      await form.addWidget(ref('two_boxes'), {
        actions: { activate: { type: 'named', name: 'Print' } },
      });
      expect(await sender.factOf('two_boxes')).toEqual({
        plugin: false,
        engine: false,
        controls: ['button', 'button', 'button', 'button'],
      });
      await sender.undo();
      await vi.waitFor(async () =>
        expect(await sender.factOf('two_boxes')).toEqual({
          plugin: true,
          engine: true,
          controls: ['image', 'image', 'image'],
        }),
      );
    } finally {
      await sender.destroy();
    }
  });
});

describe('a picture in an image field', () => {
  it('goes in as one change and one step to undo, said at once and drawn once the engine answers', async () => {
    const filler = await boot(imageFields, FILLER);
    try {
      const { form, sent } = filler;
      expect(filler.boxOf('buyer_initials')).toMatchObject({ yours: true, empty: true });
      const before = sent.length;
      const written = form.setButtonImage(ref('buyer_initials'), { source: BANDS_PNG });
      // The resolve reads the bytes first; the box says it holds a picture as soon as it's sent.
      await vi.waitFor(() =>
        expect(filler.boxOf('buyer_initials')).toMatchObject({ hasImage: true, empty: false }),
      );
      const { field } = await written;
      expect(field).toMatchObject({ kind: 'pushbutton', hasImage: true, takesImage: true });
      expect(sent.length - before).toBe(1);
      expect(sent.at(-1)!).toEqual([
        { type: 'forms.setButtonImage', field: field.ref, image: expect.any(Uint8Array) },
      ]);
      // One step back takes it out.
      await filler.undo();
      await vi.waitFor(() =>
        expect(filler.boxOf('buyer_initials')).toMatchObject({ hasImage: false, empty: true }),
      );
      // `null` takes a picture out.
      expect(form.get(ref('acrobat_image'))).toMatchObject({ hasImage: true });
      await form.setButtonImage(ref('acrobat_image'), null);
      expect(form.get(ref('acrobat_image'))).toMatchObject({ hasImage: false });
    } finally {
      await filler.destroy();
    }
  });

  it('is filling in: refused for a field the session may not fill in, and for a field that is no image field', async () => {
    const buyer = await boot(imageFields, BUYER);
    try {
      const { form } = buyer;
      expect(form.canFill(ref('buyer_initials'))).toBe(true);
      expect(form.canFill(ref('seller_initials'))).toBe(false);
      await form.setButtonImage(ref('buyer_initials'), { source: BANDS_PNG });
      expect(form.get(ref('buyer_initials'))).toMatchObject({ hasImage: true });
      expect(
        await refusalOf(form.setButtonImage(ref('seller_initials'), { source: BANDS_PNG })),
      ).toEqual({ code: 'permission-denied', permission: 'fields:fill:group=seller' });
      // Another signer's image field is theirs: as the PDF has it.
      expect(buyer.boxOf('seller_initials')).toMatchObject({ yours: false, accent: null });
    } finally {
      await buyer.destroy();
    }
    const everything = await boot(imageFields);
    try {
      const { form, sent } = everything;
      const before = sent.length;
      expect(await refusalOf(form.setButtonImage(ref('text_field'), { source: BANDS_PNG }))).toBe(
        'invalid-input',
      );
      // A push button whose box shows its image alone, and that takes none.
      expect(everything.boxOf('layout_1')).toMatchObject({ control: 'button' });
      expect(await refusalOf(form.setButtonImage(ref('layout_1'), { source: BANDS_PNG }))).toBe(
        'invalid-input',
      );
      expect(sent.length).toBe(before);
    } finally {
      await everything.destroy();
    }
  });

  it('cancelled while its picture loads, it writes nothing', async () => {
    const filler = await boot(imageFields, FILLER);
    try {
      const { form, sent } = filler;
      // A picture whose bytes come when the test lets them.
      let release!: () => void;
      const held = new Promise<void>((resolve) => (release = resolve));
      const slow = new Blob([BANDS_PNG], { type: 'image/png' });
      const read = slow.arrayBuffer.bind(slow);
      const asked = vi.fn();
      slow.arrayBuffer = async () => {
        asked();
        await held;
        return read();
      };
      const before = sent.length;
      const cancel = new AbortController();
      const written = refusalOf(
        form.setButtonImage(ref('buyer_initials'), { source: slow }, { signal: cancel.signal }),
      );
      await vi.waitFor(() => expect(asked).toHaveBeenCalled());
      cancel.abort();
      release();
      expect(await written).toBe('operation-cancelled');
      // Nothing was staged: no change went to the engine, and the field holds no picture.
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(sent.length).toBe(before);
      expect(filler.boxOf('buyer_initials')).toMatchObject({ hasImage: false, empty: true });
      expect(await filler.doc.forms.get(ref('buyer_initials'))).toMatchObject({ hasImage: false });
      // The same call, not cancelled, writes.
      await form.setButtonImage(ref('buyer_initials'), { source: new Blob([BANDS_PNG]) });
      expect(sent.length - before).toBe(1);
    } finally {
      await filler.destroy();
    }
  });

  it('a required empty one is still to fill in, until it holds a picture; prefill() leaves it', async () => {
    const bytes = await authored(imageFields, async (doc) => {
      await doc.forms.update(ref('buyer_initials'), { required: true, purpose: 'initials' });
    });
    const buyer = await boot(bytes, BUYER);
    try {
      const { form } = buyer;
      const missing = () => form.validate().missing.map((field) => field.name);
      expect(missing()).toEqual(['buyer_initials']);
      // In the middle of the box, where the picture goes, whatever alignment the button has.
      expect(buyer.boxOf('buyer_initials')).toMatchObject({
        required: true,
        placeholder: 'Initials',
        placeholderAlign: 'center',
      });
      // No identity value is a picture: it is neither written nor listed.
      const prefilled = await form.prefill();
      expect(prefilled.applied).toEqual([]);
      expect(prefilled.skipped).toEqual([]);
      await form.setButtonImage(ref('buyer_initials'), { source: BANDS_PNG });
      expect(missing()).toEqual([]);
      expect(buyer.boxOf('buyer_initials')).toMatchObject({ placeholder: null, empty: false });
    } finally {
      await buyer.destroy();
    }
  });

  it('anyone fills one in, and the first signature locks it', async () => {
    const bytes = await authored(ANYONE_FIELDS_PDF, async (doc, page) => {
      await doc.forms.create({
        kind: 'pushbutton',
        name: 'anyone_initials',
        assignment: { kind: 'anyone' },
        takesImage: true,
        widgets: [{ page, rect: { x: 200, y: 200, width: 72, height: 36 }, layout: 'image' }],
      });
    });
    // Dana puts her initials in and signs.
    const dana = await engine.open(
      { kind: 'bytes', id: `dana-${Math.random()}`, bytes: bytes.slice() },
      { ...ANYONE_FIELD_TOKENS.dana, scope: [...ANYONE_FIELD_TOKENS.dana.scope] } as never,
    );
    await dana.forms.setButtonImage(ref('anyone_initials'), BANDS_PNG);
    const prepared = await dana.signatures.prepare({ field: ref('dana_sig') });
    await dana.signatures.complete({
      signingId: prepared.signingId,
      cms: PLACEHOLDER_CMS,
      expectedVersion: prepared.expectedVersion,
    });
    const signed = await dana.download();
    await dana.close();
    const ada = await boot(signed, {
      scope: [...ANYONE_FIELD_TOKENS.ada.scope],
      identity: ANYONE_FIELD_TOKENS.ada.identity,
    });
    try {
      expect(ada.form.get(ref('anyone_initials'))).toMatchObject({
        hasImage: true,
        takesImage: true,
        readOnly: true,
      });
      expect(ada.boxOf('anyone_initials')).toMatchObject({
        control: 'image',
        yours: false,
        accent: null,
        disabled: true,
      });
    } finally {
      await ada.destroy();
    }
  });
});

describe('placing an image field', () => {
  it('the two tools place one, shown before the click; addWidget() keeps it one', async () => {
    const sender = await boot(PICTURE_BUTTON_PDF, EVERYTHING, TINTED);
    try {
      const { form, annotation, interaction, page } = sender;
      // Before the click: the image field it places, see-through, tinted, with what it's for.
      interaction.activateTool('signer-initials');
      sender.pointer('move', { x: 420, y: 400 });
      const ghost = annotation.listPageItems(page).find((item) => item.source === 'ghost');
      expect(ghost).toMatchObject({
        placeholder: { text: 'Initials', align: 'center' },
        ghostOpacity: 0.5,
        accent: { color: '#fde68a' },
      });

      const initials = await sender.place('signer-initials', { x: 420, y: 400 });
      expect(initials).toMatchObject({
        kind: 'pushbutton',
        purpose: 'initials',
        hasImage: false,
        takesImage: true,
      });
      // As the engine reads it back: Acrobat's press on the box.
      expect(await sender.doc.forms.get(initials.ref)).toMatchObject({ takesImage: true });
      const row = form.getWidget(boxRefOf(initials));
      expect(row).toMatchObject({ layout: 'image', caption: null });
      // A signing tool: no border, no background, and required.
      expect(row).toMatchObject({ color: null, interiorColor: null });
      expect(initials.required).toBe(true);
      const [lent] = sender.lentOf(initials.name);
      expect(lent?.placeholder).toMatchObject({ text: 'Initials' });
      expect(lent?.accent).toMatchObject({ color: '#fde68a' });

      // A form tool: an image field in a box of its own, not required.
      const image = await sender.place('form-image', { x: 420, y: 520 });
      expect(image).toMatchObject({
        kind: 'pushbutton',
        purpose: null,
        takesImage: true,
        required: false,
      });
      expect(form.getWidget(boxRefOf(image))).toMatchObject({
        layout: 'image',
        color: '#6b7280',
        interiorColor: '#ffffff',
        strokeWidth: 1,
      });

      // One more place shows the same picture, as an image box too.
      const { widget } = await form.addWidget(initials.ref);
      expect(widget).toMatchObject({ layout: 'image' });

      interaction.activateTool('pointer');
      await vi.waitFor(() =>
        expect(sender.boxesOf(initials.name).map((item) => item.control)).toEqual([
          'image',
          'image',
        ]),
      );
      expect(sender.boxOf(initials.name)).toMatchObject({ placeholder: 'Initials', yours: true });
      expect(sender.boxOf(image.name)).toMatchObject({ control: 'image', placeholder: null });
    } finally {
      await sender.destroy();
    }
  });

  it('an app’s own tool made from one places an image field too, and the button tool a button', async () => {
    const sender = await boot(PICTURE_BUTTON_PDF, EVERYTHING, {
      ...TINTED,
      tools: [{ id: 'form-photo', extends: 'form-image', field: { purpose: 'photo' } }],
    });
    try {
      const { annotation, interaction, page } = sender;
      interaction.activateTool('form-photo');
      sender.pointer('move', { x: 420, y: 400 });
      const ghost = annotation.listPageItems(page).find((item) => item.source === 'ghost');
      expect(ghost?.accent).toMatchObject({ color: '#fde68a' });
      const photo = await sender.place('form-photo', { x: 420, y: 400 });
      expect(photo).toMatchObject({ kind: 'pushbutton', purpose: 'photo', takesImage: true });
      expect(sender.lentOf(photo.name)[0]?.accent).toMatchObject({ color: '#fde68a' });

      // The button tool's ghost and its button: no tint, a button takes no value.
      interaction.activateTool('form-button');
      sender.pointer('move', { x: 420, y: 520 });
      const buttonGhost = annotation.listPageItems(page).find((item) => item.source === 'ghost');
      expect(buttonGhost).toBeDefined();
      expect(buttonGhost?.accent ?? null).toBeNull();

      const button = await sender.place('form-button', { x: 420, y: 520 });
      expect(button).toMatchObject({ kind: 'pushbutton', takesImage: false });
      expect(sender.lentOf(button.name)[0]?.accent ?? null).toBeNull();
      interaction.activateTool('pointer');
      await vi.waitFor(() =>
        expect([sender.boxOf(photo.name)?.control, sender.boxOf(button.name)?.control]).toEqual([
          'image',
          'button',
        ]),
      );
    } finally {
      await sender.destroy();
    }
  });
});

const FILLER: Session = {
  scope: ['doc.open', 'doc.render', 'doc.forms.fill'],
  identity: {},
};
const BUYER: Session = {
  scope: ['doc.open', 'doc.render', 'fields:fill:group=buyer', 'fields:sign:group=buyer'],
  identity: { userId: 'alice', displayName: 'Alice' },
};
