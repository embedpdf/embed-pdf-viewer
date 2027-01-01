/**
 * `validateValues()` on a real engine: the whole form checked against its own rules, with
 * nothing written. A value that got into the form without its field's rules being run is named,
 * with what the rule says: one a batch wrote (`importValues()`, `setValues()`), one that came
 * with the file, one written while `validation` was `'none'`, one whose rule reads a field that
 * changed since. With the document's scripts on, a field's rules are its keystroke and validate
 * scripts; with them off, a date or a time is checked against its pattern, and nothing else is.
 * The rules run in a scripts engine of the check's own, so the form's scripts are as they were
 * after it, and a form that could not be read is never called valid.
 *
 * `validateConfirmed()`, on the host lens, is the same check of the form the engine holds, read
 * from it for the check: a change the form shows and the engine refuses is no part of it.
 */
import { createKernel, timerClock, type DocumentHandle, type Engine } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import { CHANGE_FIXTURE_PDF } from '@embedpdf/engine-core/conformance';
import type { Change, ChangeOp, FormFieldRef } from '@embedpdf/engine-core/runtime';
import { actionsPlugin, ActionsToken } from '@embedpdf/plugin-actions';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import type { FormConfig, FormValuesValidation } from '../src/contract';
import { formPlugin } from '../src/form.plugin';
import { FormToken, type FormHostCapability } from '../src/host-contract';

let engine: Engine;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const js = (script: string) => ({ type: 'javascript' as const, script });

/** A whole number, as Acrobat's number format checks one when its value is committed. */
const WHOLE_NUMBER = { keystroke: js('AFNumber_Keystroke(0, 0, 0, 0, "", true);') };
/** Never more than the `limit` field holds: a rule that reads another field, with its own words. */
const UP_TO_LIMIT = {
  validate: js(
    'if (Number(event.value) > Number(this.getField("limit").value)) {' +
      ' app.alert("More than the limit"); event.rc = false; }',
  ),
};

/** Typed, the text is made capitals before it is committed; committed, it must be capitals. */
const CAPITALS = {
  keystroke: js(
    'if (!event.willCommit) { event.change = event.change.toUpperCase(); }' +
      ' else if (event.value !== event.value.toUpperCase()) {' +
      ' app.alert("Capitals only"); event.rc = false; }',
  ),
};

/** What Acrobat's own checks say, word for word. */
const NO_NUMBER = (name: string) =>
  `The value entered does not match the format of the field [ ${name} ]`;
const NO_DATE = (name: string, pattern: string) =>
  `Invalid date/time: please ensure that the date/time exists. Field [ ${name} ] should match format ${pattern}`;

/**
 * A form with one text field per entry, each lower on the first page than the one before. An
 * entry's `value` is written by the engine after the field is made: no script runs, so the file
 * holds it whatever the field's rules say.
 */
