import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

import type { DocumentMeta } from '@embedpdf/core';
import {
  DEFAULT_SCRIPT_BUDGET,
  PRELUDE_SOURCE,
  type AcroJsVmGlobal,
  type ScriptBudget,
  type ScriptInput,
  type ScriptOutput,
} from '@embedpdf/core-acrojs';
import type { ScriptSandbox } from '@embedpdf/core-js-sandbox';
import {
  formWidget,
  toPageRef,
  type DocumentHandle,
  type ChangeOp,
  type FormField,
  type FormSnapshot,
  type PageLayout,
  type PdfActionTree,
} from '@embedpdf/engine-core/runtime';

import { engineScripts } from './helpers/engine-scripts';
import { standaloneRealm } from './helpers/standalone-realm';

const ref = (fieldObjectNumber: number) => ({
  kind: 'objectNumber' as const,
  objectNumber: fieldObjectNumber,
});

const action = (script: string): PdfActionTree => ({
  root: { type: 'javascript', subtype: 'JavaScript', script, next: [] },
  incomplete: false,
  warnings: [],
});

const text = (
  fieldObjectNumber: number,
  name: string,
  value: string,
  actions?: FormField['actions'],
): FormField => ({
  ref: ref(fieldObjectNumber),
  name,
  kind: 'text',
  origin: 'acroform',
  readOnly: false,
  required: false,
  noExport: false,
  alternateName: null,
  mappingName: null,
  groupId: null,
  assignment: { kind: 'unassigned' },
  lockedBy: null,
  purpose: null,
  placeholder: null,
  createdBy: null,
  createdAt: null,
  filledBy: null,
  filledByName: null,
  filledAt: null,
  importedBy: null,
  valueEntry: { kind: 'scalar', value },
  defaultValueEntry: { kind: 'scalar', value: '' },
  value,
  defaultValue: '',
  maxLength: null,
  multiline: false,
  password: false,
  comb: false,
  format: null,
  widgets: [formWidget(fieldObjectNumber, toPageRef(10))],
  ...(actions ? { actions } : {}),
});

class NodeSandbox implements ScriptSandbox {
  private readonly vm: AcroJsVmGlobal;
  destroyed = false;

  constructor() {
    const context = createContext({});
    runInContext(PRELUDE_SOURCE, context);
    this.vm = context as unknown as AcroJsVmGlobal;
  }

  boot(sources: string[], input: ScriptInput, budget?: ScriptBudget): ScriptOutput {
    return this.plain(this.vm.__acrojsBoot(sources, input, budget));
  }

  run(source: string, input: ScriptInput, budget?: ScriptBudget): ScriptOutput {
    return this.plain(this.vm.__acrojsRun(source, input, budget));
  }

  destroy(): void {
    this.destroyed = true;
  }

  protected plain(output: ScriptOutput): ScriptOutput {
    return JSON.parse(JSON.stringify(output));
  }
}

/** A sandbox where a script with `loop()` in it runs into its time limit. */
class LimitedSandbox extends NodeSandbox {
  /** The programs that were run, in order. */
  readonly ran: string[] = [];
  override run(source: string, input: ScriptInput, budget?: ScriptBudget): ScriptOutput {
    this.ran.push(source);
    if (!source.includes('loop()')) return super.run(source, input, budget);
    return {
      event: {
        rc: false,
        value: input.event.value ?? null,
        change: '',
        selStart: 0,
        selEnd: 0,
      },
      formEffects: [],
      annotEffects: [],
      uiEffects: [],
      diagnostics: [],
      error: { kind: 'budget', message: 'out of time' },
    };
  }
}

const documentMeta = (): DocumentMeta => ({
  id: 'form-doc',
  instanceId: 'form-doc',
  name: 'proposal.pdf',
  pageCount: 1,
  // Only the page's identity matters to the scripting controller.
  pages: [{ ref: toPageRef(10) } as PageLayout],
  pagesSequence: 0,
  hasUnsavedChanges: false,
  renderPolicy: { kind: 'continuous' },
  pageLabels: [],
  pendingPages: new Map(),
});

