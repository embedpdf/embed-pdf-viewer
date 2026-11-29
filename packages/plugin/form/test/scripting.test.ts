import { createContext, runInContext } from 'node:vm';
import { describe, expect, it, vi } from 'vitest';

import type { DocumentMeta } from '@embedpdf/core';
import {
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

import { createSerialQueue } from '@embedpdf/core';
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

const pushbutton = (fieldObjectNumber: number, name: string): FormField => ({
  ref: ref(fieldObjectNumber),
  name,
  kind: 'pushbutton',
  hasImage: false,
  takesImage: false,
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
  valueEntry: { kind: 'none' },
  defaultValueEntry: { kind: 'none' },
  widgets: [formWidget(fieldObjectNumber, toPageRef(10))],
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

  private plain(output: ScriptOutput): ScriptOutput {
    return JSON.parse(JSON.stringify(output));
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

function harness(snapshot: FormSnapshot, nameTreeScript?: string) {
  const batches: ChangeOp[][] = [];
  const apply = vi.fn(async ({ ops }: { ops: ChangeOp[] }) => {
    batches.push(ops);
    return { items: [], meta: { undoable: true } as never };
  });
  const readActions = vi.fn(async () => ({
    nameTreeScripts: nameTreeScript ? [{ name: 'library', action: action(nameTreeScript) }] : [],
    openAction: null,
  }));
  const doc = {
    id: 'form-doc',
    apply,
    forms: { list: async () => snapshot },
    actions: { get: readActions },
    security: {
      identity: { userId: 'alex', displayName: 'Alex Morgan', organization: 'EmbedPDF' },
    },
  } as unknown as DocumentHandle;
  const sandbox = new NodeSandbox();
  const factory = vi.fn(async () => sandbox);
  const realm = standaloneRealm(doc, documentMeta, {
    now: () => Date.UTC(2026, 6, 15, 9, 30, 0),
    utcOffsetMinutes: () => 180,
    randomSeed: () => 7,
    sandboxFactory: factory,
  });
  const controller = engineScripts({
    doc,
    document: documentMeta,
    transaction: realm.transaction,
    budget: realm.budget,
  });
  return { controller, batches, apply, readActions, factory, sandbox, snapshot };
}

describe('form scripting transaction', () => {
  it('boots once, validates, calculates through the overlay, formats, and applies one batch', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [
        text(1, 'status', ''),
        text(2, 'amount', '1', {
          validate: action(`if (Number(event.value) < 0) event.rc = false;`),
        }),
        text(3, 'total', '2', {
          calculate: action(`event.value = Number(getField('amount').value) * 2;`),
          format: action(`event.value = '$' + event.value;`),
        }),
      ],
      calculationOrder: [ref(3)],
    };
    const fx = harness(snapshot, `getField('status').value = 'initialized';`);

    const result = await fx.controller.commit(ref(2), { value: '3' });

    expect(result.status).toBe('applied');
    expect(fx.readActions).toHaveBeenCalledTimes(1);
    expect(fx.factory).toHaveBeenCalledTimes(1);
    expect(fx.batches).toEqual([
      [
        { type: 'forms.setValue', field: ref(1), value: { value: 'initialized' } },
        { type: 'forms.setValue', field: ref(2), value: { value: '3' } },
        { type: 'forms.setValue', field: ref(3), value: { value: '6' } },
        { type: 'forms.setAppearanceText', field: ref(3), text: '$6' },
      ],
    ]);
  });

  it('runs a calculate script added through update from the next fill on', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [text(2, 'amount', '1'), text(3, 'total', '')],
      calculationOrder: [],
    };
    const fx = harness(snapshot);
    await fx.controller.commit(ref(2), { value: '3' });
    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: '3' } },
    ]);

    // What the update's event brings the form's mirror: the script, and the order it joined.
    snapshot.fields[1] = text(3, 'total', '', {
      calculate: action(`event.value = Number(getField('amount').value) * 2;`),
    });
    snapshot.calculationOrder = [ref(3)];
    await fx.controller.commit(ref(2), { value: '4' });
    expect(fx.batches[1]).toContainEqual({
      type: 'forms.setValue',
      field: ref(3),
      value: { value: '8' },
    });
  });

  it('surfaces validation rejection without sending the proposed value', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [
        text(2, 'email', '', {
          validate: action(
            `if (event.value.indexOf('@') < 1) { app.alert('Invalid email'); event.rc = false; }`,
          ),
        }),
      ],
      calculationOrder: [],
    };
    const fx = harness(snapshot);

    const result = await fx.controller.commit(ref(2), {
      value: 'invalid',
    });

    expect(result.status).toBe('rejected');
    expect(result.uiEffects).toEqual([
      { type: 'alert', message: 'Invalid email', icon: 0, phase: 'user' },
    ]);
    expect(fx.apply).not.toHaveBeenCalled();
  });

  it('uses a keystroke script to transform a full replacement commit', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [
        text(2, 'code', 'old', {
          keystroke: action(`event.change = event.change.toUpperCase();`),
        }),
      ],
      calculationOrder: [],
    };
    const fx = harness(snapshot);

    await fx.controller.commit(ref(2), { value: 'abc' });

    expect(fx.batches[0]).toEqual([
      { type: 'forms.setValue', field: ref(2), value: { value: 'ABC' } },
    ]);
  });

  it('executes widget activation in the same isolated transaction and surfaces UI effects', async () => {
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [text(1, 'status', ''), pushbutton(2, 'summary')],
      calculationOrder: [],
    };
    const fx = harness(snapshot);

    const result = await fx.controller.activate(
      ref(2),
      action(`
        getField('status').value = event.name + ':' + event.type;
        app.alert('Summary ready');
        this.pageNum = 1;
      `),
    );

    expect(result.status).toBe('applied');
    expect(result.uiEffects).toEqual([
      { type: 'alert', message: 'Summary ready', icon: 0, phase: 'user' },
      { type: 'goToPage', pageIndex: 1, phase: 'user' },
    ]);
    expect(fx.batches).toEqual([
      [
        {
          type: 'forms.setValue',
          field: ref(1),
          value: { value: 'Mouse Up:Field' },
        },
      ],
    ]);
  });

  it('DEGRADES a name-tree boot exception — the user still fills (never bricks)', async () => {
    // Adobe's `!ADBE::…VersChk…` boilerplate throws (it calls an API the
    // sandbox does not emulate). A boot failure is a `script-error`
    // diagnostic; the user's own value still commits, on this transaction
    // and every later one.
    const snapshot: FormSnapshot = {
      formKind: 'acroform',
      needsAppearances: false,
      widgets: [],
      fields: [text(2, 'value', '')],
      calculationOrder: [],
    };
    const fx = harness(snapshot, `throw new Error('boot failed');`);

    const first = await fx.controller.commit(ref(2), { value: 'a' });
    const second = await fx.controller.commit(ref(2), { value: 'b' });

    expect(first.status).toBe('applied');
    expect(first.error).toBeUndefined();
    expect(
      first.diagnostics.some(
        (diagnostic) =>
          diagnostic.code === 'script-error' && diagnostic.message.includes('boot failed'),
      ),
    ).toBe(true);
    expect(second.status).toBe('applied');
    expect(second.diagnostics.some((diagnostic) => diagnostic.code === 'script-error')).toBe(false);
    expect(fx.readActions).toHaveBeenCalledTimes(1); // boot never retried
    expect(fx.apply).toHaveBeenCalledTimes(2); // both user values landed
  });
});

describe('form mutation queue', () => {
  it('serializes overlapping operations and continues after a rejection', async () => {
    const enqueue = createSerialQueue('form');
    const order: string[] = [];
    let release!: () => void;
    const held = new Promise<void>((resolve) => {
      release = resolve;
    });

    const first = enqueue(async () => {
      order.push('first:start');
      await held;
      order.push('first:end');
      throw new Error('expected');
    });
    const second = enqueue(async () => {
      order.push('second');
      return 2;
    });
    await Promise.resolve();
    expect(order).toEqual(['first:start']);
    release();

    await expect(first).rejects.toThrow('expected');
    await expect(second).resolves.toBe(2);
    expect(order).toEqual(['first:start', 'first:end', 'second']);
  });
});
