/**
 * What a field is for, and the shape of its value, on a real engine: a field placed with a value
 * tool keeps its purpose through a save, an empty one shows its purpose's label, `prefill()`
 * writes the session's own values as one change, a date field made here reads as one after a
 * save, and a date is checked and shown the same way with the document's scripts on and off.
 * An empty field shows its own placeholder, the text its author wrote, before its purpose's
 * label: while filling, in design mode and in a tool's ghost.
 */
import { createKernel, timerClock, type DocumentHandle, type Engine } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import { BANDS_PNG, CHANGE_FIXTURE_PDF } from '@embedpdf/engine-core/conformance';
import {
  annotationKey,
  FIELD_PLACEHOLDER_MAX_LENGTH,
  type AnnotationRef,
  type Change,
  type ChangeOp,
  type FormField,
  type FormFieldRef,
  type PageRef,
} from '@embedpdf/engine-core/runtime';
import { actionsPlugin } from '@embedpdf/plugin-actions';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { AnnotationToken } from '@embedpdf/plugin-annotation/contract/host';
import { historyPlugin, HistoryToken } from '@embedpdf/plugin-history';
import { i18nPlugin, I18nToken } from '@embedpdf/plugin-i18n';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { InteractionToken } from '@embedpdf/plugin-interaction/contract/host';
import { renderPlugin } from '@embedpdf/plugin-render';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { FORM_DEFAULTS, type FormConfig } from '../src/contract';
import { formPlugin } from '../src/form.plugin';
import { FormToken, type FormHostCapability } from '../src/host-contract';

let engine: Engine;
/** The fixture's own fields, which the tests leave alone. */
let fixtureFields: ReadonlySet<string>;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  const doc = await engine.open(
    { kind: 'bytes', id: 'fixture', bytes: CHANGE_FIXTURE_PDF.slice() },
    { scope: ['*'] },
  );
  fixtureFields = new Set((await doc.forms.list()).fields.map((field) => field.name));
  await doc.close();
});
afterAll(async () => {
  await engine.destroy();
});

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });

/** The day the tests run on, as the host's calendar says: what `prefill()` writes as the date. */
const TODAY = { year: 2026, month: 11, day: 26 };

const DANA = {
  userId: 'u_381',
  displayName: 'Dana Smith',
  email: 'dana@fernquill.example',
  organization: 'Fernquill Ltd',
  title: 'Operations',
};