function harness(
  snapshot: FormSnapshot,
  /** `null` for the sandbox the viewer runs. */
  sandbox: ScriptSandbox | null = new NodeSandbox(),
  { budget, nameTree }: { budget?: ScriptBudget; nameTree?: string } = {},
) {
  const batches: ChangeOp[][] = [];
  const apply = vi.fn(async ({ ops }: { ops: ChangeOp[] }) => {
    batches.push(ops);
    return { items: [], meta: { undoable: true } as never };
  });
  const doc = {
    id: 'form-doc',
    apply,
    forms: { list: async () => snapshot },
    actions: {
      get: async () => ({
        nameTreeScripts: nameTree ? [{ name: 'open', action: action(nameTree) }] : [],
        openAction: null,
      }),
    },
    security: {
      identity: { userId: 'alex', displayName: 'Alex Morgan', organization: 'EmbedPDF' },
    },
  } as unknown as DocumentHandle;
  const realm = standaloneRealm(doc, documentMeta, {
    now: () => Date.UTC(2026, 6, 15, 9, 30, 0),
    utcOffsetMinutes: () => 180,
    randomSeed: () => 7,
    ...(sandbox ? { sandboxFactory: vi.fn(async () => sandbox) } : {}),
    ...(budget ? { budget } : {}),
  });
  const controller = engineScripts({
    doc,
    document: documentMeta,
    transaction: realm.transaction,
    budget: realm.budget,
  });
  return { controller, batches, snapshot };
}

describe('script fault ladder', () => {
  it('a throwing keystroke script keeps the typed value and diagnoses', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [text(2, 'amount', '', { keystroke: action(`definitelyNotInstalled();`) })],
      calculationOrder: [],
    };
    const fx = harness(snapshot);

    const result = await fx.controller.commit(ref(2), { value: '42' });

    expect(result.status).toBe('applied');
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '42' } },
    ]);
    expect(
      result.diagnostics.filter(
        ({ code, message }) => code === 'script-error' && message.includes('Keystroke'),
      ).length,
    ).toBeGreaterThan(0);
  });

  it('AFNumber_Keystroke rejects a non-numeric commit through the two-pass pipeline', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [
        text(2, 'price', '', { keystroke: action(`AFNumber_Keystroke(2, 0, 0, 0, "", true);`) }),
      ],
      calculationOrder: [],
    };
    const fx = harness(snapshot);

    const rejected = await fx.controller.commit(ref(2), { value: 'abc' });
    expect(rejected.status).toBe('rejected');
    expect(rejected.uiEffects).toContainEqual(
      expect.objectContaining({
        type: 'alert',
        message: 'The value entered does not match the format of the field [ price ]',
        phase: 'user',
      }),
    );
    expect(fx.batches).toEqual([]);

    const accepted = await fx.controller.commit(ref(2), {
      value: '1,234.56',
    });
    expect(accepted.status).toBe('applied');
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '1234.56' } },
    ]);
  });

  it('a throwing validate script accepts the value instead of destroying it', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [text(2, 'qty', '', { validate: action(`explode();`) })],
      calculationOrder: [],
    };
    const fx = harness(snapshot);

    const result = await fx.controller.commit(ref(2), { value: '7' });

    expect(result.status).toBe('applied');
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '7' } },
    ]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'script-error' }));
  });

  it('a throwing calculate skips that field while the /CO chain continues', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [
        text(2, 'amount', '3'),
        text(3, 'broken', 'stale', { calculate: action(`explode();`) }),
        text(4, 'total', '2', {
          calculate: action(`event.value = Number(getField('amount').value) * 2;`),
        }),
      ],
      calculationOrder: [ref(3), ref(4)],
    };
    const fx = harness(snapshot);

    const result = await fx.controller.commit(ref(2), { value: '5' });

    expect(result.status).toBe('applied');
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '5' } },
      { type: 'forms.setValue', field: ref(4), value: { value: '10' } },
    ]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'script-error' }));
  });

  it('a throwing format keeps the raw committed value', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [text(2, 'amount', '', { format: action(`kaboom();`) })],
      calculationOrder: [],
    };
    const fx = harness(snapshot);

    const result = await fx.controller.commit(ref(2), { value: '7' });

    expect(result.status).toBe('applied');
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '7' } },
    ]);
    expect(result.diagnostics).toContainEqual(expect.objectContaining({ code: 'script-error' }));
  });

  /** `amount`, with a total of twice its value that a later script reads. */
  const withTotal = (actions: FormField['actions'], total: FormField['actions'] = {}) => ({
    formKind: 'acroform' as const,
    needsAppearances: false,
    widgets: [],
    fields: [
      text(2, 'amount', '', actions),
      text(3, 'total', '0', {
        calculate: action(`event.value = getField('amount').value * 2;`),
        ...total,
      }),
      text(4, 'copy', '0', { calculate: action(`event.value = getField('amount').value;`) }),
    ],
    calculationOrder: [ref(3), ref(4)],
  });

  it.each(['keystroke', 'validate', 'format'] as const)(
    'a %s script that hangs costs neither the typed value nor the totals',
    async (script) => {
      const fx = harness(withTotal({ [script]: action(`loop();`) }), new LimitedSandbox());

      const result = await fx.controller.commit(ref(2), { value: '5' });

      expect(result.status).toBe('applied');
      expect(result.error).toBeUndefined();
      expect(fx.batches[0]).toEqual([
        { type: 'forms.setValue', field: ref(2), value: { value: '5' } },
        { type: 'forms.setValue', field: ref(3), value: { value: '10' } },
        { type: 'forms.setValue', field: ref(4), value: { value: '5' } },
      ]);
      expect(result.diagnostics).toEqual([
        {
          code: 'script-error',
          message: expect.stringContaining(`script of 'amount' failed`),
          field: ref(2),
          script,
        },
      ]);
    },
  );

  it('a total that hangs is left as it is, and the totals after it still add up', async () => {
    const fx = harness(withTotal({}, { calculate: action(`loop();`) }), new LimitedSandbox());

    const result = await fx.controller.commit(ref(2), { value: '5' });

    expect(result.status).toBe('applied');
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '5' } },
      { type: 'forms.setValue', field: ref(4), value: { value: '5' } },
    ]);
    expect(result.diagnostics).toEqual([
      expect.objectContaining({ code: 'script-error', field: ref(3), script: 'calculate' }),
    ]);
  });

  it('a keystroke script that hung on the typing is not run again on the commit', async () => {
    const sandbox = new LimitedSandbox();
    const fx = harness(withTotal({ keystroke: action(`loop();`) }), sandbox);

    await fx.controller.commit(ref(2), { value: '5' });

    expect(sandbox.ran.filter((source) => source === 'loop();')).toHaveLength(1);
  });

  it('a field script whose action tree is cut off costs no value', async () => {
    const cutOff: PdfActionTree = { ...action(`event.rc = false;`), incomplete: true };
    const fx = harness(withTotal({ keystroke: cutOff }));

    const result = await fx.controller.commit(ref(2), { value: '5' });

    expect(result.status).toBe('applied');
    expect(result.diagnostics).toContainEqual(
      expect.objectContaining({ code: 'script-error', field: ref(2), script: 'keystroke' }),
    );
  });

  it('a value a script leaves as an object is written as its text', async () => {
    const fx = harness(withTotal({ validate: action(`event.value = { sum: 5 };`) }));

    const result = await fx.controller.commit(ref(2), { value: '5' });

    expect(result.status).toBe('applied');
    expect(fx.batches[0]![0]).toEqual({
      type: 'forms.setValue',
      field: ref(2),
      value: { value: '[object Object]' },
    });
  });

  it('more totals than any fixed count are all written', async () => {
    const totals = Array.from({ length: 400 }, (_, index) =>
      text(10 + index, `total${index}`, '0', {
        calculate: action(`event.value = getField('amount').value + ${index};`),
        format: action(`AFNumber_Format(2, 0, 0, 0, '', true);`),
      }),
    );
    const fx = harness({
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [text(2, 'amount', ''), ...totals],
      calculationOrder: totals.map((total) => total.ref),
    });

    const result = await fx.controller.commit(ref(2), { value: '5' });

    expect(result).toMatchObject({ status: 'applied', diagnostics: [] });
    expect(fx.batches[0]).toHaveLength(801);
  });
});

