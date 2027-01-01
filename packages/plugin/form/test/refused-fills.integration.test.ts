/**
 * A fill the engine refuses, or takes only in parts, on a real engine: a newer edit of a field
 * always stays, what the user typed is sent again only when the engine said no to it, and a fill
 * of more ops than the engine takes in one change goes as several.
 */
import { createKernel, type DocumentHandle, type Engine } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import { createLocalEngine } from '@embedpdf/engine';
import { CHANGE_FIXTURE_PDF, pdfOf } from '@embedpdf/engine-core/conformance';
import {
  EngineError,
  EngineErrorCode,
  type Change,
  type ChangeOp,
  type FormFieldRef,
} from '@embedpdf/engine-core/runtime';
import { actionsPlugin } from '@embedpdf/plugin-actions';
import { historyPlugin, HistoryToken } from '@embedpdf/plugin-history';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';

import { gated, formBytes, type HeldChange } from './helpers/fill-form';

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
const calculate = (script: string) => ({ calculate: js(script) });
const locked = () => new EngineError(EngineErrorCode.ProtectedDocument, 'locked a moment ago');
const TWO_DECIMALS = js("AFNumber_Format(2, 1, 0, 0, '', true);");

/** A file with these text fields, ten in a row. */
async function formWith(fields: readonly Record<string, unknown>[]): Promise<Uint8Array> {
  const doc = await engine.open(
    { kind: 'bytes', id: `author-${Math.random()}`, bytes: CHANGE_FIXTURE_PDF.slice() },
    { scope: ['*'] },
  );
  const page = (await doc.pages.list()).pages[0]!.ref;
  for (const [index, field] of fields.entries()) {
    const rect = { x: 20 + (index % 10) * 50, y: 20 + Math.floor(index / 10) * 24 };
    await doc.forms.create({
      kind: 'text',
      widgets: [{ page, rect: { ...rect, width: 45, height: 20 } }],
      ...field,
    } as never);
  }
  const bytes = await doc.download();
  await doc.close();
  return bytes;
}

interface Answers {
  readonly scope?: readonly string[];
  /** Why the engine refuses a change that writes these, by field name; `null` when it takes it. */
  readonly refuses?: (writes: readonly string[]) => Error | null;
  /** The most ops the engine takes in one change. */
  readonly maxChangeOps?: number;
}

/** The form in a viewer, over an engine that answers in order, and only while it isn't paused. */
async function open(
  bytes: Uint8Array,
  { scope = ['*'], refuses = () => null, maxChangeOps }: Answers = {},
) {
  let doc!: DocumentHandle;
  const names = new Map<number, string>();
  /** What each change wrote, as `amount=10`, `amount~10.00` (its text) or `reset`. */
  const sent: string[][] = [];
  let pause: Promise<void> = Promise.resolve();
  let resume = (): void => {};
  let last: Promise<unknown> = Promise.resolve();

  const writeOf = (op: ChangeOp): string => {
    if (op.type === 'forms.reset') return 'reset';
    const field = (op as { field: { objectNumber: number } }).field;
    const name = names.get(field.objectNumber) ?? '?';
    if (op.type === 'forms.setValue') return `${name}=${(op.value as { value: string }).value}`;
    return op.type === 'forms.setAppearanceText' ? `${name}~${op.text}` : `${name}!${op.type}`;
  };
  const apply = (target: DocumentHandle, change: Change, options: unknown) => {
    const writes = 'ops' in change ? change.ops.map(writeOf) : [`undo`];
    sent.push(writes);
    const answer = last.then(async () => {
      await pause;
      const tooMany = 'ops' in change && maxChangeOps && change.ops.length > maxChangeOps;
      const refusal = tooMany
        ? new EngineError(EngineErrorCode.PayloadTooLarge, 'too many ops')
        : refuses(writes);
      if (refusal) throw refusal;
      return target.apply(change, options as never);
    });
    last = answer.catch(() => undefined);
    return answer;
  };
  const wrap = (handle: DocumentHandle): DocumentHandle =>
    new Proxy(handle, {
      get(target, prop) {
        if (prop === 'apply') {
          return (change: Change, options: unknown) => apply(target, change, options);
        }
        if (prop === 'maxChangeOps') return maxChangeOps;
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === 'with' && typeof value === 'function') {
          return (...args: unknown[]) => wrap(value.apply(target, args) as DocumentHandle);
        }
        return typeof value === 'function' ? value.bind(target) : value;
      },
    });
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
  await kernel.documents.open({ kind: 'bytes', id: `refused-${Math.random()}`, bytes }, {
    scope: [...scope],
    identity: { userId: 'bob', displayName: 'Bob' },
  } as never);
  for (const field of (await doc.forms.list()).fields) {
    if (field.ref.kind === 'objectNumber') names.set(field.ref.objectNumber, field.name);
  }
  const form = kernel.capability(FormToken);
  await form.refresh();
  const history = kernel.capability(HistoryToken);

  return {
    kernel,
    form,
    history,
    sent,
    /** The engine answers nothing until `answer()`. */
    hold: () => {
      pause = new Promise((resolve) => (resume = resolve));
    },
    /** Once `count` changes were sent, the engine answers them all, and those they lead to. */
    answer: async (count: number) => {
      await vi.waitFor(() => expect(sent.length).toBeGreaterThanOrEqual(count));
      resume();
    },
    /** What the engine holds, once it has answered every change and nothing more is sent. */
    held: async (...fields: string[]) => {
      let quiet = 0;
      for (let seen = sent.length; quiet < 3; seen = sent.length) {
        await last;
        await new Promise((resolve) => setTimeout(resolve, 15));
        quiet = sent.length === seen ? quiet + 1 : 0;
      }
      const list = (await doc.forms.list()).fields;
      return fields.map((name) => {
        const field = list.find((each) => each.name === name)!;
        return 'value' in field ? field.value : null;
      });
    },
  };
}

