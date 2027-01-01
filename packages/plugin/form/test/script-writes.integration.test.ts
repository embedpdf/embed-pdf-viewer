/**
 * What the form's scripts write beside what the user typed, on a real engine: a change is written
 * whole or not at all, so a script's write the form can't take is left out of it and reported,
 * and what the user typed is written with the rest.
 */
import { createKernel, type DocumentHandle, type Engine } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import { CHANGE_FIXTURE_PDF } from '@embedpdf/engine-core/conformance';
import {
  EngineError,
  EngineErrorCode,
  type Change,
  type ChangeOp,
  type FormFieldRef,
} from '@embedpdf/engine-core/runtime';
import {
  actionsPlugin,
  ActionsToken,
  type ScriptDiagnosticReportedEvent,
} from '@embedpdf/plugin-actions';
import { historyPlugin, HistoryToken } from '@embedpdf/plugin-history';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { formPlugin } from '../src/form.plugin';
import { FormToken } from '../src/host-contract';

let engine: Engine;
beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
});
afterAll(async () => {
  await engine.destroy();
});

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });
const js = (script: string) => ({ type: 'javascript' as const, script });
const SEE = ['doc.open', 'doc.render', 'doc.forms.read'];
/** A signature's bytes: the engine stores them and judges nothing by them. */
const PLACEHOLDER_CMS = new Uint8Array([0x30, 0x06, 0x02, 0x01, 0x01, 0x02, 0x01, 0x02]);

/** A file with these fields, each lower on the page, holding its `value`, as `author` leaves it. */
async function formWith(
  fields: readonly Record<string, unknown>[],
  author: (doc: DocumentHandle) => Promise<unknown> = async () => undefined,
): Promise<Uint8Array> {
  const doc = await engine.open(
    { kind: 'bytes', id: `author-${Math.random()}`, bytes: CHANGE_FIXTURE_PDF.slice() },
    { scope: ['*'] },
  );
  const page = (await doc.pages.list()).pages[0]!.ref;
  for (const [index, { value, ...field }] of fields.entries()) {
    await doc.forms.create({
      kind: 'text',
      widgets: [{ page, rect: { x: 40, y: 40 + index * 30, width: 160, height: 24 } }],
      ...field,
    } as never);
    if (typeof value === 'string') {
      await doc.forms.setValue(ref(String(field.name)), { value });
    }
  }
  await author(doc);
  const bytes = await doc.download();
  await doc.close();
  return bytes;
}