describe('a script that never ends, in the real sandbox', () => {
  it('leaves the value, the other totals and the document functions', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [
        text(2, 'amount', ''),
        text(3, 'stuck', 'old', { calculate: action(`while (true) {}`) }),
        text(4, 'total', '0', { calculate: action(`event.value = twice('amount');`) }),
      ],
      calculationOrder: [ref(3), ref(4)],
    };
    const fx = harness(snapshot, null, {
      budget: { ...DEFAULT_SCRIPT_BUDGET, maxExecutionMs: 200 },
      nameTree: `
        function twice(name) { return getField(name).value * 2; }
        getField('stuck').value = 'set on open';
      `,
    });

    const first = await fx.controller.commit(ref(2), { value: '5' });
    expect(first.status).toBe('applied');
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '5' } },
      { type: 'forms.setValue', field: ref(3), value: { value: 'set on open' } },
      { type: 'forms.setValue', field: ref(4), value: { value: '10' } },
    ]);
    expect(first.diagnostics).toEqual([
      expect.objectContaining({ code: 'script-error', field: ref(3), script: 'calculate' }),
    ]);

    // What the open script wrote is written once: the realm made after the hang has its
    // functions, and doesn't write over what the form holds by then.
    const second = await fx.controller.commit(ref(2), { value: '6' });
    expect(second.status).toBe('applied');
    expect(fx.batches[1]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '6' } },
      { type: 'forms.setValue', field: ref(4), value: { value: '12' } },
    ]);
  });
});