/** The engine, with every change this session sends written down before it goes on. */
function recording(
  inner: Engine,
  sent: ChangeOp[][],
  opened: (doc: DocumentHandle) => void,
): Engine {
  const record = (doc: DocumentHandle): DocumentHandle =>
    new Proxy(doc, {
      get(target, prop) {
        if (prop === 'apply') {
          return (change: Change, options: unknown) => {
            // An undo names the change it undoes, and carries no ops of its own.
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
  });
}

interface BootOptions {
  readonly scope?: readonly string[];
  readonly identity?: Record<string, string>;
  readonly config?: FormConfig;
  /** Whether the document's scripts run: the actions plugin with JavaScript on. */
  readonly scripts?: boolean;
  /** The viewer's language, with the i18n plugin; without it, there is no i18n plugin. */
  readonly locale?: string;
  /** The day the host's calendar says; {@link TODAY} unless a test says another. */
  readonly today?: { year: number; month: number; day: number };
  /** What the app does the moment the document is open, before the form's fields are read. */
  readonly early?: (form: FormHostCapability) => Promise<void>;
}

async function boot(bytes: Uint8Array, options: BootOptions = {}) {
  let inner: DocumentHandle | null = null;
  const sent: ChangeOp[][] = [];
  const kernel = createKernel({
    // The host's timers, and a calendar that says what day it is.
    clock: { ...timerClock, today: () => options.today ?? TODAY },
    engine: recording(engine, sent, (doc) => (inner = doc)),
    plugins: [
      interactionPlugin(),
      renderPlugin(),
      ...(options.scripts
        ? [actionsPlugin({ javascript: { enabled: true, sandboxFactory: createQuickJsSandbox } })]
        : []),
      annotationPlugin(),
      formPlugin(options.config ?? {}),
      historyPlugin(),
      // The app's languages, with no strings of its own: the labels are EmbedPDF's.
      ...(options.locale
        ? [
            i18nPlugin({
              locale: options.locale,
              locales: [
                { code: 'en', name: 'English', translations: {} },
                { code: 'nl', name: 'Nederlands', translations: {} },
              ],
            }),
          ]
        : []),
    ],
  });
  await kernel.documents.open({ kind: 'bytes', id: `purposes-${Math.random()}`, bytes }, {
    scope: options.scope ?? ['*'],
    ...(options.identity ? { identity: options.identity } : {}),
  } as never);
  const doc = inner as DocumentHandle | null;
  if (!doc) throw new Error('the document did not open');
  const form = kernel.capability(FormToken);
  await options.early?.(form);
  const annotation = kernel.capability(AnnotationToken);
  const interaction = kernel.capability(InteractionToken);
  const history = kernel.capability(HistoryToken);
  await form.refresh();
  await annotation.whenSynced();
  const page = (await doc.pages.list()).pages[0]!.ref as PageRef;
  await form.ensureLoaded(page);
  const widgetOf = (field: FormField): AnnotationRef => {
    const widget = field.widgets[0]!;
    return { kind: 'objectNumber', page: widget.page!, objectNumber: widget.objectNumber };
  };
  /** A click on the page with a field tool, and the field it placed once the engine answered. */
  const place = async (tool: string, point: { x: number; y: number }): Promise<FormField> => {
    const before = new Set(form.list().map((field) => field.name));
    interaction.activateTool(tool);
    const sample = (phase: 'down' | 'up') => ({
      phase,
      viewport: { x: 0, y: 0 },
      page: { ref: page, point },
      modifiers: { shift: false, alt: false, ctrl: false, meta: false },
    });
    interaction.dispatchPointer(sample('down'));
    interaction.dispatchPointer(sample('up'));
    let placed: FormField | undefined;
    await vi.waitFor(async () => {
      const read = (await doc.forms.list()).fields.find((field) => !before.has(field.name));
      expect(read).toBeDefined();
      placed = read;
    });
    await vi.waitFor(() => expect(form.get(placed!.ref)).not.toBeNull());
    return form.get(placed!.ref)!;
  };
  /** One step back, or forward again, once the engine answered. */
  const step = (direction: 'undo' | 'redo'): Promise<void> =>
    new Promise((resolve, reject) => {
      const offDone = history.onUndone(() => {
        offDone();
        offFailed();
        resolve();
      });
      const offFailed = history.onUndoFailed((event) => {
        offDone();
        offFailed();
        reject(new Error(`${direction} failed: ${JSON.stringify(event)}`));
      });
      history[direction]();
    });
  /** The box of a field as the form layer draws it. */
  const boxOf = (name: string) =>
    form.listWidgets(page).find((item) => form.get(item.fieldRef)?.name === name);
  /** Each of the test's fields' value as the engine holds it now. */
  const truth = async () =>
    Object.fromEntries(
      (await doc.forms.list()).fields
        .filter((field) => !fixtureFields.has(field.name))
        .map((field) => [
          field.name,
          field.kind === 'text' || field.kind === 'combobox' ? field.value : null,
        ]),
    );
  return {
    kernel,
    doc,
    form,
    annotation,
    interaction,
    history,
    undo: () => step('undo'),
    redo: () => step('redo'),
    page,
    sent,
    widgetOf,
    place,
    boxOf,
    truth,
    destroy: () => kernel.destroy(),
  };
}

/**
 * A form with one text field per entry, each at its own height on the first page; an entry's
 * `value` is filled in after the field is made.
 */
async function formWith(
  fields: readonly Record<string, unknown>[],
  base: Uint8Array = CHANGE_FIXTURE_PDF.slice(),
): Promise<Uint8Array> {
  const doc = await engine.open(
    { kind: 'bytes', id: `author-${Math.random()}`, bytes: base },
    { scope: ['*'] },
  );
  const page = (await doc.pages.list()).pages[0]!.ref;
  let y = 40;
  for (const { value, ...field } of fields) {
    await doc.forms.create({
      kind: 'text',
      widgets: [{ page, rect: { x: 40, y, width: 160, height: 24 } }],
      ...field,
    } as never);
    if (typeof value === 'string') {
      await doc.forms.setValue({ kind: 'fqn', name: String(field.name) }, { value });
    }
    y += 40;
  }
  const bytes = await doc.download();
  await doc.close();
  return bytes;
}

describe('what a field is for, on a real engine', () => {
  it('a field placed with the Name tool keeps its purpose through a save, and prefill() fills it in', async () => {
    const sender = await boot(CHANGE_FIXTURE_PDF.slice());
    let saved: Uint8Array;
    try {
      const placed = await sender.place('signer-name', { x: 120, y: 300 });
      expect(placed).toMatchObject({ kind: 'text', purpose: 'name', readOnly: false });
      // The text field form-text places, with the purpose: the same name family and size.
      expect(placed.name).toBe('text_1');
      const row = sender.form.getWidget(sender.widgetOf(placed))!;
      expect([row.rect.width, row.rect.height]).toEqual([160, 24]);
      saved = await sender.doc.download();
    } finally {
      sender.destroy();
    }

    const signer = await boot(saved, { identity: DANA });
    try {
      const { form } = signer;
      const field = form.get(ref('text_1'))!;
      expect(field.purpose).toBe('name');
      // Empty, it says what it is for; the words are the layer's, never the field's value.
      // A field of typed text puts it where its text goes: as the field aligns it, left here.
      expect(signer.boxOf('text_1')).toMatchObject({
        purpose: 'name',
        format: null,
        empty: true,
        placeholder: 'Name',
        placeholderAlign: 'left',
      });

      const result = await form.prefill();
      expect(result).toEqual({ applied: [field.ref], skipped: [], failed: [] });
      expect(await signer.truth()).toEqual({ text_1: 'Dana Smith' });
      expect(signer.boxOf('text_1')).toMatchObject({ empty: false, placeholder: null });

      // A second call writes nothing: the field has a value.
      const again = await form.prefill();
      expect(again).toEqual({
        applied: [],
        skipped: [{ ref: field.ref, reason: 'filled' }],
        failed: [],
      });
    } finally {
      signer.destroy();
    }
  });

  it('prefill() is one change and one step to undo, for the fields the identity has a value for', async () => {
    const bytes = await formWith([
      { name: 'who', purpose: 'name' },
      { name: 'mail', purpose: 'email' },
      { name: 'firm', purpose: 'organization' },
      { name: 'job', purpose: 'organization-title' },
      { name: 'day', purpose: 'date-signed', format: { kind: 'date', pattern: 'yyyy-mm-dd' } },
      { name: 'ticket', purpose: 'ticket-number' },
      { name: 'plain' },
      { name: 'taken', purpose: 'name', value: 'Somebody Else' },
    ]);
    const signer = await boot(bytes, { identity: { ...DANA, title: undefined } as never });
    try {
      const { form, history, sent } = signer;
      // A word of the app's own came back from the saved file as it was written.
      expect(form.get(ref('ticket'))!.purpose).toBe('ticket-number');
      const before = sent.length;
      const result = await form.prefill();
      expect(result.applied).toEqual([
        form.get(ref('who'))!.ref,
        form.get(ref('mail'))!.ref,
        form.get(ref('firm'))!.ref,
        form.get(ref('day'))!.ref,
      ]);
      // No title in the identity; a field that has a value is left alone.
      expect(result.skipped).toEqual([
        { ref: form.get(ref('job'))!.ref, reason: 'no-value' },
        { ref: form.get(ref('taken'))!.ref, reason: 'filled' },
      ]);
      expect(result.failed).toEqual([]);
      expect(await signer.truth()).toEqual({
        who: 'Dana Smith',
        mail: 'dana@fernquill.example',
        firm: 'Fernquill Ltd',
        job: '',
        // The day of signing is today, on the host's calendar, in the field's own pattern.
        day: '2026-11-26',
        // A word of the app's own has no value here, and a field without a purpose is no one's.
        ticket: '',
        plain: '',
        taken: 'Somebody Else',
      });
      // One change went to the engine, with the four values.
      expect(sent.length - before).toBe(1);
      expect(sent.at(-1)!.filter((op) => op.type === 'forms.setValue')).toHaveLength(4);

      expect(history.getUndoLabel()).toEqual({ key: 'form.fill', count: 4 });
      await signer.undo();
      expect(await signer.truth()).toMatchObject({ who: '', mail: '', firm: '', day: '' });
      expect(history.canUndo()).toBe(false);
      await signer.redo();
      expect(await signer.truth()).toMatchObject({
        who: 'Dana Smith',
        mail: 'dana@fernquill.example',
        firm: 'Fernquill Ltd',
      });
    } finally {
      signer.destroy();
    }
  });

  it('prefill() writes a read-only field, and only the fields the session may fill in', async () => {
    const bytes = await formWith([
      { name: 'mine', purpose: 'name', groupId: 'buyer' },
      { name: 'locked', purpose: 'email', groupId: 'buyer', readOnly: true },
      { name: 'theirs', purpose: 'name', groupId: 'seller' },
      { name: 'nobody', purpose: 'name' },
    ]);
    const buyer = await boot(bytes, {
      scope: ['doc.open', 'doc.render', 'doc.forms.read', 'fields:fill:group=buyer'],
      identity: { ...DANA, groupId: 'buyer' },
    });
    try {
      const { form } = buyer;
      // A read-only field takes no typing, and it is still the session's to fill in from code.
      expect(buyer.boxOf('locked')).toMatchObject({ disabled: true, canFill: true });
      const result = await form.prefill();
      expect(result).toEqual({
        applied: [form.get(ref('mine'))!.ref, form.get(ref('locked'))!.ref],
        skipped: [],
        failed: [],
      });
      expect(await buyer.truth()).toEqual({
        mine: 'Dana Smith',
        locked: 'dana@fernquill.example',
        theirs: '',
        nobody: '',
      });
    } finally {
      buyer.destroy();
    }
  });

  it('a field’s purpose and format are settings: read, written, undone, and kept by a copy', async () => {
    const designer = await boot(
      await formWith([{ name: 'when' }, { name: 'box', kind: 'checkbox' }]),
    );
    try {
      const { form } = designer;
      expect(form.listPurposes().map((purpose) => purpose.id)).toEqual([
        'name',
        'email',
        'organization',
        'organization-title',
        'date-signed',
        'signature',
        'initials',
      ]);

      const settings = form.getFieldSettings(ref('when'))!;
      expect(settings.properties.find((each) => each.key === 'purpose')).toMatchObject({
        control: 'choice',
        free: false,
        options: form.listPurposes().map((purpose) => purpose.id),
      });
      const format = settings.properties.find((each) => each.key === 'format')!;
      expect(format).toMatchObject({ control: 'format', kinds: ['date', 'time'] });
      expect(format.control === 'format' && format.patterns.date).toContain('m/d/yy');
      expect(settings.values).toMatchObject({ purpose: null, format: null });
      // A checkbox has a purpose and no format.
      const keys = form.getFieldSettings(ref('box'))!.properties.map((each) => each.key);
      expect(keys).toContain('purpose');
      expect(keys).not.toContain('format');

      await form.update(ref('when'), {
        purpose: 'delivery-day',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
      });
      expect(form.get(ref('when'))).toMatchObject({
        purpose: 'delivery-day',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
      });
      const after = form.getFieldSettings(ref('when'))!;
      // A word of the app's own is offered beside the ones the plugin knows.
      expect(after.properties.find((each) => each.key === 'purpose')).toMatchObject({
        options: [...form.listPurposes().map((purpose) => purpose.id), 'delivery-day'],
      });
      expect(after.values).toMatchObject({
        purpose: 'delivery-day',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
      });
      // No label for that word, so nothing to show in the empty field.
      expect(designer.boxOf('when')).toMatchObject({
        purpose: 'delivery-day',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
        placeholder: null,
      });

      // A pattern the engine doesn't take is refused before anything shows or is sent.
      const sentBefore = designer.sent.length;
      await expect(
        form.update(ref('when'), { format: { kind: 'date', pattern: 'yyyymmdd' } }),
      ).rejects.toMatchObject({ code: 'invalid-input' });
      await expect(
        form.update(ref('when'), { format: { kind: 'time', pattern: 'dd/mm/yyyy' } }),
      ).rejects.toMatchObject({ code: 'invalid-input' });
      await expect(
        form.update(ref('box'), { format: { kind: 'date', pattern: 'dd/mm/yyyy' } } as never),
      ).rejects.toMatchObject({ code: 'invalid-input' });
      await expect(form.update(ref('when'), { purpose: ' padded ' })).rejects.toMatchObject({
        code: 'invalid-input',
      });
      expect(designer.sent.length).toBe(sentBefore);
      expect(form.get(ref('when'))).toMatchObject({ format: { pattern: 'dd/mm/yyyy' } });

      // A copy keeps both.
      const { fields } = await form.duplicate([form.get(ref('when'))!.ref]);
      expect(fields[0]).toMatchObject({
        purpose: 'delivery-day',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
      });

      // Undo takes the copy away, then the purpose and the format; redo brings them back.
      await designer.undo();
      await designer.undo();
      expect(form.get(ref('when'))).toMatchObject({ purpose: null, format: null });
      await designer.redo();
      expect(form.get(ref('when'))).toMatchObject({
        purpose: 'delivery-day',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
      });
      await form.update(ref('when'), { purpose: null, format: null });
      expect(form.get(ref('when'))).toMatchObject({ purpose: null, format: null });
    } finally {
      designer.destroy();
    }
  });

  it('a date field made with the Date signed tool reads as a date field after a save', async () => {
    const sender = await boot(CHANGE_FIXTURE_PDF.slice());
    let saved: Uint8Array;
    try {
      const placed = await sender.place('signer-date-signed', { x: 120, y: 300 });
      expect(placed).toMatchObject({
        kind: 'text',
        purpose: 'date-signed',
        format: { kind: 'date', pattern: 'yyyy-mm-dd' },
        readOnly: true,
      });
      const row = sender.form.getWidget(sender.widgetOf(placed))!;
      expect([row.rect.width, row.rect.height]).toEqual([100, 24]);
      saved = await sender.doc.download();
    } finally {
      sender.destroy();
    }
    const reader = await boot(saved);
    try {
      const field = reader.form.get(ref('text_1'))!;
      expect(field).toMatchObject({
        purpose: 'date-signed',
        format: { kind: 'date', pattern: 'yyyy-mm-dd' },
        readOnly: true,
      });
      // In the file a date format is Acrobat's two scripts, which is what makes it a date there.
      expect(field.actions).toMatchObject({
        format: { root: { script: 'AFDate_FormatEx("yyyy-mm-dd");' } },
        keystroke: { root: { script: 'AFDate_KeystrokeEx("yyyy-mm-dd");' } },
      });
      // Read-only, so not the reader's to fill in: no tint, no placeholder, and a hint.
      expect(reader.boxOf('text_1')).toMatchObject({
        format: { kind: 'date', pattern: 'yyyy-mm-dd' },
        yours: false,
        accent: null,
        placeholder: null,
        hint: 'Filled in when you sign',
      });
    } finally {
      reader.destroy();
    }
  });

  it('every other tool places what it placed: no purpose, no format, no placeholder', async () => {
    const sender = await boot(CHANGE_FIXTURE_PDF.slice());
    try {
      const text = await sender.place('form-text', { x: 120, y: 200 });
      const signature = await sender.place('form-signature', { x: 120, y: 300 });
      const dropdown = await sender.place('form-combobox', { x: 120, y: 400 });
      expect(text).toMatchObject({ purpose: null, format: null, required: false, readOnly: false });
      expect(dropdown).toMatchObject({ purpose: null, format: null });
      // The signature tool's field says what it's for, and an empty one says so.
      expect(signature).toMatchObject({ kind: 'signature', purpose: 'signature', required: false });
      // A form tool's field has a box of its own, as the engine reads it back.
      for (const placed of [text, signature, dropdown]) {
        expect(sender.form.getWidget(sender.widgetOf(placed))).toMatchObject({
          color: '#6b7280',
          interiorColor: '#ffffff',
          strokeWidth: 1,
        });
      }
      sender.interaction.activateTool('pointer');
      for (const item of sender.form.listWidgets(sender.page)) {
        if (sender.form.get(item.fieldRef)?.name === signature.name) {
          expect(item).toMatchObject({ purpose: 'signature', placeholder: 'Signature' });
        } else {
          expect(item).toMatchObject({ purpose: null, format: null, placeholder: null });
        }
      }
    } finally {
      sender.destroy();
    }
  });

  it('a signing tool places a field with no border and no background, required but for the day of signing', async () => {
    const TOOLS = [
      ['signer-signature', 'signature', 'signature'],
      ['signer-initials', 'pushbutton', 'initials'],
      ['signer-date-signed', 'text', 'date-signed'],
      ['signer-name', 'text', 'name'],
      ['signer-email', 'text', 'email'],
      ['signer-organization', 'text', 'organization'],
      ['signer-organization-title', 'text', 'organization-title'],
    ] as const;
    /** A field's facts the signing family decides, as the form has them. */
    const factsOf = (session: Awaited<ReturnType<typeof boot>>, name: string) => {
      const field = session.form.get(ref(name))!;
      const row = session.form.getWidget(session.widgetOf(field))!;
      return {
        kind: field.kind,
        purpose: field.purpose,
        required: field.required,
        color: row.color,
        interiorColor: row.interiorColor,
      };
    };
    const names: string[] = [];
    const sender = await boot(CHANGE_FIXTURE_PDF.slice());
    let saved: Uint8Array;
    try {
      for (const [at, [tool, kind, purpose]] of TOOLS.entries()) {
        const placed = await sender.place(tool, { x: 300, y: 100 + at * 70 });
        names.push(placed.name);
        expect({ tool, ...factsOf(sender, placed.name) }).toEqual({
          tool,
          kind,
          purpose,
          required: tool !== 'signer-date-signed',
          color: null,
          interiorColor: null,
        });
      }
      // The check asks for each of them, top to bottom, but the day of signing: nobody types it.
      const placed = new Set(names);
      expect(
        sender.form
          .validate()
          .missing.filter((field) => placed.has(field.name))
          .map((field) => field.purpose),
      ).toEqual(['signature', 'initials', 'name', 'email', 'organization', 'organization-title']);
      saved = await sender.doc.download();
    } finally {
      sender.destroy();
    }

    // The file says the same: no border, no background, and required.
    const reader = await boot(saved);
    try {
      for (const [at, [tool, kind, purpose]] of TOOLS.entries()) {
        expect({ tool, ...factsOf(reader, names[at]!) }).toEqual({
          tool,
          kind,
          purpose,
          required: tool !== 'signer-date-signed',
          color: null,
          interiorColor: null,
        });
      }
    } finally {
      reader.destroy();
    }
  });

  it('an app makes its own field tool from an existing one, and changes a built-in one', async () => {
    const sender = await boot(CHANGE_FIXTURE_PDF.slice(), {
      config: {
        tools: [
          {
            id: 'form-company-number',
            extends: 'form-text',
            field: { purpose: 'company-number', required: true },
          },
          {
            id: 'form-date',
            extends: 'form-text',
            field: { format: { kind: 'date', pattern: 'dd/mm/yyyy' } },
            clickCreate: { width: 100, height: 24 },
          },
          { id: 'signer-date-signed', field: { format: { kind: 'date', pattern: 'dd/mm/yyyy' } } },
        ],
      },
    });
    try {
      const number = await sender.place('form-company-number', { x: 120, y: 200 });
      expect(number).toMatchObject({ kind: 'text', purpose: 'company-number', required: true });
      const date = await sender.place('form-date', { x: 120, y: 300 });
      expect(date).toMatchObject({
        purpose: null,
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
      });
      expect(sender.form.getWidget(sender.widgetOf(date))!.rect.width).toBe(100);
      // The built-in tool keeps what the entry doesn't name: its purpose and its read-only flag.
      const signed = await sender.place('signer-date-signed', { x: 120, y: 400 });
      expect(signed).toMatchObject({
        purpose: 'date-signed',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
        readOnly: true,
      });
      // The tools are the annotation plugin's too: a palette lists them.
      const ids = sender.annotation.tools.list().map((tool) => tool.id);
      expect(ids).toEqual(
        expect.arrayContaining(['signer-name', 'form-company-number', 'form-date']),
      );
    } finally {
      sender.destroy();
    }
  });

  it('an empty field says what it is for in the viewer’s language', async () => {
    const session = await boot(await formWith([{ name: 'who', purpose: 'name' }]), {
      locale: 'nl',
    });
    try {
      const { form } = session;
      const i18n = session.kernel.capability(I18nToken);
      await vi.waitFor(() => expect(i18n.getLocale()).toBe('nl'));
      expect(form.listPurposes().slice(0, 2)).toEqual([
        { id: 'name', label: 'Naam' },
        { id: 'email', label: 'E-mail' },
      ]);
      expect(session.boxOf('who')).toMatchObject({ placeholder: 'Naam' });
      // The same array while nothing changes, and a new one with the language.
      const dutch = form.listPurposes();
      expect(form.listPurposes()).toBe(dutch);
      await i18n.setLocale('en');
      expect(form.listPurposes()).not.toBe(dutch);
      expect(session.boxOf('who')).toMatchObject({ placeholder: 'Name' });
      // The app's own words for a purpose win over the plugin's.
      i18n.addTranslations('en', { form: { purposes: { name: 'Full name' } } });
      expect(session.boxOf('who')).toMatchObject({ placeholder: 'Full name' });
    } finally {
      session.destroy();
    }
  });

  it('a lent field shows what it is for while it is empty, in the placeholder color', async () => {
    const designer = await boot(
      await formWith([
        { name: 'who', purpose: 'name' },
        { name: 'known', purpose: 'email', value: 'dana@fernquill.example' },
        { name: 'plain' },
      ]),
      { config: { fields: { placeholder: '#64748b' } } },
    );
    try {
      const { form, annotation, interaction, page } = designer;
      interaction.activateTool('form-edit');
      const placeholderOf = (name: string) =>
        annotation
          .listPageItems(page)
          .find((item) => item.id === annotationKey(designer.widgetOf(form.get(ref(name))!)))
          ?.placeholder ?? null;
      await vi.waitFor(() =>
        expect(placeholderOf('who')).toEqual({ text: 'Name', color: '#64748b' }),
      );
      expect(placeholderOf('known')).toBeNull();
      expect(placeholderOf('plain')).toBeNull();
      // The color is a setting: a change reaches the lent fields.
      form.updateSettings({ fields: { placeholder: 'tomato' } });
      await vi.waitFor(() =>
        expect(placeholderOf('who')).toEqual({ text: 'Name', color: 'tomato' }),
      );
    } finally {
      designer.destroy();
    }
  });

  it('a lent field stays the record it was when only another field’s paint changes, and draws its own new value', async () => {
    // A field on each of two pages: a page's items are made again only when one of its records is.
    const author = await engine.open(
      { kind: 'bytes', id: `author-${Math.random()}`, bytes: CHANGE_FIXTURE_PDF.slice() },
      { scope: ['*'] },
    );
    const [first, second] = (await author.pages.list()).pages.map((page) => page.ref);
    expect(second).toBeDefined();
    const rect = { x: 40, y: 40, width: 160, height: 24 };
    await author.forms.create({
      kind: 'text',
      name: 'who',
      purpose: 'name',
      widgets: [{ page: first!, rect }],
    });
    await author.forms.create({ kind: 'text', name: 'plain', widgets: [{ page: second!, rect }] });
    const bytes = await author.download();
    await author.close();

    const designer = await boot(bytes, { config: { fields: { placeholder: '#64748b' } } });
    try {
      const { form, annotation, interaction, page } = designer;
      const other = designer.widgetOf(form.get(ref('plain'))!).page;
      await form.ensureLoaded(other);
      interaction.activateTool('form-edit');
      const itemOf = (name: string, on: PageRef) =>
        annotation
          .listPageItems(on)
          .find((item) => item.id === annotationKey(designer.widgetOf(form.get(ref(name))!)));
      const drawnText = () => JSON.stringify(itemOf('plain', other)?.lentScene?.() ?? null);
      await vi.waitFor(() => expect(itemOf('plain', other)?.lentScene).toBeDefined());
      await vi.waitFor(() => expect(itemOf('who', page)?.placeholder?.color).toBe('#64748b'));
      const before = itemOf('plain', other);
      // The placeholders' color changes: the lender lists its fields again, the same rows. The
      // field with a placeholder is painted anew; the one without is the record it was.
      form.updateSettings({ fields: { placeholder: 'tomato' } });
      await vi.waitFor(() => expect(itemOf('who', page)?.placeholder?.color).toBe('tomato'));
      expect(itemOf('plain', other)).toBe(before);
      // Its own field changes: what the lender draws live is the field as it is now.
      expect(drawnText()).not.toContain('Dana');
      await form.setValue(ref('plain'), { value: 'Dana' });
      await vi.waitFor(() => expect(drawnText()).toContain('Dana'));
    } finally {
      designer.destroy();
    }
  });

  it('a signature box with a mark drawn in it shows no placeholder, while filling and in design mode', async () => {
    const signer = await boot(
      await formWith([{ kind: 'signature', name: 'sign', purpose: 'signature', required: true }]),
    );
    try {
      const { doc, form, annotation, interaction, page } = signer;
      const sign = ref('sign');
      /** The mark as the signature plugin draws one: into the box, without signing. */
      const draw = () => doc.forms.setSignatureAppearance!(sign, BANDS_PNG.slice());
      const takeOut = () => doc.forms.setSignatureAppearance!(sign, null);
      const shown = () => signer.boxOf('sign')!.placeholder;
      const missing = () => form.validate().missing.map((field) => field.name);

      // Empty: the box says what it is for, in the middle, where the mark goes.
      expect(signer.boxOf('sign')).toMatchObject({
        empty: true,
        placeholder: 'Signature',
        placeholderAlign: 'center',
      });
      expect(missing()).toEqual(['sign']);

      // With a mark in it, the box holds something to look at, and the word goes.
      await draw();
      await vi.waitFor(() => expect(shown()).toBeNull());
      // The field is filled in with the mark, before it is signed: the form asks no more of it.
      expect(signer.boxOf('sign')).toMatchObject({ empty: false, signed: false, yours: true });
      expect(missing()).toEqual([]);
      expect(form.validate().required.map((field) => field.name)).toEqual(['sign']);

      // Taken out again, the word is back, and the field is empty again.
      const cleared = await takeOut();
      await vi.waitFor(() => expect(shown()).toBe('Signature'));
      expect(signer.boxOf('sign')).toMatchObject({ empty: true });
      expect(missing()).toEqual(['sign']);
      // Undo of that brings the mark back, and redo takes it out again.
      const undone = await doc.apply({ undoOf: cleared.meta.opId });
      await vi.waitFor(() => expect(shown()).toBeNull());
      await doc.apply({ undoOf: undone.meta.opId });
      await vi.waitFor(() => expect(shown()).toBe('Signature'));

      // Design mode: the lent box follows the same rule, from the same widget.
      interaction.activateTool('form-edit');
      const lent = () =>
        annotation
          .listPageItems(page)
          .find((item) => item.id === annotationKey(signer.widgetOf(form.get(sign)!)))
          ?.placeholder ?? null;
      // Centred there too, as the form layer puts it.
      const word = { text: 'Signature', color: FORM_DEFAULTS.fields.placeholder, align: 'center' };
      await vi.waitFor(() => expect(lent()).toEqual(word));
      const drawn = await draw();
      await vi.waitFor(() => expect(lent()).toBeNull());
      const back = await doc.apply({ undoOf: drawn.meta.opId });
      await vi.waitFor(() => expect(lent()).toEqual(word));
      await doc.apply({ undoOf: back.meta.opId });
      await vi.waitFor(() => expect(lent()).toBeNull());
      // The mark stays through a change of mode, and so does the rule.
      interaction.activateTool('pointer');
      await vi.waitFor(() => expect(signer.boxOf('sign')).toBeDefined());
      expect(shown()).toBeNull();
      await takeOut();
      await vi.waitFor(() => expect(shown()).toBe('Signature'));
    } finally {
      signer.destroy();
    }
  });
});

describe('a field’s own placeholder, on a real engine', () => {
  const HEBREW = '\u05e9\u05dd \u05de\u05dc\u05d0';
  const IBAN = 'NL12 ABCD 0123 4567 89';

  it('an empty field shows its own placeholder, else its purpose’s label, else nothing', async () => {
    const session = await boot(
      await formWith([
        { name: 'own', placeholder: IBAN },
        { name: 'both', purpose: 'name', placeholder: 'Your full name' },
        { name: 'labelled', purpose: 'email' },
        { name: 'neither' },
        { name: 'filled', placeholder: 'Your city', value: 'Utrecht' },
        // The engine keeps one with every kind; a checkbox has no room to show it.
        { name: 'box', kind: 'checkbox', placeholder: 'Tick to agree' },
      ]),
    );
    try {
      const { form } = session;
      const shown = () =>
        Object.fromEntries(
          ['own', 'both', 'labelled', 'neither', 'filled', 'box'].map((name) => [
            name,
            session.boxOf(name)!.placeholder,
          ]),
        );
      expect(shown()).toEqual({
        own: IBAN,
        both: 'Your full name',
        labelled: 'Email',
        neither: null,
        filled: null,
        box: null,
      });
      // The words are what the box shows, never the field's value.
      expect(form.get(ref('own'))).toMatchObject({ placeholder: IBAN, value: '' });
      expect(form.get(ref('box'))).toMatchObject({ placeholder: 'Tick to agree', checked: false });

      // Taken away, the purpose's label shows; given one, a field with a label shows its own.
      await form.update(ref('both'), { placeholder: null });
      await form.update(ref('labelled'), { placeholder: 'name@example.com' });
      await form.update(ref('neither'), { placeholder: 'Anything' });
      expect(shown()).toMatchObject({
        both: 'Name',
        labelled: 'name@example.com',
        neither: 'Anything',
      });

      // It hides while the field holds a value, and shows when the field is empty again.
      await form.setValue(ref('own'), { value: 'NL91 ABNA 0417 1643 00' });
      expect(session.boxOf('own')).toMatchObject({ empty: false, placeholder: null });
      await form.setValue(ref('own'), { value: '' });
      expect(session.boxOf('own')).toMatchObject({ empty: true, placeholder: IBAN });
      await form.setValue(ref('filled'), { value: '' });
      expect(session.boxOf('filled')).toMatchObject({ placeholder: 'Your city' });
      // A fill never writes it.
      expect(form.get(ref('own'))!.placeholder).toBe(IBAN);
    } finally {
      session.destroy();
    }
  });

  it('it is its author’s text: shown as written in any language, where a label is translated', async () => {
    const session = await boot(
      await formWith([
        { name: 'who', purpose: 'name', placeholder: HEBREW },
        { name: 'mail', purpose: 'email' },
      ]),
      { locale: 'nl' },
    );
    try {
      const i18n = session.kernel.capability(I18nToken);
      await vi.waitFor(() => expect(i18n.getLocale()).toBe('nl'));
      expect(session.boxOf('who')).toMatchObject({ placeholder: HEBREW });
      expect(session.boxOf('mail')).toMatchObject({ placeholder: 'E-mail' });
      await i18n.setLocale('en');
      expect(session.boxOf('who')).toMatchObject({ placeholder: HEBREW });
      expect(session.boxOf('mail')).toMatchObject({ placeholder: 'Email' });
      // The app's own words for a purpose change the label, and never a field's own text.
      i18n.addTranslations('en', { form: { purposes: { name: 'Full name', email: 'Mail' } } });
      expect(session.boxOf('who')).toMatchObject({ placeholder: HEBREW });
      expect(session.boxOf('mail')).toMatchObject({ placeholder: 'Mail' });
    } finally {
      session.destroy();
    }
  });

  it('while filling, only a field that is yours shows it', async () => {
    const buyer = await boot(
      await formWith([
        { name: 'mine', placeholder: IBAN, groupId: 'buyer' },
        { name: 'theirs', placeholder: IBAN, groupId: 'seller' },
        { name: 'nobody', placeholder: IBAN },
        { name: 'locked', placeholder: IBAN, groupId: 'buyer', readOnly: true },
      ]),
      {
        scope: ['doc.open', 'doc.render', 'doc.forms.read', 'fields:fill:group=buyer'],
        identity: { ...DANA, groupId: 'buyer' },
      },
    );
    try {
      expect(buyer.boxOf('mine')).toMatchObject({ yours: true, placeholder: IBAN });
      for (const name of ['theirs', 'nobody', 'locked']) {
        expect(buyer.boxOf(name)).toMatchObject({ yours: false, placeholder: null });
      }
      // The field still holds it: what a box shows is one thing, what the field has another.
      expect(buyer.form.get(ref('theirs'))!.placeholder).toBe(IBAN);
    } finally {
      buyer.destroy();
    }
  });

  it('a signature field, a dropdown and an image field show their own, where each puts it', async () => {
    const sender = await boot(CHANGE_FIXTURE_PDF.slice());
    try {
      const { form } = sender;
      const signature = await sender.place('form-signature', { x: 120, y: 200 });
      const dropdown = await sender.place('form-combobox', { x: 120, y: 300 });
      const initials = await sender.place('signer-initials', { x: 120, y: 400 });
      const button = await sender.place('form-button', { x: 120, y: 500 });
      await form.update(signature.ref, { placeholder: 'Sign here' });
      await form.update(dropdown.ref, { placeholder: 'Pick a day' });
      await form.update(initials.ref, { placeholder: 'Your initials' });
      // A push button that is no image field keeps one and shows none.
      await form.update(button.ref, { placeholder: 'Press' });
      expect(form.get(button.ref)!.placeholder).toBe('Press');

      sender.interaction.activateTool('pointer');
      await vi.waitFor(() => expect(sender.boxOf(initials.name)?.control).toBe('image'));
      // Each over its purpose's label ("Signature", "Initials"), centred where a mark or a
      // picture goes, and where the text goes in a dropdown.
      expect(sender.boxOf(signature.name)).toMatchObject({
        purpose: 'signature',
        placeholder: 'Sign here',
        placeholderAlign: 'center',
      });
      expect(sender.boxOf(dropdown.name)).toMatchObject({
        placeholder: 'Pick a day',
        placeholderAlign: 'left',
      });
      expect(sender.boxOf(initials.name)).toMatchObject({
        purpose: 'initials',
        placeholder: 'Your initials',
        placeholderAlign: 'center',
      });
      expect(sender.boxOf(button.name)).toMatchObject({ control: 'button', placeholder: null });
    } finally {
      sender.destroy();
    }
  });

  it('a box an armed stamp’s preview sits in shows none, its own or its purpose’s, until the preview leaves', async () => {
    const sender = await boot(CHANGE_FIXTURE_PDF.slice());
    try {
      const { form, annotation, interaction, page } = sender;
      const signature = await sender.place('form-signature', { x: 120, y: 200 });
      const initials = await sender.place('signer-initials', { x: 120, y: 400 });
      await form.update(initials.ref, { placeholder: 'Your initials' });
      interaction.activateTool('pointer');
      await vi.waitFor(() => expect(sender.boxOf(initials.name)?.control).toBe('image'));
      const shown = () => [
        sender.boxOf(signature.name)!.placeholder,
        sender.boxOf(initials.name)!.placeholder,
      ];
      expect(shown()).toEqual(['Signature', 'Your initials']);

      // The stamp is armed and follows the pointer: every box says what it is for.
      await annotation.stamps.arm({ source: BANDS_PNG.slice() });
      expect(shown()).toEqual(['Signature', 'Your initials']);

      // A sibling shows the preview in the signature box: its label goes, the other box's stays.
      const box = sender.boxOf(signature.name)!;
      const other = sender.boxOf(initials.name)!;
      annotation.hoverGhostIn({ page, box: box.box, rot: box.rotation, into: box.ref });
      expect(shown()).toEqual([null, 'Your initials']);
      // It stays the user's, empty, and tinted as it was: only the words stand down.
      expect(sender.boxOf(signature.name)).toMatchObject({ yours: true, empty: true });
      expect(sender.boxOf(signature.name)!.accent).toEqual(box.accent);
      // The same list while the preview stays where it is.
      expect(form.listWidgets(page)).toBe(form.listWidgets(page));

      // In the image field's box: its own placeholder goes the same way, and the first is back.
      annotation.hoverGhostIn({ page, box: other.box, rot: other.rotation, into: other.ref });
      expect(shown()).toEqual(['Signature', null]);

      // A preview in a box that names nothing, and one back at the pointer, hide nothing.
      annotation.hoverGhostIn({ page, box: other.box, rot: other.rotation });
      expect(shown()).toEqual(['Signature', 'Your initials']);
      annotation.hoverGhostIn({ page, box: box.box, rot: box.rotation, into: box.ref });
      expect(shown()).toEqual([null, 'Your initials']);
      annotation.hoverGhostIn(null);
      expect(shown()).toEqual(['Signature', 'Your initials']);

      // A disarm takes the preview with it.
      annotation.hoverGhostIn({ page, box: box.box, rot: box.rotation, into: box.ref });
      expect(shown()).toEqual([null, 'Your initials']);
      annotation.stamps.disarm();
      expect(shown()).toEqual(['Signature', 'Your initials']);
    } finally {
      await sender.destroy();
    }
  });

  it('a tool gives its fields one: the ghost, design mode and filling show the same text', async () => {
    const designer = await boot(CHANGE_FIXTURE_PDF.slice(), {
      config: {
        fields: { placeholder: '#64748b' },
        tools: [
          { id: 'form-iban', extends: 'form-text', field: { placeholder: IBAN } },
          // Over a built-in tool's purpose: the field keeps the purpose and shows its own text.
          { id: 'signer-email', field: { placeholder: HEBREW } },
        ],
      },
    });
    try {
      const { form, annotation, interaction, page } = designer;
      const hover = (tool: string, at: { x: number; y: number }) => {
        interaction.activateTool(tool);
        interaction.dispatchPointer({
          phase: 'move',
          viewport: { x: 0, y: 0 },
          page: { ref: page, point: at },
          modifiers: { shift: false, alt: false, ctrl: false, meta: false },
        });
        return annotation.listPageItems(page).find((item) => item.source === 'ghost');
      };
      const lentOf = (field: FormField) =>
        annotation
          .listPageItems(page)
          .find((item) => item.id === annotationKey(designer.widgetOf(field)));

      const ghost = hover('form-iban', { x: 120, y: 200 })!;
      expect(ghost.placeholder).toEqual({ text: IBAN, color: '#64748b' });
      const placed = await designer.place('form-iban', { x: 120, y: 200 });
      expect(placed).toMatchObject({ kind: 'text', purpose: null, placeholder: IBAN, value: '' });
      // Placed where the ghost was, the lent field paints the same placeholder.
      await vi.waitFor(() => expect(lentOf(placed)?.placeholder).toEqual(ghost.placeholder));

      const mailGhost = hover('signer-email', { x: 120, y: 300 })!;
      expect(mailGhost.placeholder).toEqual({ text: HEBREW, color: '#64748b' });
      const mail = await designer.place('signer-email', { x: 120, y: 300 });
      expect(mail).toMatchObject({ purpose: 'email', placeholder: HEBREW });
      await vi.waitFor(() => expect(lentOf(mail)?.placeholder?.text).toBe(HEBREW));

      // Filling shows what design mode showed.
      interaction.activateTool('pointer');
      expect(designer.boxOf(placed.name)).toMatchObject({ placeholder: IBAN });
      expect(designer.boxOf(mail.name)).toMatchObject({ purpose: 'email', placeholder: HEBREW });

      // It is in the file: another session reads it, and shows it.
      const reader = await boot(await designer.doc.download());
      try {
        expect(reader.form.get(ref(placed.name))!.placeholder).toBe(IBAN);
        expect(reader.boxOf(mail.name)).toMatchObject({ placeholder: HEBREW });
      } finally {
        reader.destroy();
      }
    } finally {
      designer.destroy();
    }
  });

  it('a lent field follows its own placeholder, and another field stays the record it was', async () => {
    // A field on each of two pages: a page's items are made again only when one of its records is.
    const author = await engine.open(
      { kind: 'bytes', id: `author-${Math.random()}`, bytes: CHANGE_FIXTURE_PDF.slice() },
      { scope: ['*'] },
    );
    const [first, second] = (await author.pages.list()).pages.map((page) => page.ref);
    const rect = { x: 40, y: 40, width: 160, height: 24 };
    await author.forms.create({
      kind: 'text',
      name: 'who',
      purpose: 'name',
      widgets: [{ page: first!, rect }],
    });
    await author.forms.create({ kind: 'text', name: 'plain', widgets: [{ page: second!, rect }] });
    const bytes = await author.download();
    await author.close();

    const designer = await boot(bytes);
    try {
      const { form, annotation, interaction, page } = designer;
      const other = designer.widgetOf(form.get(ref('plain'))!).page;
      await form.ensureLoaded(other);
      interaction.activateTool('form-edit');
      const itemOf = (name: string, on: PageRef) =>
        annotation
          .listPageItems(on)
          .find((item) => item.id === annotationKey(designer.widgetOf(form.get(ref(name))!)));
      await vi.waitFor(() => expect(itemOf('who', page)?.placeholder?.text).toBe('Name'));
      await vi.waitFor(() => expect(itemOf('plain', other)?.lentScene).toBeDefined());
      const before = itemOf('plain', other);

      // Its own text over the label, then another, then none: the label again.
      await form.update(ref('who'), { placeholder: 'Your full name' });
      await vi.waitFor(() => expect(itemOf('who', page)?.placeholder?.text).toBe('Your full name'));
      await form.update(ref('who'), { placeholder: HEBREW });
      await vi.waitFor(() => expect(itemOf('who', page)?.placeholder?.text).toBe(HEBREW));
      await form.update(ref('who'), { placeholder: null });
      await vi.waitFor(() => expect(itemOf('who', page)?.placeholder?.text).toBe('Name'));
      // The field whose paint never changed is the record it was.
      expect(itemOf('plain', other)).toBe(before);

      // A field with no purpose gets one, and loses it.
      await form.update(ref('plain'), { placeholder: 'Anything' });
      await vi.waitFor(() => expect(itemOf('plain', other)?.placeholder?.text).toBe('Anything'));
      await form.update(ref('plain'), { placeholder: null });
      await vi.waitFor(() => expect(itemOf('plain', other)?.placeholder).toBeUndefined());
    } finally {
      designer.destroy();
    }
  });

  it('it is a setting next to the tooltip: read, written, cleared, undone in one step, kept by a copy', async () => {
    const designer = await boot(
      await formWith([
        { name: 'iban' },
        { name: 'box', kind: 'checkbox' },
        { name: 'pick', kind: 'combobox' },
        { name: 'sign', kind: 'signature' },
      ]),
    );
    try {
      const { form } = designer;
      const keysOf = (name: string) =>
        form.getFieldSettings(ref(name))!.properties.map((each) => each.key);
      const settings = form.getFieldSettings(ref('iban'))!;
      expect(keysOf('iban').slice(0, 4)).toEqual([
        'name',
        'alternateName',
        'placeholder',
        'required',
      ]);
      // A line of text a panel writes without the white space at its ends, and as none when
      // empty, in an input that stops at the most characters the engine keeps.
      const limitOf = (name: string) => {
        const setting = form
          .getFieldSettings(ref(name))!
          .properties.find((each) => each.key === 'placeholder');
        return setting && 'maxLength' in setting ? setting.maxLength : undefined;
      };
      expect(settings.properties.find((each) => each.key === 'placeholder')).toEqual({
        key: 'placeholder',
        control: 'text',
        label: 'Placeholder',
        labelKey: 'form.settings.placeholder',
        trimmed: true,
        maxLength: FIELD_PLACEHOLDER_MAX_LENGTH,
      });
      expect(settings.values.placeholder).toBe(null);
      // The kinds whose box shows one have the setting, with the same limit; a checkbox has none.
      expect(['iban', 'pick', 'sign'].map(limitOf)).toEqual([
        FIELD_PLACEHOLDER_MAX_LENGTH,
        FIELD_PLACEHOLDER_MAX_LENGTH,
        FIELD_PLACEHOLDER_MAX_LENGTH,
      ]);
      expect(keysOf('box')).not.toContain('placeholder');
      // The limit is the setting's own: the field's `maxLength` is another setting, of its value.
      expect(keysOf('iban')).toContain('maxLength');
      expect(settings.values.maxLength).toBe(null);

      await form.update(ref('iban'), { placeholder: IBAN });
      expect(form.getFieldSettings(ref('iban'))!.values.placeholder).toBe(IBAN);
      expect(designer.boxOf('iban')).toMatchObject({ placeholder: IBAN });
      expect(designer.sent.at(-1)).toMatchObject([
        { type: 'forms.update', patch: { placeholder: IBAN } },
      ]);

      // Text the engine would refuse is refused before anything shows or is sent: never trimmed.
      const sentBefore = designer.sent.length;
      const tooLong = 'p'.repeat(FIELD_PLACEHOLDER_MAX_LENGTH + 1);
      for (const placeholder of ['', ' padded ', tooLong]) {
        await expect(form.update(ref('iban'), { placeholder })).rejects.toMatchObject({
          code: 'invalid-input',
        });
        await expect(
          form.create({ kind: 'text', name: 'never_made', placeholder }),
        ).rejects.toMatchObject({ code: 'invalid-input' });
      }
      expect(designer.sent.length).toBe(sentBefore);
      expect(form.get(ref('iban'))!.placeholder).toBe(IBAN);
      expect(form.get(ref('never_made'))).toBeNull();

      // A copy keeps it.
      const { fields } = await form.duplicate([form.get(ref('iban'))!.ref]);
      expect(fields[0]).toMatchObject({ placeholder: IBAN });

      // Undo takes the copy away, then the placeholder, in one step each; redo brings it back.
      await designer.undo();
      expect(form.get(ref('iban'))!.placeholder).toBe(IBAN);
      await designer.undo();
      expect(form.get(ref('iban'))!.placeholder).toBe(null);
      expect(designer.boxOf('iban')).toMatchObject({ placeholder: null });
      await designer.redo();
      expect(form.get(ref('iban'))!.placeholder).toBe(IBAN);

      // The longest one the setting names is taken as it is.
      const longest = 'p'.repeat(FIELD_PLACEHOLDER_MAX_LENGTH);
      await form.update(ref('pick'), { placeholder: longest });
      expect(form.get(ref('pick'))!.placeholder).toBe(longest);

      // Cleared with `null`, as a panel writes an emptied input.
      await form.update(ref('iban'), { placeholder: null });
      expect(form.getFieldSettings(ref('iban'))!.values.placeholder).toBe(null);
      expect((await designer.doc.forms.get(ref('iban'))).placeholder).toBe(null);
      // create() takes one too.
      const { field: made } = await form.create({
        kind: 'text',
        name: 'made',
        placeholder: HEBREW,
      });
      expect(made.placeholder).toBe(HEBREW);
      expect((await designer.doc.forms.get(ref('made'))).placeholder).toBe(HEBREW);
    } finally {
      designer.destroy();
    }
  });

  it('an image field has the setting, and a push button that is none does not', async () => {
    const sender = await boot(CHANGE_FIXTURE_PDF.slice());
    try {
      const { form } = sender;
      const image = await sender.place('form-image', { x: 120, y: 200 });
      const button = await sender.place('form-button', { x: 120, y: 400 });
      const keysOf = (field: FormField) =>
        form.getFieldSettings(field.ref)!.properties.map((each) => each.key);
      expect(keysOf(image)).toContain('placeholder');
      expect(keysOf(button)).not.toContain('placeholder');
      expect(
        form.getFieldSettings(image.ref)!.properties.find((each) => each.key === 'placeholder'),
      ).toMatchObject({ trimmed: true, maxLength: FIELD_PLACEHOLDER_MAX_LENGTH });
    } finally {
      sender.destroy();
    }
  });
});

describe('the date of signing', () => {
  const BUYER = {
    scope: ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read', 'fields:fill:group=buyer'],
    identity: { ...DANA, groupId: 'buyer' },
  };
  const signedOn = (name: string, more: Record<string, unknown> = {}) => ({
    name,
    purpose: 'date-signed',
    groupId: 'buyer',
    readOnly: true,
    ...more,
  });

  it('prefill() writes today into it, in its own pattern, and it is never still to fill in', async () => {
    const bytes = await formWith([
      signedOn('dated', { format: { kind: 'date', pattern: 'dd/mm/yyyy' } }),
      signedOn('plain'),
      signedOn('kept', { value: '2026-11-20' }),
      signedOn('theirs', { groupId: 'seller' }),
      { name: 'who', purpose: 'name', groupId: 'buyer', required: true },
    ]);
    const buyer = await boot(bytes, BUYER);
    let saved: Uint8Array;
    try {
      const { form } = buyer;
      const missing = () => form.validate().missing.map((field) => field.name);
      // Before Start: printed text, with a hint for the person whose date it is, and not missing.
      expect(missing()).toEqual(['who']);
      expect(buyer.boxOf('dated')).toMatchObject({
        canFill: true,
        yours: false,
        disabled: true,
        accent: null,
        placeholder: null,
        hint: 'Filled in when you sign',
      });
      expect(buyer.boxOf('theirs')).toMatchObject({ canFill: false, yours: false, hint: null });

      const result = await form.prefill();
      expect(result.applied).toEqual([
        form.get(ref('dated'))!.ref,
        form.get(ref('plain'))!.ref,
        form.get(ref('who'))!.ref,
      ]);
      expect(result.skipped).toEqual([{ ref: form.get(ref('kept'))!.ref, reason: 'filled' }]);
      expect(await buyer.truth()).toEqual({
        // The field's own date pattern, else yyyy-mm-dd; a date already written stays.
        dated: '26/11/2026',
        plain: '2026-11-26',
        kept: '2026-11-20',
        theirs: '',
        who: 'Dana Smith',
      });
      expect(missing()).toEqual([]);
      expect(buyer.boxOf('dated')).toMatchObject({ yours: false, placeholder: null });
      saved = await buyer.doc.download();
    } finally {
      buyer.destroy();
    }

    // The signer comes back the next day: the date written the first time stays.
    const later = await boot(saved, { ...BUYER, today: { year: 2026, month: 11, day: 27 } });
    try {
      const result = await later.form.prefill();
      expect(result.applied).toEqual([]);
      expect(await later.truth()).toMatchObject({ dated: '26/11/2026', plain: '2026-11-26' });
    } finally {
      later.destroy();
    }
  });

  it('setSigningDate() writes today over what the field holds, as one change, and nothing else', async () => {
    const bytes = await formWith([
      signedOn('dated', { format: { kind: 'date', pattern: 'dd/mm/yyyy' } }),
      signedOn('plain', { value: '2026-11-20' }),
      signedOn('theirs', { groupId: 'seller', value: '2026-11-20' }),
      {
        name: 'anyones',
        purpose: 'date-signed',
        readOnly: true,
        assignment: { kind: 'anyone' },
      },
      { name: 'who', purpose: 'name', groupId: 'buyer' },
    ]);
    // The signer started four days ago, and seals today.
    const started = await boot(bytes, { ...BUYER, today: { year: 2026, month: 11, day: 26 } });
    let saved: Uint8Array;
    try {
      await started.form.prefill();
      await started.form.setValue(ref('who'), { value: '' });
      saved = await started.doc.download();
    } finally {
      started.destroy();
    }
    const buyer = await boot(saved, { ...BUYER, today: { year: 2026, month: 11, day: 30 } });
    try {
      const { form } = buyer;
      expect(await buyer.truth()).toMatchObject({ dated: '26/11/2026', plain: '2026-11-20' });
      const sentBefore = buyer.sent.length;

      const result = await form.setSigningDate();
      expect(result.applied).toEqual([form.get(ref('dated'))!.ref, form.get(ref('plain'))!.ref]);
      expect(result.skipped).toEqual([
        { ref: form.get(ref('anyones'))!.ref, reason: 'for-anyone' },
      ]);
      expect(result.failed).toEqual([]);
      // One change holds both writes, each in its field's own pattern.
      expect(buyer.sent.length).toBe(sentBefore + 1);
      expect(await buyer.truth()).toEqual({
        dated: '30/11/2026',
        plain: '2026-11-30',
        // Another signer's date, and one anyone fills in, are not this person's to write.
        theirs: '2026-11-20',
        anyones: '',
        // A field the signer emptied stays empty: only the day of signing is written.
        who: '',
      });

      // Today's date is in them already: nothing is written a second time.
      const again = await form.setSigningDate();
      expect(again.applied).toEqual([]);
      expect(again.skipped).toEqual([
        { ref: form.get(ref('dated'))!.ref, reason: 'filled' },
        { ref: form.get(ref('plain'))!.ref, reason: 'filled' },
        { ref: form.get(ref('anyones'))!.ref, reason: 'for-anyone' },
      ]);
      expect(buyer.sent.length).toBe(sentBefore + 1);

      // One step back puts both dates back as they were.
      await buyer.undo();
      expect(await buyer.truth()).toMatchObject({ dated: '26/11/2026', plain: '2026-11-20' });
    } finally {
      buyer.destroy();
    }
  });

  it('a required day of signing is never still to fill in, whoever it is for', async () => {
    // As another tool or the engine's own API may write them: required, and one for anyone.
    const bytes = await formWith([
      signedOn('mine', { required: true }),
      signedOn('everyones', { required: true, groupId: undefined, assignment: { kind: 'anyone' } }),
      { name: 'who', purpose: 'name', groupId: 'buyer', required: true },
    ]);
    const buyer = await boot(bytes, BUYER);
    try {
      const { form } = buyer;
      const missing = () => form.validate().missing.map((field) => field.name);
      expect(form.get(ref('everyones'))).toMatchObject({
        assignment: { kind: 'anyone' },
        required: true,
        value: '',
      });
      // Nobody types a day of signing, so nobody is asked for one: only the name is missing.
      expect(missing()).toEqual(['who']);
      const result = await form.prefill();
      expect(result.skipped).toEqual([
        { ref: form.get(ref('everyones'))!.ref, reason: 'for-anyone' },
      ]);
      // The one for anyone is still empty, and the signer isn't stuck on it.
      expect(await buyer.truth()).toMatchObject({
        mine: '2026-11-26',
        everyones: '',
        who: 'Dana Smith',
      });
      expect(form.validate()).toMatchObject({ valid: true, missing: [] });
    } finally {
      buyer.destroy();
    }
  });

  it('a form without groups has its day of signing: nobody’s field is the person’s who fills it in', async () => {
    const bytes = await formWith([
      { name: 'dated', purpose: 'date-signed', readOnly: true, required: true },
      { name: 'who', purpose: 'name', required: true },
    ]);
    // No group and no scope by group: the right to fill in the form is for every field.
    const person = await boot(bytes, {
      scope: ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read', 'doc.forms.fill'],
      identity: DANA,
    });
    try {
      const { form } = person;
      expect(form.get(ref('dated'))).toMatchObject({ assignment: { kind: 'unassigned' } });
      expect(person.boxOf('dated')).toMatchObject({
        canFill: true,
        hint: 'Filled in when you sign',
      });
      expect(form.validate().missing.map((field) => field.name)).toEqual(['who']);
      const result = await form.prefill();
      expect(result.applied).toEqual([form.get(ref('dated'))!.ref, form.get(ref('who'))!.ref]);
      expect(await person.truth()).toMatchObject({ dated: '2026-11-26', who: 'Dana Smith' });
      expect(form.validate()).toMatchObject({ valid: true, missing: [] });
    } finally {
      person.destroy();
    }
  });

  it('the hint is in the viewer’s language', async () => {
    const buyer = await boot(await formWith([signedOn('dated')]), { ...BUYER, locale: 'nl' });
    try {
      expect(buyer.boxOf('dated')!.hint).toBe('Ingevuld wanneer u ondertekent');
    } finally {
      buyer.destroy();
    }
  });
});

describe('a field’s look and its tint', () => {
  const fieldsFor = () =>
    formWith([
      { name: 'mine', purpose: 'name', groupId: 'buyer' },
      { name: 'theirs', purpose: 'name', groupId: 'seller' },
      { name: 'nobody', purpose: 'email' },
      { name: 'locked', purpose: 'organization', readOnly: true },
    ]);
  const BUYER = {
    scope: ['doc.open', 'doc.render', 'doc.forms.read', 'fields:fill:group=buyer'],
    identity: { ...DANA, groupId: 'buyer' },
  };

  it('while filling, only the fields you fill in show a tint and a placeholder', async () => {
    const buyer = await boot(await fieldsFor(), BUYER);
    try {
      const { form } = buyer;
      const buyerColor = form.listGroups().find((group) => group.id === 'buyer')!.color;
      expect(buyer.boxOf('mine')).toMatchObject({
        yours: true,
        accent: { color: buyerColor, strength: 0.16 },
        placeholder: 'Name',
      });
      // Someone else's field, a field for nobody the buyer may not fill, a read-only one: as in the PDF.
      for (const name of ['theirs', 'nobody', 'locked']) {
        expect(buyer.boxOf(name)).toMatchObject({ yours: false, accent: null, placeholder: null });
      }
    } finally {
      buyer.destroy();
    }
  });

  it('a field in no group takes `fields.tintColor`, which is off at first', async () => {
    const scope = ['doc.open', 'doc.render', 'doc.forms.read', 'doc.forms.fill'];
    const plain = await boot(await fieldsFor(), { scope });
    try {
      // As an upgraded app has it: a field in no group has no tint.
      expect(plain.boxOf('nobody')).toMatchObject({
        yours: true,
        accent: null,
        placeholder: 'Email',
      });
      plain.form.updateSettings({ fields: { tintColor: '#0ea5e9' } });
      expect(plain.boxOf('nobody')).toMatchObject({
        accent: { color: '#0ea5e9', strength: 0.16, setting: 'form.fields.tintColor' },
      });
      // One tint per field: a field in a group keeps its group's color; read-only takes none.
      expect(plain.boxOf('mine')!.accent).toMatchObject({ strength: 0.16 });
      expect(plain.boxOf('mine')!.accent!.setting).toBeUndefined();
      expect(plain.boxOf('locked')).toMatchObject({ yours: false, accent: null });
      // A tint of `0` turns every tint off, the base one too.
      plain.form.updateSettings({ fields: { tint: 0 } });
      expect(plain.boxOf('nobody')!.accent).toBeNull();
    } finally {
      plain.destroy();
    }
  });

  it('in design mode every field shows: its tint, else an outline in `fields.border`', async () => {
    const bytes = await formWith([
      { name: 'mine', groupId: 'buyer' },
      { name: 'nobody' },
      { name: 'framed' },
    ]);
    const designer = await boot(bytes);
    try {
      const { form, annotation, interaction, page } = designer;
      // A field with a border of its own shows by its look.
      await form.updateWidget(designer.widgetOf(form.get(ref('framed'))!), { color: '#334155' });
      interaction.activateTool('form-edit');
      const itemOf = (name: string) =>
        annotation
          .listPageItems(page)
          .find((item) => item.id === annotationKey(designer.widgetOf(form.get(ref(name))!)));
      await vi.waitFor(() => expect(itemOf('nobody')).toBeDefined());
      expect(itemOf('mine')).toMatchObject({ accent: { strength: 0.16 } });
      expect(itemOf('mine')!.outline).toBeUndefined();
      // No look and no tint: the edge `fields.border` gives, `null` for the accent's.
      expect(itemOf('nobody')!.outline).toEqual({ color: null });
      expect(itemOf('framed')!.outline).toBeUndefined();
      // With a base tint, a field in no group shows it instead.
      form.updateSettings({ fields: { border: '#64748b', tintColor: '#0ea5e9' } });
      await vi.waitFor(() =>
        expect(itemOf('nobody')!.accent).toEqual({
          color: '#0ea5e9',
          strength: 0.16,
          setting: 'form.fields.tintColor',
        }),
      );
      expect(itemOf('nobody')!.outline).toBeUndefined();
      form.updateSettings({ fields: { tintColor: null } });
      await vi.waitFor(() => expect(itemOf('nobody')!.outline).toEqual({ color: '#64748b' }));
    } finally {
      designer.destroy();
    }
  });

  it('a field tool’s ghost is the field it places, see-through', async () => {
    const designer = await boot(CHANGE_FIXTURE_PDF.slice(), {
      config: {
        // A name tool that places a box, as a form tool does.
        tools: [{ id: 'form-boxed-name', extends: 'form-text', field: { purpose: 'name' } }],
      },
    });
    try {
      const { form, annotation, interaction, page } = designer;
      form.setGroups([{ id: 'buyer', label: 'Dana Smith', color: '#2563eb' }]);
      form.setDesignGroup('buyer');
      const point = { x: 120, y: 300 };
      const hover = (tool: string, at = point) => {
        interaction.activateTool(tool);
        interaction.dispatchPointer({
          phase: 'move',
          viewport: { x: 0, y: 0 },
          page: { ref: page, point: at },
          modifiers: { shift: false, alt: false, ctrl: false, meta: false },
        });
        return annotation.listPageItems(page).find((item) => item.source === 'ghost');
      };
      const ghost = hover('form-boxed-name')!;
      expect(ghost).toMatchObject({
        accent: { color: '#2563eb', strength: 0.16 },
        placeholder: { text: 'Name', color: FORM_DEFAULTS.fields.placeholder },
        ghostOpacity: 0.5,
      });
      expect(ghost.outline).toBeUndefined();
      // The field's own look, drawn by the form's painter: a placed field's drawing, not a kind's.
      const ghostScene = ghost.lentScene!();
      expect(ghostScene.length).toBeGreaterThan(0);

      // Placed where the ghost was, the field paints the same: its drawing, tint and placeholder.
      const itemOf = (field: FormField) =>
        annotation
          .listPageItems(page)
          .find((each) => each.id === annotationKey(designer.widgetOf(field)))!;
      const item = itemOf(await designer.place('form-boxed-name', point));
      expect(item.accent).toEqual(ghost.accent);
      expect(item.placeholder).toEqual(ghost.placeholder);
      expect(item.lentScene!()).toEqual(ghostScene);

      // A signing tool's field has no border and no background, so nothing of its own to draw:
      // its ghost is its tint and what it is for, as the placed field shows. (Away from the
      // placed fields: over one, the field takes the pointer, and no ghost shows.)
      const signing = hover('signer-name', { x: 120, y: 400 })!;
      expect(signing).toMatchObject({
        accent: { color: '#2563eb', strength: 0.16 },
        placeholder: { text: 'Name', color: FORM_DEFAULTS.fields.placeholder },
        ghostOpacity: 0.5,
      });
      expect(signing.outline).toBeUndefined();
      expect(signing.lentScene!()).toEqual([]);
      const signed = itemOf(await designer.place('signer-name', { x: 120, y: 400 }));
      expect(signed.accent).toEqual(signing.accent);
      expect(signed.placeholder).toEqual(signing.placeholder);
      expect(signed.lentScene!()).toEqual([]);

      // For nobody, with no tint, it shows its outline, as its field will: an empty signing
      // field in no group is never invisible while the form is designed.
      form.setDesignGroup(null);
      const bare = hover('signer-name', { x: 120, y: 500 })!;
      expect(bare).toMatchObject({ outline: { color: null }, placeholder: { text: 'Name' } });
      expect(bare.accent).toBeUndefined();
      const nobodys = itemOf(await designer.place('signer-name', { x: 120, y: 500 }));
      expect(nobodys).toMatchObject({ outline: { color: null }, placeholder: { text: 'Name' } });
      expect(nobodys.accent).toBeUndefined();
    } finally {
      designer.destroy();
    }
  });
});

describe('a date is checked and shown the same with the document’s scripts on and off', () => {
  /** The ops one value write sent, and how it ended, with scripts on or off. */
  const write = async (bytes: Uint8Array, scripts: boolean, name: string, text: string | null) => {
    const session = await boot(bytes, { scripts });
    try {
      const { form, sent } = session;
      const rejected: string[] = [];
      form.onValidationRejected(({ field }) => rejected.push(field.name));
      const before = sent.length;
      const { status } = await form.setValue(ref(name), { value: text });
      const field = form.get(ref(name))!;
      return {
        status,
        rejected,
        value: field.kind === 'text' || field.kind === 'combobox' ? field.value : null,
        stored: (await session.truth())[name],
        ops: sent.slice(before).flat(),
      };
    } finally {
      session.destroy();
    }
  };

  it.each([
    ['date', 'day', '5/3/26', '05/03/2026'],
    ['date', 'day', '05/03/2026', '05/03/2026'],
    ['date', 'long', 'March 5, 2026', 'Mar 5, 2026'],
    ['time', 'clock', '2:07 pm', '14:07'],
    ['time', 'clock', '14:07', '14:07'],
  ])('a %s field %s given %s shows %s', async (_kind, name, typed, shown) => {
    const bytes = await formWith([
      { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' } },
      { name: 'long', format: { kind: 'date', pattern: 'mmm d, yyyy' } },
      { name: 'clock', format: { kind: 'time', pattern: 'HH:MM' } },
    ]);
    const on = await write(bytes, true, name, typed);
    const off = await write(bytes, false, name, typed);
    expect(on.status).toBe('applied');
    // The same ops reach the engine: the typed text as the value, and the text the field shows.
    expect(off.ops).toEqual(on.ops);
    expect(off.ops).toEqual([
      { type: 'forms.setValue', field: expect.anything(), value: { value: typed } },
      { type: 'forms.setAppearanceText', field: expect.anything(), text: shown },
    ]);
    expect(off).toEqual(on);
  });

  it.each([
    ['day', 'soon'],
    ['day', '31/02/2026'],
    ['clock', '25:99'],
  ])('text that is no date is refused in %s: %s', async (name, typed) => {
    const bytes = await formWith([
      { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' } },
      { name: 'clock', format: { kind: 'time', pattern: 'HH:MM' } },
    ]);
    const on = await write(bytes, true, name, typed);
    const off = await write(bytes, false, name, typed);
    expect(on).toEqual({ status: 'rejected', rejected: [name], value: '', stored: '', ops: [] });
    expect(off).toEqual(on);
  });

  it('an empty text is no date and no mistake, and a format of its own script is left to it', async () => {
    const bytes = await formWith([
      { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' }, value: '05/03/2026' },
      {
        name: 'amount',
        actions: {
          format: { type: 'javascript', script: 'AFNumber_Format(2, 0, 0, 0, "", true);' },
          keystroke: { type: 'javascript', script: 'AFNumber_Keystroke(2, 0, 0, 0, "", true);' },
        },
      },
    ]);
    const on = await write(bytes, true, 'day', '');
    const off = await write(bytes, false, 'day', '');
    expect(off.status).toBe('applied');
    expect(off.stored).toBe('');
    expect(off.status).toBe(on.status);
    expect(off.stored).toBe(on.stored);

    // `other`: with no script running, the field takes any text, as it did.
    const session = await boot(bytes);
    try {
      expect(session.form.get(ref('amount'))).toMatchObject({ format: { kind: 'other' } });
      const { status } = await session.form.setValue(ref('amount'), { value: 'twelve' });
      expect(status).toBe('applied');
      expect((await session.truth()).amount).toBe('twelve');
    } finally {
      session.destroy();
    }
  });

  it.each([
    ['on', true],
    ['off', false],
  ])(
    'a value written the moment the document opens is checked too, with the scripts %s',
    async (_scripts, scripts) => {
      const bytes = await formWith([
        { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' } },
        { name: 'other', format: { kind: 'date', pattern: 'dd/mm/yyyy' } },
      ]);
      const early: { read: boolean; soon?: string; date?: string } = { read: true };
      const rejected: string[] = [];
      const session = await boot(bytes, {
        scripts,
        early: async (form) => {
          form.onValidationRejected(({ field }) => rejected.push(field.name));
          // The form's fields aren't read yet: the write waits for them, then is checked.
          early.read = form.get(ref('day')) !== null;
          const [soon, date] = await Promise.all([
            form.setValue(ref('day'), { value: 'soon' }),
            form.setValue(ref('other'), { value: '5/3/26' }),
          ]);
          early.soon = soon.status;
          early.date = date.status;
        },
      });
      try {
        expect(early).toEqual({ read: false, soon: 'rejected', date: 'applied' });
        expect(rejected).toEqual(['day']);
        expect(await session.truth()).toMatchObject({ day: '', other: '5/3/26' });
        // The text that is no date never reached the engine; the date went with what it shows.
        expect(session.sent.flat()).toEqual([
          { type: 'forms.setValue', field: expect.anything(), value: { value: '5/3/26' } },
          { type: 'forms.setAppearanceText', field: expect.anything(), text: '05/03/2026' },
        ]);
      } finally {
        session.destroy();
      }
    },
  );

  it('with `validation: "none"` nothing is checked or formatted, dates included', async () => {
    const bytes = await formWith([
      { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' } },
    ]);
    const session = await boot(bytes, { config: { validation: 'none' } });
    try {
      const before = session.sent.length;
      const { status } = await session.form.setValue(ref('day'), { value: 'soon' });
      expect(status).toBe('applied');
      expect(session.sent.slice(before).flat()).toEqual([
        { type: 'forms.setValue', field: expect.anything(), value: { value: 'soon' } },
      ]);
    } finally {
      session.destroy();
    }
  });

  describe('a dropdown', () => {
    /** A dropdown that takes typed text too, with a date format: its two scripts, as Acrobat writes them. */
    const DAY = {
      name: 'day',
      kind: 'combobox',
      edit: true,
      options: [{ label: '01/02/2026', value: '01/02/2026' }],
      format: { kind: 'date', pattern: 'dd/mm/yyyy' },
    } as const;
    const js = (script: string) => ({ type: 'javascript' as const, script });

    it.each([['next week'], ['31/02/2026']])(
      'text that is no date is refused, though a dropdown’s keystroke script is not run: %s',
      async (typed) => {
        const bytes = await formWith([DAY]);
        const on = await write(bytes, true, 'day', typed);
        const off = await write(bytes, false, 'day', typed);
        expect(on).toEqual({
          status: 'rejected',
          rejected: ['day'],
          value: '',
          stored: '',
          ops: [],
        });
        expect(off).toEqual(on);
      },
    );

    it.each([['01/02/2026'], ['5/3/26']])('a date is taken: %s', async (typed) => {
      const bytes = await formWith([DAY]);
      const on = await write(bytes, true, 'day', typed);
      const off = await write(bytes, false, 'day', typed);
      expect(on).toMatchObject({ status: 'applied', rejected: [], value: typed, stored: typed });
      expect(off).toMatchObject({ status: 'applied', rejected: [], value: typed, stored: typed });
    });

    it('what is checked is what the dropdown shows: an option’s label, not its export value', async () => {
      const bytes = await formWith([
        {
          ...DAY,
          options: [
            { label: '01/02/2026', value: 'first' },
            { label: 'Later', value: '03/02/2026' },
          ],
        },
      ]);
      for (const scripts of [true, false]) {
        // The option that shows a date is taken, whatever it exports.
        expect(await write(bytes, scripts, 'day', 'first')).toMatchObject({
          status: 'applied',
          stored: 'first',
        });
        // The option that shows no date is refused, though it exports one.
        expect(await write(bytes, scripts, 'day', '03/02/2026')).toMatchObject({
          status: 'rejected',
          rejected: ['day'],
          stored: '',
        });
      }
    });

    it('a chosen option is shown as its label’s date, and stored as the value it exports', async () => {
      const bytes = await formWith([
        { ...DAY, edit: false, options: [{ label: '1/2/26', value: '3/4/26' }] },
      ]);
      const on = await write(bytes, true, 'day', '3/4/26');
      const off = await write(bytes, false, 'day', '3/4/26');
      expect(on).toMatchObject({ status: 'applied', value: '3/4/26', stored: '3/4/26' });
      // The date that was checked is the date that is shown: the label's.
      expect(on.ops).toEqual([
        { type: 'forms.setValue', field: expect.anything(), value: { value: '3/4/26' } },
        { type: 'forms.setAppearanceText', field: expect.anything(), text: '01/02/2026' },
      ]);
      expect(off).toEqual(on);
    });

    it('a dropdown is cleared, though one of its options stands for no choice', async () => {
      const bytes = await formWith([
        {
          ...DAY,
          options: [
            { label: 'Select a date', value: '' },
            { label: '01/02/2026', value: '01/02/2026' },
          ],
          value: '01/02/2026',
        },
      ]);
      for (const scripts of [true, false]) {
        // No value is no date and no mistake, whatever the option that exports nothing shows.
        expect(await write(bytes, scripts, 'day', null)).toMatchObject({
          status: 'applied',
          rejected: [],
          stored: '',
        });
        expect(await write(bytes, scripts, 'day', '')).toMatchObject({
          status: 'applied',
          rejected: [],
          stored: '',
        });
      }
    });

    it('a date still goes to the dropdown’s validate script', async () => {
      const author = await formWith([DAY]);
      const doc = await engine.open(
        { kind: 'bytes', id: `author-${Math.random()}`, bytes: author },
        { scope: ['*'] },
      );
      await doc.forms.update(ref('day'), {
        actions: {
          validate: js(
            'if (event.value === "01/02/2026") { app.alert("Not that day"); event.rc = false; }',
          ),
        },
      } as never);
      const bytes = await doc.download();
      await doc.close();
      expect(await write(bytes, true, 'day', '01/02/2026')).toMatchObject({
        status: 'rejected',
        rejected: ['day'],
        stored: '',
      });
      expect(await write(bytes, true, 'day', '02/02/2026')).toMatchObject({
        status: 'applied',
        stored: '02/02/2026',
      });
      // No date never gets that far: the date rule refuses it first.
      expect(await write(bytes, true, 'day', 'next week')).toMatchObject({ status: 'rejected' });
    });

    it('with the scripts on, a dropdown whose file has no date rule of the format’s is left to its scripts', async () => {
      const shows = js('AFDate_FormatEx("dd/mm/yyyy");');
      const bytes = await formWith([
        // The script that shows a date, and none that checks one.
        { name: 'shown', kind: 'combobox', edit: true, actions: { format: shows } },
        // A keystroke script of the author's own: the pipeline runs no dropdown's.
        {
          name: 'custom',
          kind: 'combobox',
          edit: true,
          actions: { format: shows, keystroke: js('event.rc = true;') },
        },
      ]);
      const session = await boot(bytes, { scripts: true });
      try {
        const { form } = session;
        for (const name of ['shown', 'custom']) {
          expect(form.get(ref(name))).toMatchObject({
            format: { kind: 'date', pattern: 'dd/mm/yyyy' },
          });
          expect((await form.setValue(ref(name), { value: 'next week' })).status).toBe('applied');
        }
        expect((await form.validateValues()).invalid).toEqual([]);
      } finally {
        session.destroy();
      }
    });

    it.each([
      ['on', true],
      ['off', false],
    ])(
      'with `validation: "none"` the write goes through, and validateValues() names it, scripts %s',
      async (_scripts, scripts) => {
        const session = await boot(await formWith([DAY]), {
          scripts,
          config: { validation: 'none' },
        });
        try {
          const { form } = session;
          expect((await form.setValue(ref('day'), { value: 'next week' })).status).toBe('applied');
          expect((await session.truth()).day).toBe('next week');
          const check = await form.validateValues();
          expect(check.invalid.map(({ field, message }) => [field.name, message])).toEqual([
            [
              'day',
              'Invalid date/time: please ensure that the date/time exists. Field [ day ] should match format dd/mm/yyyy',
            ],
          ]);
        } finally {
          session.destroy();
        }
      },
    );
  });
});