async function boot(
  bytes: Uint8Array,
  scope: readonly string[] = ['*'],
  /** Why the engine refuses a change, when it does. */
  refuses: (ops: readonly ChangeOp[]) => Error | null = () => null,
) {
  const wrap = (doc: DocumentHandle): DocumentHandle =>
    new Proxy(doc, {
      get(target, prop) {
        if (prop === 'apply') {
          return (change: Change, options: unknown) => {
            const refusal = 'ops' in change ? refuses(change.ops) : null;
            return refusal ? Promise.reject(refusal) : target.apply(change, options as never);
          };
        }
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === 'with' && typeof value === 'function') {
          return (...args: unknown[]) => wrap(value.apply(target, args) as DocumentHandle);
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
  let doc!: DocumentHandle;
  const kernel = createKernel({
    engine: new Proxy(engine, {
      get(target, prop) {
        if (prop === 'open') {
          return async (...args: Parameters<Engine['open']>) =>
            wrap((doc = await target.open(...args)));
        }
        const value = Reflect.get(target, prop, target) as unknown;
        return typeof value === 'function' ? value.bind(target) : value;
      },
    }),
    plugins: [
      interactionPlugin(),
      historyPlugin(),
      actionsPlugin({
        javascript: { enabled: true, sandboxFactory: () => createQuickJsSandbox() },
      }),
      formPlugin(),
    ],
  });
  await kernel.documents.open({ kind: 'bytes', id: `writes-${Math.random()}`, bytes }, {
    scope: [...scope],
    identity: { userId: 'bob', displayName: 'Bob' },
  } as never);
  const form = kernel.capability(FormToken);
  await form.refresh();
  const diagnostics: ScriptDiagnosticReportedEvent[] = [];
  kernel
    .capability(ActionsToken)
    .onScriptDiagnosticReported((diagnostic) => void diagnostics.push(diagnostic));
  /** What the engine holds, once every change is answered. */
  const held = async (...names: string[]) => {
    await vi.waitFor(() => expect(form.getSnapshot()).toBeTruthy());
    const { fields } = await doc.forms.list();
    return names.map((name) => {
      const field = fields.find((each) => each.name === name)!;
      return 'value' in field ? field.value : null;
    });
  };
  return { kernel, form, held, diagnostics, history: kernel.capability(HistoryToken) };
}

describe("what the form's scripts write beside what the user typed", () => {
  it("leaves out a write to another signer's field, and says so", async () => {
    const bytes = await formWith([
      { name: 'bob', groupId: 'bob' },
      { name: 'price' },
      {
        name: 'total',
        actions: {
          calculate: js(
            `this.getField('price').value = '1 euro';
             event.value = 'for ' + this.getField('bob').value;`,
          ),
        },
      },
    ]);
    const { kernel, form, held, diagnostics } = await boot(bytes, [
      ...SEE,
      'fields:fill:group=bob',
    ]);
    try {
      expect((await form.setValue(ref('bob'), { value: 'ten' })).status).toBe('applied');
      expect(await held('bob', 'price', 'total')).toEqual(['ten', '', 'for ten']);
      expect(diagnostics).toEqual([
        {
          code: 'field-write-refused',
          message: "a script can't write to 'price': the session may not fill it in",
          field: form.get(ref('price'))!.ref,
        },
      ]);
    } finally {
      await kernel.destroy();
    }
  });

  it('leaves a signed total as it was signed, and adds up the others from what it holds', async () => {
    const sum = (...names: string[]) => js(`AFSimple_Calculate('SUM', ${JSON.stringify(names)});`);
    const bytes = await formWith(
      [
        { name: 'amount', value: '1' },
        { name: 'tax', value: '2' },
        { name: 'subtotal', value: '1', actions: { calculate: sum('amount') } },
        { name: 'total', actions: { calculate: sum('subtotal', 'tax') } },
        { kind: 'signature', name: 'alice' },
      ],
      async (doc) => {
        const prepared = await doc.signatures.prepare({
          field: ref('alice'),
          lock: { action: 'include', fields: ['subtotal'] },
        });
        await doc.signatures.complete({
          signingId: prepared.signingId,
          cms: PLACEHOLDER_CMS,
          expectedVersion: prepared.expectedVersion,
        });
      },
    );
    const { kernel, form, held, diagnostics } = await boot(bytes);
    try {
      expect(form.get(ref('subtotal'))!.lockedBy).not.toBeNull();
      expect((await form.setValue(ref('amount'), { value: '50' })).status).toBe('applied');
      // 3, and not the 52 of a subtotal nobody signed.
      expect(await held('amount', 'subtotal', 'total')).toEqual(['50', '1', '3']);
      expect(diagnostics).toEqual([
        {
          code: 'field-write-refused',
          message: "a script can't write to 'subtotal': a signature locked it",
          field: form.get(ref('subtotal'))!.ref,
        },
      ]);
    } finally {
      await kernel.destroy();
    }
  });

  it("keeps a dropdown's choice when a script gives it an option it doesn't have", async () => {
    const options = [
      { label: 'Small', value: 's' },
      { label: 'Large', value: 'l' },
    ];
    const bytes = await formWith([
      { name: 'people', actions: { validate: js(`this.getField('size').value = 'xxl';`) } },
      { kind: 'combobox', name: 'size', options, value: 's' },
      {
        kind: 'combobox',
        name: 'own',
        options,
        value: 's',
        actions: { validate: js(`event.value = 'xxl';`) },
      },
    ]);
    const { kernel, form, held, diagnostics } = await boot(bytes);
    try {
      expect((await form.setValue(ref('people'), { value: '40' })).status).toBe('applied');
      expect(await held('people', 'size')).toEqual(['40', 's']);
      // The user's own choice, which its validate script would make one it can't hold.
      expect((await form.setValue(ref('own'), { value: 'l' })).status).toBe('applied');
      expect(await held('own')).toEqual(['l']);
      expect(diagnostics.map(({ code, field }) => ({ code, field }))).toEqual([
        { code: 'invalid-field-value', field: form.get(ref('size'))!.ref },
        { code: 'invalid-field-value', field: form.get(ref('own'))!.ref },
      ]);
    } finally {
      await kernel.destroy();
    }
  });

  it('resets the fields a script may reset, and no others', async () => {
    const bytes = await formWith([
      { name: 'bob', groupId: 'bob', actions: { validate: js(`this.resetForm();`) } },
      { name: 'bob_note', groupId: 'bob', value: 'old' },
      { name: 'alice', groupId: 'alice', value: 'hers' },
    ]);
    const { kernel, form, held } = await boot(bytes, [...SEE, 'fields:fill:group=bob']);
    try {
      expect((await form.setValue(ref('bob'), { value: 'ten' })).status).toBe('applied');
      expect(await held('bob', 'bob_note', 'alice')).toEqual(['ten', '', 'hers']);
    } finally {
      await kernel.destroy();
    }
  });

  it('writes what a batch fills in, whatever the calculations may not', async () => {
    const bytes = await formWith([
      { name: 'a', groupId: 'bob' },
      { name: 'b', groupId: 'bob' },
      { name: 'theirs' },
      {
        name: 'total',
        actions: {
          calculate: js(
            `this.getField('theirs').value = 'x'; AFSimple_Calculate('SUM', ['a', 'b']);`,
          ),
        },
      },
    ]);
    const { kernel, form, held } = await boot(bytes, [...SEE, 'fields:fill:group=bob']);
    try {
      const result = await form.setValues([
        { ref: ref('a'), value: { value: '1234,5' } },
        { ref: ref('b'), value: { value: '1' } },
      ]);
      expect(result.failed).toEqual([]);
      expect(await held('a', 'b', 'theirs', 'total')).toEqual(['1234,5', '1', '', '1235.5']);
    } finally {
      await kernel.destroy();
    }
  });
});

describe("a change the engine refuses for what the form's scripts wrote", () => {
  const withTotal = () =>
    formWith([
      { name: 'amount', actions: { keystroke: js(`AFNumber_Keystroke(2, 0, 0, 0, '', true);`) } },
      {
        name: 'total',
        actions: { calculate: js(`event.value = this.getField('amount').value * 2;`) },
      },
    ]);
  const writes = (ops: readonly ChangeOp[], objectNumber: number | undefined): boolean =>
    ops.some(
      (op) =>
        op.type === 'forms.setValue' &&
        op.field.kind === 'objectNumber' &&
        op.field.objectNumber === objectNumber,
    );

  it('keeps what the user typed, as one step to undo', async () => {
    let total: number | undefined;
    const { kernel, form, held, diagnostics, history } = await boot(
      await withTotal(),
      ['*'],
      (ops) =>
        writes(ops, total)
          ? new EngineError(EngineErrorCode.ProtectedDocument, 'locked a moment ago')
          : null,
    );
    try {
      const { ref: totalRef } = form.get(ref('total'))!;
      total = totalRef.kind === 'objectNumber' ? totalRef.objectNumber : undefined;
      expect((await form.setValue(ref('amount'), { value: '1,234.50' })).status).toBe('applied');
      expect(await held('amount', 'total')).toEqual(['1234.50', '']);
      expect(form.getValue(ref('amount'))).toEqual({ value: '1234.50' });
      expect(diagnostics).toContainEqual({
        code: 'field-write-refused',
        message: expect.stringContaining('locked a moment ago'),
      });
      await history.undo();
      await vi.waitFor(async () => expect(await held('amount')).toEqual(['']));
      expect(history.canUndo()).toBe(false);
    } finally {
      await kernel.destroy();
    }
  });

  it("says a refusal of the user's own value to the caller", async () => {
    const { kernel, form, held } = await boot(
      await withTotal(),
      ['*'],
      () => new EngineError(EngineErrorCode.ProtectedDocument, 'nothing may change'),
    );
    try {
      await expect(form.setValue(ref('amount'), { value: '5' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
      expect(await held('amount')).toEqual(['']);
    } finally {
      await kernel.destroy();
    }
  });

  it("doesn't send anything again when no answer came", async () => {
    const sent: number[] = [];
    const { kernel, form } = await boot(await withTotal(), ['*'], (ops) => {
      sent.push(ops.length);
      return new EngineError(EngineErrorCode.Network, 'offline');
    });
    try {
      await expect(form.setValue(ref('amount'), { value: '5' })).rejects.toMatchObject({
        message: 'offline',
      });
      // The fill, and the calculations again against what is left: nothing of the fill alone.
      expect(sent.filter((count) => count === 1)).toHaveLength(0);
    } finally {
      await kernel.destroy();
    }
  });
});