const writes = (name: string) => (ops: readonly string[]) =>
  ops.some((op) => op.startsWith(`${name}=`)) ? locked() : null;

describe('a fill refused while newer edits wait', () => {
  it('leaves the newer edit of the field as it is', async () => {
    let refusals = 1;
    const { kernel, form, hold, answer, held } = await open(
      await formWith([
        { name: 'amount' },
        { name: 'total', actions: calculate("event.value = this.getField('amount').value * 2;") },
      ]),
      { refuses: (ops) => (ops.includes('total=20') && refusals-- > 0 ? locked() : null) },
    );
    try {
      hold();
      const older = form.setValue(ref('amount'), { value: '10' });
      await vi.waitFor(() => expect(form.getValue(ref('total'))).toEqual({ value: '20' }));
      const newer = form.setValue(ref('amount'), { value: '20' });
      await answer(2);
      expect((await newer).status).toBe('applied');
      // Its value was typed over before the engine refused it: nothing of it is left to write.
      expect((await older).status).toBe('unchanged');
      expect(await held('amount', 'total')).toEqual(['20', '40']);
    } finally {
      await kernel.destroy();
    }
  });

  it('leaves it when the newer edit changes nothing the engine refuses', async () => {
    const { kernel, form, hold, answer, held } = await open(
      await formWith([
        { name: 'amount' },
        {
          name: 'total',
          actions: calculate("event.value = Math.min(10, this.getField('amount').value);"),
        },
      ]),
      { refuses: writes('total') },
    );
    try {
      hold();
      const older = form.setValue(ref('amount'), { value: '10' });
      await vi.waitFor(() => expect(form.getValue(ref('total'))).toEqual({ value: '10' }));
      const newer = form.setValue(ref('amount'), { value: '20' });
      await answer(2);
      await Promise.all([older, newer]);
      expect(await held('amount', 'total')).toEqual(['20', '']);
      expect(form.getValue(ref('amount'))).toEqual({ value: '20' });
    } finally {
      await kernel.destroy();
    }
  });

  it('writes the fields of a batch that no newer edit wrote', async () => {
    const { kernel, form, hold, answer, held } = await open(
      await formWith([
        { name: 'a' },
        { name: 'b' },
        { name: 'total', actions: calculate("event.value = 'sum';") },
      ]),
      { refuses: writes('total') },
    );
    try {
      hold();
      const batch = form.importValues({ a: '1', b: '2' });
      await vi.waitFor(() => expect(form.getValue(ref('total'))).toEqual({ value: 'sum' }));
      const newer = form.setValue(ref('a'), { value: '9' });
      await answer(2);
      await newer;
      expect((await batch).failed).toEqual([]);
      expect(await held('a', 'b')).toEqual(['9', '2']);
    } finally {
      await kernel.destroy();
    }
  });

  it('leaves it when the newer edit is answered first, as two answers that come together may be', async () => {
    const waiting: HeldChange[] = [];
    let doc!: DocumentHandle;
    const kernel = createKernel({
      engine: gated(engine, waiting, (opened) => (doc = opened)),
      plugins: [
        interactionPlugin(),
        historyPlugin(),
        actionsPlugin({ javascript: { enabled: true, sandboxFactory: createQuickJsSandbox } }),
        formPlugin(),
      ],
    });
    const bytes = await formBytes(engine);
    await kernel.documents.open({ kind: 'bytes', id: 'together', bytes }, { scope: ['*'] });
    const form = kernel.capability(FormToken);
    try {
      await form.refresh();
      const older = form.setValue(ref('a'), { value: '10' });
      await vi.waitFor(() => expect(waiting).toHaveLength(1));
      const newer = form.setValue(ref('a'), { value: '20' });
      await vi.waitFor(() => expect(waiting).toHaveLength(2));
      const [first, second] = waiting.splice(0);
      await doc.apply(second!.change, second!.options as never).then(second!.resolve);
      await newer;
      first!.reject(locked());
      // Nothing of it goes again, and the calculations find nothing to write.
      await new Promise((resolve) => setTimeout(resolve, 50));
      expect(waiting).toHaveLength(0);
      expect((await older).status).toBe('unchanged');
      expect(form.getValue(ref('a'))).toEqual({ value: '20' });
    } finally {
      await kernel.destroy();
    }
  });

  it("doesn't bring back what the user took back", async () => {
    const { kernel, form, history, hold, answer, held } = await open(
      await formWith([
        { name: 'amount' },
        { name: 'total', actions: calculate("event.value = 'x';") },
      ]),
      { refuses: writes('total') },
    );
    try {
      hold();
      const typed = form.setValue(ref('amount'), { value: '10' });
      await vi.waitFor(() => expect(form.getValue(ref('total'))).toEqual({ value: 'x' }));
      history.undo();
      expect(form.getValue(ref('amount'))).not.toEqual({ value: '10' });
      await answer(2);
      await typed;
      expect(await held('amount')).toEqual(['']);
    } finally {
      await kernel.destroy();
    }
  });
});