async function formWith(
  fields: readonly Record<string, unknown>[],
  file: Uint8Array = CHANGE_FIXTURE_PDF,
): Promise<Uint8Array> {
  const doc = await engine.open(
    { kind: 'bytes', id: `author-${Math.random()}`, bytes: file.slice() },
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

/**
 * A one-page file whose name tree holds `script`: what a document defines for all its fields,
 * run when a scripts engine starts for it. The engine writes fields and no document script, so
 * the file is put together by hand, and `formWith()` puts the fields in it.
 */
function fileWithDocumentScript(script: string): Uint8Array {
  const objects = [
    '<< /Type /Catalog /Pages 2 0 R /Names << /JavaScript << /Names [(library) 4 0 R] >> >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 612 792] >>',
    `<< /S /JavaScript /JS (${script.replace(/[\\()]/g, (char) => `\\${char}`)}) >>`,
  ];
  let body = '%PDF-1.7\n';
  const offsets = objects.map((object, index) => {
    const offset = body.length;
    body += `${index + 1} 0 obj\n${object}\nendobj\n`;
    return offset;
  });
  const xref = body.length;
  body += `xref\n0 ${objects.length + 1}\n0000000000 65535 f \n`;
  for (const offset of offsets) body += `${String(offset).padStart(10, '0')} 00000 n \n`;
  body += `trailer\n<< /Size ${objects.length + 1} /Root 1 0 R >>\nstartxref\n${xref}\n%%EOF\n`;
  return new TextEncoder().encode(body);
}

/**
 * The engine, with every change this session sends written down before it goes on. While
 * `readFails()` says so, the read of the form's fields fails.
 */
function recording(inner: Engine, sent: ChangeOp[][], readFails?: () => boolean): Engine {
  const failing = (forms: object): object =>
    new Proxy(forms, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === 'list' && readFails?.()) {
          return () => Promise.reject(new Error('the form could not be read'));
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  const record = (doc: DocumentHandle): DocumentHandle =>
    new Proxy(doc, {
      get(target, prop) {
        if (prop === 'forms' && readFails) return failing(Reflect.get(target, prop, target));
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
        return async (...args: Parameters<Engine['open']>) => record(await target.open(...args));
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
}

interface BootOptions {
  /** Whether the document's scripts run: the actions plugin with JavaScript on. Default: on. */
  readonly scripts?: boolean;
  readonly config?: FormConfig;
  readonly scope?: readonly string[];
  /** What the app does the moment the document is open, before the form's fields are read. */
  readonly early?: (form: FormHostCapability) => Promise<unknown>;
  /** While it says so, the engine's read of the form's fields fails. The session starts unread. */
  readonly readFails?: () => boolean;
  /** Called, and waited for, each time a scripts engine is about to start. */
  readonly beforeEngine?: () => Promise<void> | void;
}

async function boot(bytes: Uint8Array, options: BootOptions = {}) {
  const sent: ChangeOp[][] = [];
  const scripts = options.scripts ?? true;
  // Every scripts engine this session starts, in the order they start.
  const sandboxes: Awaited<ReturnType<typeof createQuickJsSandbox>>[] = [];
  const sandboxFactory = async () => {
    await options.beforeEngine?.();
    const sandbox = await createQuickJsSandbox();
    sandboxes.push(sandbox);
    return sandbox;
  };
  // The session's own handle on the document, for what a test asks the engine itself.
  const opened: DocumentHandle[] = [];
  const recorded = recording(engine, sent, options.readFails);
  const capturing = new Proxy(recorded, {
    get(target, prop) {
      if (prop === 'open') {
        return async (...args: Parameters<Engine['open']>) => {
          const doc = await target.open(...args);
          opened.push(doc);
          return doc;
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? value.bind(target) : value;
    },
  });
  const kernel = createKernel({
    clock: { ...timerClock, today: () => ({ year: 2026, month: 11, day: 29 }) },
    engine: capturing,
    plugins: [
      interactionPlugin(),
      ...(scripts ? [actionsPlugin({ javascript: { enabled: true, sandboxFactory } })] : []),
      formPlugin(options.config ?? {}),
    ],
  });
  await kernel.documents.open({ kind: 'bytes', id: `checks-${Math.random()}`, bytes }, {
    scope: options.scope ?? ['*'],
  } as never);
  const form = kernel.capability(FormToken);
  const early = await options.early?.(form);
  if (!options.readFails) await form.refresh();
  // Every alert a script raises for the app, as the app's own adapter gets it.
  const alerts: string[] = [];
  if (scripts) {
    kernel.capability(ActionsToken).setUiAdapter({
      openUri: () => {},
      print: () => {},
      alert: (message) => void alerts.push(message),
    });
  }
  return {
    kernel,
    form,
    doc: opened[0]!,
    sent,
    alerts,
    sandboxes,
    early,
    destroy: () => kernel.destroy(),
  };
}

/** A check as names and messages: what is missing, and what a rule refuses. */
const said = (check: FormValuesValidation) => ({
  valid: check.valid,
  missing: check.missing.map((field) => field.name),
  invalid: check.invalid.map(({ field, message }) => [field.name, message]),
});

/** A quantity that takes whole numbers, a date, and a required name: three kinds of rule. */
const ORDER = [
  { name: 'who', required: true },
  { name: 'qty', actions: WHOLE_NUMBER },
  { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' } },
] as const;

describe('validateValues(), with the document’s scripts on', () => {
  it('names each field whose value breaks its rule after importValues(), with what the rule says', async () => {
    const session = await boot(await formWith(ORDER));
    try {
      const { form } = session;
      // A batch runs no field's own rule: all three land.
      const imported = await form.importValues({ who: 'Ada', qty: 'two', day: 'tomorrow' });
      expect(imported.applied).toHaveLength(3);
      expect(imported.failed).toEqual([]);
      expect(form.validate()).toMatchObject({ valid: true, missing: [] });

      const check = await form.validateValues();
      expect(said(check)).toEqual({
        valid: false,
        missing: [],
        // In page order, each with its rule's own words.
        invalid: [
          ['qty', NO_NUMBER('qty')],
          ['day', NO_DATE('day', 'dd/mm/yyyy')],
        ],
      });
      // The fields as the form has them, and what `validate()` returns beside them.
      expect(check.invalid[0]!.field).toBe(form.get(ref('qty')));
      expect(check.required.map((field) => field.name)).toEqual(['who']);

      // Corrected the way people do, the form is whole.
      expect((await form.setValue(ref('qty'), { value: '2' })).status).toBe('applied');
      expect((await form.setValue(ref('day'), { value: '5/3/26' })).status).toBe('applied');
      expect(said(await form.validateValues())).toEqual({ valid: true, missing: [], invalid: [] });
    } finally {
      session.destroy();
    }
  });

  it('names one after setValues(), which runs no field’s own rule either', async () => {
    const session = await boot(await formWith(ORDER));
    try {
      const { form } = session;
      const written = await form.setValues([
        { ref: ref('qty'), value: { value: 'a few' } },
        { ref: ref('day'), value: { value: '05/03/2026' } },
      ]);
      expect(written.applied).toHaveLength(2);
      // The name is still asked for, and the quantity is no number: both lists say so.
      expect(said(await form.validateValues())).toEqual({
        valid: false,
        missing: ['who'],
        invalid: [['qty', NO_NUMBER('qty')]],
      });
    } finally {
      session.destroy();
    }
  });

  it('names a value that came with the file', async () => {
    const bytes = await formWith([
      { name: 'who', required: true, value: 'Ada' },
      { name: 'qty', actions: WHOLE_NUMBER, value: 'dozen' },
      { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' }, value: '05/03/2026' },
    ]);
    const session = await boot(bytes);
    try {
      expect(said(await session.form.validateValues())).toEqual({
        valid: false,
        missing: [],
        invalid: [['qty', NO_NUMBER('qty')]],
      });
    } finally {
      session.destroy();
    }
  });

  it('checks what was written while `validation` was `none`, and while it still is', async () => {
    const session = await boot(await formWith(ORDER), { config: { validation: 'none' } });
    try {
      const { form } = session;
      // Every value is accepted: the setting says no write runs a check.
      expect((await form.setValue(ref('qty'), { value: 'two' })).status).toBe('applied');
      expect((await form.setValue(ref('day'), { value: 'tomorrow' })).status).toBe('applied');
      // The check is asked for by name, so the setting doesn't switch it off.
      expect(said(await form.validateValues()).invalid).toEqual([
        ['qty', NO_NUMBER('qty')],
        ['day', NO_DATE('day', 'dd/mm/yyyy')],
      ]);
      form.updateSettings({ validation: 'scripts' });
      expect(said(await form.validateValues()).invalid).toHaveLength(2);
    } finally {
      session.destroy();
    }
  });

  it('names a value whose rule reads a field that changed since it was entered', async () => {
    const session = await boot(
      await formWith([
        { name: 'limit', value: '10' },
        { name: 'amount', actions: UP_TO_LIMIT },
      ]),
    );
    try {
      const { form } = session;
      // Entered while the limit was 10, the amount passes its rule.
      expect((await form.setValue(ref('amount'), { value: '7' })).status).toBe('applied');
      expect(said(await form.validateValues()).invalid).toEqual([]);
      // The limit goes down: nothing runs the amount's rule again, until the form is checked.
      expect((await form.setValue(ref('limit'), { value: '5' })).status).toBe('applied');
      expect(said(await form.validateValues())).toEqual({
        valid: false,
        missing: [],
        invalid: [['amount', 'More than the limit']],
      });
    } finally {
      session.destroy();
    }
  });

  it('writes nothing, raises no alert and fires no event', async () => {
    const bytes = await formWith([
      { name: 'qty', actions: WHOLE_NUMBER, value: 'dozen' },
      {
        name: 'copy',
        // A rule that would write another field and speak up, were its value entered.
        actions: {
          validate: js(
            'this.getField("qty").value = "12"; app.alert("Checked"); event.rc = false;',
          ),
        },
        value: 'x',
      },
    ]);
    const session = await boot(bytes);
    try {
      const { form, sent, alerts } = session;
      const events: string[] = [];
      form.onValueChanged(({ field }) => events.push(`changed ${field.name}`));
      form.onValidationRejected(({ field }) => events.push(`rejected ${field.name}`));
      const before = form.getSnapshot();

      expect(said(await form.validateValues()).invalid).toEqual([
        ['qty', NO_NUMBER('qty')],
        ['copy', 'Checked'],
      ]);
      expect(sent).toEqual([]);
      expect(alerts).toEqual([]);
      expect(events).toEqual([]);
      // The form is the object it was: no field changed, in the view or in the file.
      expect(form.getSnapshot()).toBe(before);
      expect(form.exportValues()).toMatchObject({ qty: 'dozen', copy: 'x' });

      // The same value entered is refused out loud: the alert is the app's then.
      expect((await form.setValue(ref('qty'), { value: 'two' })).status).toBe('rejected');
      expect(alerts).toEqual([NO_NUMBER('qty')]);
      expect(events).toEqual(['rejected qty']);
    } finally {
      session.destroy();
    }
  });

  it('a rule that refuses without a word gives `null`, and one that throws refuses nothing', async () => {
    const bytes = await formWith([
      { name: 'silent', actions: { validate: js('event.rc = false;') }, value: 'x' },
      { name: 'broken', actions: { validate: js('nothing.here();') }, value: 'x' },
      // A rule that looks only at what is typed: the value is checked as typing it would be.
      {
        name: 'digits',
        actions: {
          keystroke: js('if (!event.willCommit) event.rc = /^[0-9]*$/.test(event.change);'),
        },
        value: 'abc',
      },
    ]);
    const session = await boot(bytes);
    try {
      expect(said(await session.form.validateValues()).invalid).toEqual([
        ['silent', null],
        ['digits', null],
      ]);
    } finally {
      session.destroy();
    }
  });

  it('checks the value as it stands, before a rule that rewrites what is typed', async () => {
    const session = await boot(
      await formWith([
        { name: 'code', actions: CAPITALS, value: 'abc' },
        { name: 'typed', actions: CAPITALS },
      ]),
    );
    try {
      const { form } = session;
      // Typed, the text is stored in capitals: the rule rewrites it on the way in.
      expect((await form.setValue(ref('typed'), { value: 'abc' })).status).toBe('applied');
      expect(form.exportValues()).toMatchObject({ typed: 'ABC' });
      // The file's own "abc" never went that way: the field holds what its rule refuses.
      expect(said(await form.validateValues()).invalid).toEqual([['code', 'Capitals only']]);
    } finally {
      session.destroy();
    }
  });

  it('gives a range what the number format makes of a value, as a write does', async () => {
    const amount = (separators: number) => ({
      keystroke: js(`AFNumber_Keystroke(2, ${separators}, 0, 0, "", true);`),
      validate: js('AFRange_Validate(true, 0, true, 100);'),
    });
    const session = await boot(
      await formWith([
        { name: 'grouped', actions: amount(0) },
        { name: 'european', actions: amount(2) },
        { name: 'small', actions: amount(2) },
      ]),
    );
    try {
      const { form } = session;
      await form.importValues({ grouped: '1,234', european: '1.234,50', small: '99,5' });
      const tooMuch = expect.stringContaining('100');
      const wrong = {
        valid: false,
        missing: [],
        invalid: [
          ['grouped', tooMuch],
          ['european', tooMuch],
        ],
      };
      expect(said(await form.validateValues())).toEqual(wrong);
      expect(said(await form.validateConfirmed())).toEqual(wrong);
      for (const [name, value] of [
        ['grouped', '1,234'],
        ['european', '1.234,50'],
      ]) {
        const typed = await form.setValue({ kind: 'fqn', name: name! }, { value: value! });
        expect(typed.status).toBe('rejected');
      }
    } finally {
      await session.destroy();
    }
  });

  it('rejects when a rule cannot run to its end: nobody said the value is good', async () => {
    const session = await boot(
      await formWith([{ name: 'stuck', actions: { validate: js('while (true) {}') }, value: 'x' }]),
    );
    try {
      const { form, sent } = session;
      await expect(form.validateValues()).rejects.toMatchObject({ code: 'operation-failed' });
      // The check wrote nothing.
      expect(sent).toEqual([]);
      // A rule that hangs never costs what the user types: only a rule's answer refuses it.
      expect((await form.setValue(ref('stuck'), { value: 'y' })).status).toBe('applied');
      expect(form.exportValues()).toMatchObject({ stuck: 'y' });
    } finally {
      session.destroy();
    }
  });

  it('an empty field breaks no rule, and the day of signing is never listed', async () => {
    const bytes = await formWith([
      // Refuses every value, the empty one too, were it asked.
      { name: 'never', required: true, actions: { validate: js('event.rc = false;') } },
      // Nobody types the day of signing, so nobody is told it is wrong.
      {
        name: 'signed-on',
        purpose: 'date-signed',
        format: { kind: 'date', pattern: 'dd/mm/yyyy' },
        value: 'soon',
      },
    ]);
    const session = await boot(bytes);
    try {
      // Whether the empty field must have a value is `missing`.
      expect(said(await session.form.validateValues())).toEqual({
        valid: false,
        missing: ['never'],
        invalid: [],
      });
    } finally {
      session.destroy();
    }
  });

  it('checks only the fields the user may fill in', async () => {
    const author = await engine.open(
      { kind: 'bytes', id: `groups-${Math.random()}`, bytes: await formWith([]) },
      { scope: ['*'] },
    );
    const page = (await author.pages.list()).pages[0]!.ref;
    for (const [name, groupId, y] of [
      ['mine', 'buyer', 40],
      ['theirs', 'seller', 80],
    ] as const) {
      await author.forms.create({
        kind: 'text',
        name,
        groupId,
        actions: WHOLE_NUMBER,
        widgets: [{ page, rect: { x: 40, y, width: 160, height: 24 } }],
      } as never);
      await author.forms.setValue(ref(name), { value: 'many' });
    }
    const bytes = await author.download();
    await author.close();

    const buyer = await boot(bytes, {
      scope: ['doc.open', 'doc.forms.read', 'fields:fill:group=buyer'],
    });
    try {
      // Another signer's value is theirs to correct.
      expect(said(await buyer.form.validateValues()).invalid).toEqual([
        ['mine', NO_NUMBER('mine')],
      ]);
    } finally {
      buyer.destroy();
    }
  });

  it('asked before the form is read, waits for its fields', async () => {
    const bytes = await formWith([{ name: 'qty', actions: WHOLE_NUMBER, value: 'dozen' }]);
    const session = await boot(bytes, { early: (form) => form.validateValues() });
    try {
      expect(said(session.early as FormValuesValidation).invalid).toEqual([
        ['qty', NO_NUMBER('qty')],
      ]);
    } finally {
      session.destroy();
    }
  });

  it('asked before the form is read, takes its turn after a write asked for before it', async () => {
    const bytes = await formWith([{ name: 'typed', actions: CAPITALS }]);
    const session = await boot(bytes, {
      early: async (form) => {
        // The write waits for the form's fields before it takes its place. The check, asked for
        // right after it, waits behind it.
        const writing = form.setValue(ref('typed'), { value: 'abc' });
        const checking = form.validateValues();
        return { write: (await writing).status, check: said(await checking) };
      },
    });
    try {
      // The write's rule made the text capitals, and the check is of the form with it.
      expect(session.early).toEqual({
        write: 'applied',
        check: { valid: true, missing: [], invalid: [] },
      });
      expect(session.form.exportValues()).toMatchObject({ typed: 'ABC' });
    } finally {
      session.destroy();
    }
  });

  it('takes its turn after the values on their way', async () => {
    const session = await boot(await formWith(ORDER));
    try {
      const { form } = session;
      // Not awaited: the batch is still on its way when the check is asked for.
      const importing = form.importValues({ qty: 'two' });
      const check = await form.validateValues();
      expect(said(check).invalid).toEqual([['qty', NO_NUMBER('qty')]]);
      expect((await importing).applied).toHaveLength(1);
    } finally {
      session.destroy();
    }
  });

  it('is cancelled by its signal', async () => {
    const session = await boot(await formWith(ORDER));
    try {
      const stop = new AbortController();
      stop.abort();
      await expect(session.form.validateValues({ signal: stop.signal })).rejects.toMatchObject({
        code: 'operation-cancelled',
      });
    } finally {
      session.destroy();
    }
  });

  it('answers of one form: a value cleared while its rule runs is in one list, never both', async () => {
    const bytes = await formWith([
      { name: 'qty', required: true, actions: WHOLE_NUMBER, value: 'two' },
    ]);
    // The clearing is made at several moments after the check is asked for.
    for (const turns of [0, 2, 8, 32]) {
      const session = await boot(bytes);
      try {
        const { form } = session;
        const checking = form.validateValues();
        for (let turn = 0; turn < turns; turn += 1) await Promise.resolve();
        const clearing = form.setValue(ref('qty'), { value: '' });
        const check = said(await checking);
        expect((await clearing).status).toBe('applied');
        // The form before the clearing holds a value its rule refuses, the form after it holds
        // none. The check is of one of the two.
        expect([
          { valid: false, missing: [], invalid: [['qty', NO_NUMBER('qty')]] },
          { valid: false, missing: ['qty'], invalid: [] },
        ]).toContainEqual(check);
      } finally {
        session.destroy();
      }
    }
  });
});

describe('validateValues() and the form’s own scripts', () => {
  /**
   * What the document defines for all its fields: a helper the `code` field's rule calls, and a
   * count that says whether `firstCall()` was called before. It greets whoever opens the file.
   */
  const LIBRARY =
    'var calls = 0;\n' +
    'function firstCall() { calls += 1; return calls === 1; }\n' +
    'function threeCapitals(text) { return /^[A-Z]{3}$/.test(text); }\n' +
    'app.alert("Opened");';
  const COUNTED = [
    {
      name: 'code',
      value: 'abc',
      actions: {
        validate: js(
          'if (!threeCapitals(event.value)) { app.alert("Three capitals"); event.rc = false; }',
        ),
      },
    },
    {
      name: 'once',
      value: 'x',
      actions: {
        validate: js('if (!firstCall()) { app.alert("Asked before"); event.rc = false; }'),
      },
    },
  ] as const;

  it('leaves them as they were: after three checks, an edit is told what it is told in a session that never checked', async () => {
    const bytes = await formWith(COUNTED, fileWithDocumentScript(LIBRARY));
    const checked = await boot(bytes);
    const control = await boot(bytes);
    try {
      for (let round = 0; round < 3; round += 1) {
        // Each check has the document's helper, so `code` is named, and each hears the count's
        // first call, so `once` never is.
        expect(said(await checked.form.validateValues())).toEqual({
          valid: false,
          missing: [],
          invalid: [['code', 'Three capitals']],
        });
      }
      // The document greets once, as it opens. The greeting of each check's own engine went with
      // that engine.
      expect(checked.alerts).toEqual(['Opened']);
      for (const { form } of [checked, control]) {
        // The first write is the count's first call in the form's own scripts, checked or not.
        expect((await form.setValue(ref('once'), { value: 'y' })).status).toBe('applied');
        expect((await form.setValue(ref('code'), { value: 'ABC' })).status).toBe('applied');
        expect((await form.setValue(ref('once'), { value: 'z' })).status).toBe('rejected');
      }
      // No write greets again, checked or not.
      expect(checked.alerts).toEqual(['Opened', 'Asked before']);
      expect(control.alerts).toEqual(checked.alerts);
      // A check after the edits hears the first call again: it is no edit.
      expect(said(await checked.form.validateValues())).toEqual({
        valid: true,
        missing: [],
        invalid: [],
      });
      expect(checked.alerts).toEqual(['Opened', 'Asked before']);
    } finally {
      checked.destroy();
      control.destroy();
    }
  });

  it('starts a scripts engine for each check and throws it away', async () => {
    const session = await boot(
      await formWith([{ name: 'qty', actions: WHOLE_NUMBER, value: 'two' }]),
    );
    try {
      const { form, sandboxes } = session;
      expect(sandboxes).toHaveLength(0);
      await form.validateValues();
      await form.validateValues();
      expect(sandboxes).toHaveLength(2);
      await vi.waitFor(() =>
        expect(sandboxes.map((sandbox) => sandbox.destroyed)).toEqual([true, true]),
      );
      // The form's own engine starts with the first write, and stays.
      expect((await form.setValue(ref('qty'), { value: '2' })).status).toBe('applied');
      await form.validateValues();
      expect(sandboxes).toHaveLength(4);
      await vi.waitFor(() =>
        expect(sandboxes.map((sandbox) => sandbox.destroyed)).toEqual([true, true, false, true]),
      );
    } finally {
      session.destroy();
    }
  });

  it('a rule that runs out of time in a check costs the form’s own engine nothing', async () => {
    const session = await boot(
      await formWith([
        { name: 'qty', actions: WHOLE_NUMBER },
        { name: 'stuck', actions: { validate: js('while (true) {}') }, value: 'x' },
      ]),
    );
    try {
      const { form, sandboxes } = session;
      expect((await form.setValue(ref('qty'), { value: '1' })).status).toBe('applied');
      const own = sandboxes[0]!;
      await expect(form.validateValues()).rejects.toMatchObject({ code: 'operation-failed' });
      expect(own.destroyed).toBe(false);
      // The next write runs in the engine the first one started.
      expect((await form.setValue(ref('qty'), { value: 'one' })).status).toBe('rejected');
      await vi.waitFor(() =>
        expect(sandboxes.filter((sandbox) => !sandbox.destroyed)).toEqual([own]),
      );
    } finally {
      session.destroy();
    }
  });
});

describe('validateValues(), when the form could not be read', () => {
  it('rejects with the read’s error, and answers once the form can be read', async () => {
    let fails = true;
    const session = await boot(await formWith([{ name: 'who', required: true }]), {
      readFails: () => fails,
    });
    try {
      const { form } = session;
      // An unread form has no fields to name: calling it valid would let it be submitted.
      await expect(form.validateValues()).rejects.toMatchObject({
        code: 'operation-failed',
        message: 'the form could not be read',
      });
      // Asked again, it reads again.
      await expect(form.validateValues()).rejects.toMatchObject({ code: 'operation-failed' });
      fails = false;
      expect(said(await form.validateValues())).toEqual({
        valid: false,
        missing: ['who'],
        invalid: [],
      });
    } finally {
      session.destroy();
    }
  });

  it('rejects after a refresh that failed, though the form was read before', async () => {
    let fails = false;
    const session = await boot(await formWith([{ name: 'who', required: true }]), {
      readFails: () => fails,
    });
    try {
      const { form } = session;
      await form.refresh();
      expect(said(await form.validateValues()).missing).toEqual(['who']);
      // The form is read again and that read fails: what it shows may be behind the document.
      fails = true;
      await expect(form.refresh()).rejects.toMatchObject({ code: 'operation-failed' });
      expect(form.getStatus()).toBe('error');
      await expect(form.validateValues()).rejects.toMatchObject({
        code: 'operation-failed',
        message: 'the form could not be read',
      });
      fails = false;
      expect(said(await form.validateValues())).toEqual({
        valid: false,
        missing: ['who'],
        invalid: [],
      });
      expect(form.getStatus()).toBe('ready');
    } finally {
      session.destroy();
    }
  });

  it('rejects when a refresh fails while the check waits for its turn', async () => {
    let fails = false;
    // What happens once, while the first check's rule is about to run: it holds the form's turn.
    let meanwhile: (() => Promise<void>) | null = null;
    const session = await boot(
      await formWith([{ name: 'qty', actions: WHOLE_NUMBER, value: 'two' }]),
      {
        readFails: () => fails,
        beforeEngine: () => {
          const now = meanwhile;
          meanwhile = null;
          return now?.();
        },
      },
    );
    try {
      const { form } = session;
      await form.refresh();
      meanwhile = async () => {
        // The second check has been asked for, and waits behind the first.
        await new Promise((resolve) => setTimeout(resolve, 0));
        fails = true;
        await expect(form.refresh()).rejects.toMatchObject({ code: 'operation-failed' });
        expect(form.getStatus()).toBe('error');
      };
      const first = form.validateValues();
      const second = form.validateValues();
      // The first was given the form before the refresh failed: its answer is of that form.
      expect(said(await first).invalid).toEqual([['qty', NO_NUMBER('qty')]]);
      // The second's turn comes after it: the form is read again then, and that read fails.
      await expect(second).rejects.toMatchObject({
        code: 'operation-failed',
        message: 'the form could not be read',
      });
    } finally {
      session.destroy();
    }
  });

  it('rejects `permission-denied` for a session that may not read the form', async () => {
    const session = await boot(await formWith([{ name: 'who', required: true }]), {
      scope: ['doc.open'],
    });
    try {
      await expect(session.form.validateValues()).rejects.toMatchObject({
        code: 'permission-denied',
        permission: 'doc.forms.read',
      });
    } finally {
      session.destroy();
    }
  });
});

describe('validateValues(), with the document’s scripts off', () => {
  it('checks a date and a time against their patterns, and nothing else', async () => {
    const bytes = await formWith([
      { name: 'who', required: true },
      { name: 'qty', actions: WHOLE_NUMBER, value: 'dozen' },
      { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' }, value: 'tomorrow' },
      { name: 'at', format: { kind: 'time', pattern: 'HH:MM' }, value: 'noon' },
      { name: 'on', format: { kind: 'date', pattern: 'dd/mm/yyyy' }, value: '05/03/2026' },
    ]);
    const session = await boot(bytes, { scripts: false });
    try {
      const { form, sent } = session;
      expect(said(await form.validateValues())).toEqual({
        valid: false,
        missing: ['who'],
        // The quantity's rule is a script, which doesn't run: only the formats are checked.
        invalid: [
          ['day', NO_DATE('day', 'dd/mm/yyyy')],
          ['at', NO_DATE('at', 'HH:MM')],
        ],
      });
      expect(sent).toEqual([]);
    } finally {
      session.destroy();
    }
  });

  it('gives a date the same answer as with the scripts on', async () => {
    const bytes = await formWith([
      { name: 'day', format: { kind: 'date', pattern: 'dd/mm/yyyy' }, value: 'tomorrow' },
      { name: 'on', format: { kind: 'date', pattern: 'mmm d, yyyy' }, value: 'March 5, 2026' },
    ]);
    const answers = [];
    for (const scripts of [true, false]) {
      const session = await boot(bytes, { scripts });
      try {
        answers.push(said(await session.form.validateValues()));
      } finally {
        session.destroy();
      }
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]!.invalid).toEqual([['day', NO_DATE('day', 'dd/mm/yyyy')]]);
  });

  it('gives a dropdown’s date the same answer too, though no dropdown’s keystroke script is run', async () => {
    const dropdown = {
      kind: 'combobox',
      edit: true,
      options: [{ label: '01/02/2026', value: '01/02/2026' }],
      format: { kind: 'date', pattern: 'dd/mm/yyyy' },
    };
    const bytes = await formWith([
      { ...dropdown, name: 'day', value: 'tomorrow' },
      { ...dropdown, name: 'picked', value: '01/02/2026' },
    ]);
    const answers = [];
    for (const scripts of [true, false]) {
      const session = await boot(bytes, { scripts });
      try {
        answers.push(said(await session.form.validateValues()));
      } finally {
        session.destroy();
      }
    }
    expect(answers[0]).toEqual(answers[1]);
    expect(answers[0]!.invalid).toEqual([['day', NO_DATE('day', 'dd/mm/yyyy')]]);
  });

  it('checks a date written while `validation` was `none`', async () => {
    const session = await boot(await formWith(ORDER), {
      scripts: false,
      config: { validation: 'none' },
    });
    try {
      const { form } = session;
      expect((await form.setValue(ref('day'), { value: 'tomorrow' })).status).toBe('applied');
      expect(said(await form.validateValues()).invalid).toEqual([
        ['day', NO_DATE('day', 'dd/mm/yyyy')],
      ]);
    } finally {
      session.destroy();
    }
  });
});

describe('validateConfirmed(): the same check, of the form the engine holds', () => {
  /** The order form with a signature field: a signing prepared on it makes the engine refuse changes. */
  const SIGNABLE = [...ORDER, { kind: 'signature', name: 'sig' }] as const;

  it('gives a settled form the answer validateValues() gives, with the form it read', async () => {
    const session = await boot(await formWith(SIGNABLE));
    try {
      const { form, sent } = session;
      await form.importValues({ qty: 'two', day: 'tomorrow' });
      const shown = form.getSnapshot();
      const before = sent.length;
      const resynced = vi.fn();
      form.onResynced(resynced);

      const confirmed = await form.validateConfirmed();
      expect(said(confirmed)).toEqual(said(await form.validateValues()));
      expect(said(confirmed)).toEqual({
        valid: false,
        missing: ['who'],
        invalid: [
          ['qty', NO_NUMBER('qty')],
          ['day', NO_DATE('day', 'dd/mm/yyyy')],
        ],
      });
      expect(confirmed.snapshot.fields.map((field) => field.name)).toEqual(
        shown!.fields.map((field) => field.name),
      );
      expect(confirmed.snapshot.fields.map((field) => field.name)).toContain('sig');
      // Nothing is written, and what the form shows is the object it was: no reload, no event.
      expect(sent).toHaveLength(before);
      expect(form.getSnapshot()).toBe(shown);
      expect(resynced).not.toHaveBeenCalled();
    } finally {
      session.destroy();
    }
  });

  it('is of the form the engine holds: a change the engine refuses is no part of it', async () => {
    const session = await boot(await formWith(SIGNABLE));
    try {
      const { form, doc } = session;
      await form.setValue(ref('who'), { value: 'Dana Smith' });
      expect(said(await form.validateConfirmed())).toEqual({
        valid: true,
        missing: [],
        invalid: [],
      });
      // With a signing prepared the engine takes no change. The name is cleared all the same:
      // the form shows it empty until the engine has answered.
      const prepared = await doc.signatures.prepare({ field: ref('sig') });
      const clearing = form.setValue(ref('who'), { value: '' });
      const confirmed = await form.validateConfirmed();
      expect(said(confirmed)).toEqual({ valid: true, missing: [], invalid: [] });
      const who = confirmed.snapshot.fields.find((field) => field.name === 'who')!;
      expect('value' in who && who.value).toBe('Dana Smith');
      await expect(clearing).rejects.toMatchObject({ code: 'conflict' });

      // Once it is cancelled the engine takes the change, and the check is of that form.
      await doc.signatures.cancel(prepared.signingId);
      expect((await form.setValue(ref('who'), { value: '' })).status).toBe('applied');
      expect(said(await form.validateConfirmed()).missing).toEqual(['who']);
    } finally {
      session.destroy();
    }
  });

  it('runs the rules with the document’s scripts off too: a date against its pattern', async () => {
    const session = await boot(await formWith(SIGNABLE), {
      scripts: false,
      config: { validation: 'none' },
    });
    try {
      const { form } = session;
      await form.setValue(ref('who'), { value: 'Dana Smith' });
      await form.setValue(ref('day'), { value: 'tomorrow' });
      expect(said(await form.validateConfirmed())).toEqual({
        valid: false,
        missing: [],
        invalid: [['day', NO_DATE('day', 'dd/mm/yyyy')]],
      });
    } finally {
      session.destroy();
    }
  });

  it('is cancelled by its signal, and rejects for a session that may not read the form', async () => {
    const bytes = await formWith(SIGNABLE);
    const session = await boot(bytes);
    try {
      const stop = new AbortController();
      stop.abort();
      await expect(session.form.validateConfirmed({ signal: stop.signal })).rejects.toMatchObject({
        code: 'operation-cancelled',
      });
    } finally {
      session.destroy();
    }
    const blind = await boot(bytes, { scope: ['doc.open'], readFails: () => false });
    try {
      await expect(blind.form.validateConfirmed()).rejects.toMatchObject({
        code: 'permission-denied',
      });
    } finally {
      blind.destroy();
    }
  });
});