describe('what is sent again', () => {
  const amountAndTotal = () =>
    formWith([
      { name: 'amount', actions: { format: TWO_DECIMALS } },
      { name: 'total', actions: calculate("event.value = this.getField('amount').value * 2;") },
    ]);

  it('is nothing when a gateway gave up waiting for the answer', async () => {
    const { kernel, form, sent, held } = await open(await amountAndTotal(), {
      refuses: () => new EngineError(EngineErrorCode.Unknown, 'HTTP 504'),
    });
    try {
      await expect(form.setValue(ref('amount'), { value: '10' })).rejects.toThrow('HTTP 504');
      await held();
      expect(sent.filter((ops) => ops.includes('amount=10'))).toHaveLength(1);
    } finally {
      await kernel.destroy();
    }
  });

  it("is the value with its text first, then without it, when it's the text that is refused", async () => {
    const { kernel, form, sent, held, history } = await open(await amountAndTotal(), {
      refuses: (ops) =>
        ops.some((op) => op.startsWith('amount~') || op.startsWith('total='))
          ? new EngineError(EngineErrorCode.InvalidArg, 'refused')
          : null,
    });
    try {
      expect((await form.setValue(ref('amount'), { value: '10' })).status).toBe('applied');
      expect(await held('amount')).toEqual(['10']);
      expect(sent.slice(0, 3)).toContainEqual(['amount=10', 'amount~10.00']);
      expect(sent).toContainEqual(['amount=10']);
      history.undo();
      expect(await held('amount')).toEqual(['']);
      expect(history.canUndo()).toBe(false);
    } finally {
      await kernel.destroy();
    }
  });
});

describe('a form whose file names no font to draw its fields with', () => {
  /** An amount and its total, formatted, as some tools write them: without a default appearance. */
  const bytes = pdfOf([
    '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R] /CO [5 0 R] >> >>',
    '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
    '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 300 300] /Annots [4 0 R 5 0 R] >>',
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (amount) /Rect [20 20 120 40] /F 4 /P 3 0 R ' +
      '/AA << /F 6 0 R >> >>',
    '<< /Type /Annot /Subtype /Widget /FT /Tx /T (total) /Rect [20 60 120 80] /F 4 /P 3 0 R ' +
      '/AA << /F 6 0 R /C 7 0 R >> >>',
    "<< /S /JavaScript /JS (AFNumber_Format\\(2, 1, 0, 0, '', true\\);) >>",
    "<< /S /JavaScript /JS (event.value = this.getField\\('amount'\\).value * 2;) >>",
  ]);

  it('takes what the user types, and adds it up', async () => {
    const { kernel, form, sent, held } = await open(bytes);
    try {
      expect((await form.setValue(ref('amount'), { value: '10' })).status).toBe('applied');
      expect(await held('amount', 'total')).toEqual(['10', '20']);
      expect(sent).toEqual([['amount=10', 'total=20', 'amount~10.00', 'total~20.00']]);
    } finally {
      await kernel.destroy();
    }
  });
});

describe('a fill of more ops than the engine takes in one change', () => {
  const MAX = 4;
  const totals = (count: number, more: Record<string, unknown> = {}) =>
    Array.from({ length: count }, (_, index) => ({
      name: `total${index}`,
      actions: {
        calculate: js("event.value = this.getField('amount').value * 2;"),
        format: TWO_DECIMALS,
      },
      ...more,
    }));
  const allTotals = Array.from({ length: 5 }, (_, index) => `total${index}`);

  it('goes as several changes, the typed value in the first, and is one step to undo', async () => {
    const { kernel, form, history, sent, held } = await open(
      // The amount is the last field of the form, after every total.
      await formWith([...totals(5), { name: 'amount', actions: { format: TWO_DECIMALS } }]),
      { maxChangeOps: MAX },
    );
    try {
      expect((await form.setValue(ref('amount'), { value: '10' })).status).toBe('applied');
      expect(await held('amount', ...allTotals)).toEqual(['10', '20', '20', '20', '20', '20']);
      expect(sent.map((ops) => ops.length)).toEqual([4, 4, 4]);
      expect(sent[0]!.slice(0, 2)).toEqual(['amount=10', 'amount~10.00']);

      history.undo();
      expect(form.getValue(ref('amount'))).not.toEqual({ value: '10' });
      expect(await held('amount', ...allTotals)).toEqual(['', '', '', '', '', '']);
      expect(history.canUndo()).toBe(false);
      history.redo();
      expect(await held('amount', ...allTotals)).toEqual(['10', '20', '20', '20', '20', '20']);
    } finally {
      await kernel.destroy();
    }
  });

  it('is one change where the engine takes any number', async () => {
    const { kernel, form, sent, held } = await open(
      await formWith([{ name: 'amount' }, ...totals(5)]),
    );
    try {
      await form.setValue(ref('amount'), { value: '10' });
      await held();
      expect(sent.map((ops) => ops.length)).toEqual([11]);
    } finally {
      await kernel.destroy();
    }
  });

  it("keeps the typed value when the engine didn't say how many it takes", async () => {
    const bytes = await formWith([{ name: 'amount' }, ...totals(5)]);
    const { kernel, form, held } = await open(bytes, {
      refuses: (ops) =>
        ops.length > MAX ? new EngineError(EngineErrorCode.PayloadTooLarge, 'too many') : null,
    });
    try {
      expect((await form.setValue(ref('amount'), { value: '10' })).status).toBe('applied');
      expect(await held('amount')).toEqual(['10']);
    } finally {
      await kernel.destroy();
    }
  });

  it('says which values of a batch the engine refused, and writes the others', async () => {
    const names = Array.from({ length: 6 }, (_, index) => `f${index}`);
    const { kernel, form, held } = await open(
      await formWith([
        ...names.map((name) => ({ name })),
        {
          name: 'total',
          actions: calculate(`AFSimple_Calculate('SUM', ${JSON.stringify(names)});`),
        },
      ]),
      { maxChangeOps: MAX, refuses: writes('f1') },
    );
    try {
      const result = await form.importValues(Object.fromEntries(names.map((name) => [name, '1'])));
      expect(result.failed.map(({ ref: name }) => name)).toEqual(['f0', 'f1', 'f2', 'f3']);
      expect(result.failed[0]!.error.code).toBe('permission-denied');
      expect(result.applied).toEqual(['f4', 'f5'].map((name) => form.get(ref(name))!.ref));
      // The total adds up what was written, not what was asked for.
      expect(await held(...names, 'total')).toEqual(['', '', '', '', '1', '1', '2']);
    } finally {
      await kernel.destroy();
    }
  });

  it("writes totals the user may not fill in, each part beside a fill of the user's own", async () => {
    const { kernel, form, history, held } = await open(
      await formWith([
        ...totals(5, { groupId: 'alice' }),
        { name: 'amount', groupId: 'bob', actions: { format: TWO_DECIMALS } },
      ]),
      {
        maxChangeOps: MAX,
        scope: ['doc.open', 'doc.render', 'doc.forms.read', 'fields:fill:group=bob'],
      },
    );
    try {
      expect((await form.setValue(ref('amount'), { value: '10' })).status).toBe('applied');
      expect(await held('amount', ...allTotals)).toEqual(['10', '20', '20', '20', '20', '20']);
      history.undo();
      expect(await held('amount', ...allTotals)).toEqual(['', '', '', '', '', '']);
    } finally {
      await kernel.destroy();
    }
  });
});
