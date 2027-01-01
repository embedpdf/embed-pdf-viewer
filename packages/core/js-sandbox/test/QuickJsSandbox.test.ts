import { createContext, runInContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_SCRIPT_BUDGET,
  type AcroJsVmGlobal,
  type ScriptBudget,
  type ScriptInput,
  type ScriptOutput,
} from '@embedpdf/core-acrojs';
import { PRELUDE_SOURCE as builtPreludeSource } from '../../acrojs/dist/index.js';
import { createQuickJsSandbox, type ScriptSandbox } from '../src';

const ref = (name: string) => ({ kind: 'fqn' as const, name });

const input = (kind: ScriptInput['event']['kind'] = 'field-format'): ScriptInput => ({
  document: { id: 'doc-quickjs', fileName: 'proposal.pdf', pageCount: 2, pageNumber: 0 },
  identity: {
    name: 'Alex Morgan',
    loginName: 'alex',
    corporation: 'EmbedPDF',
    email: 'alex@example.com',
  },
  environment: {
    nowMs: Date.UTC(2026, 6, 15, 9, 30, 0),
    utcOffsetMinutes: 180,
    randomSeed: 7,
  },
  fields: [
    {
      ref: ref('dynamic-label'),
      name: 'dynamic-label',
      kind: 'text',
      value: '',
      defaultValue: '',
      display: 'visible',
      readOnly: false,
      required: false,
    },
  ],
  event: { kind, target: ref('dynamic-label'), value: '' },
});

const budget = (overrides: Partial<ScriptBudget>): ScriptBudget => ({
  ...DEFAULT_SCRIPT_BUDGET,
  ...overrides,
});

function runInNode(source: string): ScriptOutput {
  const context = createContext({});
  runInContext(builtPreludeSource, context);
  const vm = context as unknown as AcroJsVmGlobal;
  return JSON.parse(JSON.stringify(vm.__acrojsRun(source, input())));
}

const sandboxes: ScriptSandbox[] = [];

async function sandbox(): Promise<ScriptSandbox> {
  const value = await createQuickJsSandbox({ preludeSource: builtPreludeSource });
  sandboxes.push(value);
  return value;
}

afterEach(() => {
  for (const value of sandboxes.splice(0)) value.destroy();
});

describe('QuickJsSandbox', () => {
  it('runs the built prelude with the same result as the Node reference realm', async () => {
    const source = `event.value = identity.name + ' • ' +
      util.printd('mmm d, yyyy', new Date()) + ' • ' + Math.random().toFixed(6);`;
    const vm = await sandbox();

    expect(vm.run(source, input())).toEqual(runInNode(source));
  });

  it('keeps name-tree functions and returns top-level boot effects', async () => {
    const vm = await sandbox();
    const boot = vm.boot(
      [
        `function stampLabel() { event.value = identity.corporation; }
         getField('dynamic-label').value = 'initialized';`,
      ],
      input('name-tree-boot'),
    );

    expect(boot.formEffects).toEqual([
      {
        kind: 'setValue',
        ref: ref('dynamic-label'),
        value: { value: 'initialized' },
      },
    ]);
    expect(vm.run(`stampLabel.call(this);`, input()).event.value).toBe('EmbedPDF');
  });

  it('does not expose browser or Node host capabilities', async () => {
    const vm = await sandbox();
    const out = vm.run(
      `event.value = typeof fetch + '/' + typeof XMLHttpRequest + '/' + typeof process;`,
      input(),
    );

    expect(out.event.value).toBe('undefined/undefined/undefined');
  });

  it("can't reach the network, open a window or read the page's cookies", async () => {
    const vm = await sandbox();
    const out = vm.run(
      `event.value = [typeof WebSocket, typeof importScripts, typeof window, typeof document,
         typeof navigator, typeof localStorage, typeof open].join('/');
       app.launchURL('https://example.test/launch', true);
       this.getURL('https://example.test/get');
       this.mailDoc(true, 'someone@example.test');`,
      input(),
    );

    expect(out.event.value).toBe(
      'undefined/undefined/undefined/undefined/undefined/undefined/undefined',
    );
    // The three calls that would reach outside are refused and say so; none becomes an effect
    // (the one form effect is the field showing the value this script set).
    expect(out.uiEffects).toEqual([]);
    expect(out.formEffects.map((effect) => effect.kind)).toEqual(['setAppearanceText']);
    expect(out.diagnostics.filter((each) => each.code === 'blocked-network')).toHaveLength(3);
  });

  it('interrupts runaway code and never reuses the faulted runtime', async () => {
    const vm = await sandbox();
    const out = vm.run(`while (true) {}`, input(), budget({ maxExecutionMs: 10 }));

    expect(out.error?.kind).toBe('budget');
    expect(out.formEffects).toEqual([]);
    expect(vm.destroyed).toBe(true);
    expect(() => vm.run(`event.value = 'again';`, input())).toThrow(/disposed/);
  });

  it('enforces memory and stack budgets as terminal faults', async () => {
    const memoryVm = await sandbox();
    const memoryOut = memoryVm.run(
      `var chunks = [];
       while (true) chunks.push(new Array(10000).fill('01234567890123456789'));`,
      input(),
      budget({ maxExecutionMs: 1000, maxMemoryBytes: 2 * 1024 * 1024 }),
    );
    expect(memoryOut.error?.kind).toBe('budget');
    expect(memoryVm.destroyed).toBe(true);

    const stackVm = await sandbox();
    const stackOut = stackVm.run(
      `function recurse() { return recurse(); } recurse();`,
      input(),
      budget({ maxStackBytes: 32 * 1024 }),
    );
    expect(stackOut.error?.kind).toBe('budget');
    expect(stackVm.destroyed).toBe(true);
  });

  it('rejects oversized output without returning partial effects', async () => {
    const vm = await sandbox();
    const out = vm.run(
      `event.value = new Array(10000).join('x');`,
      input(),
      budget({ maxOutputBytes: 512 }),
    );

    expect(out.error?.kind).toBe('budget');
    expect(out.formEffects).toEqual([]);
    expect(vm.destroyed).toBe(true);
  });

  describe('the form between two runs', () => {
    const fieldsOf = (values: Record<string, string>): ScriptInput['fields'] =>
      Object.entries(values).map(([name, value]) => ({
        ...input().fields[0]!,
        ref: ref(name),
        name,
        value,
      }));
    /** Every field as a script sees it: `name=value/display`. */
    const seen = `var all = [];
      for (var i = 0; i < this.numFields; i++) {
        var f = this.getField(this.getNthFieldName(i));
        all.push(f.name + '=' + f.valueAsString + '/' + f.display);
      }
      event.value = all.join(' ');`;
    const runOn = (vm: ScriptSandbox, fields: ScriptInput['fields'], source: string) =>
      vm.run(source, {
        ...input('widget-activate'),
        fields,
        event: { kind: 'widget-activate', target: fields[0]?.ref },
      });

    it('sees the values and the visibility its caller gives the same fields', async () => {
      const vm = await sandbox();
      const fields = fieldsOf({ a: '1', b: '2', c: '3' });
      expect(runOn(vm, fields, seen).event.value).toBe('a=1/0 b=2/0 c=3/0');
      fields[1]!.value = '20';
      fields[2]!.display = 'hidden';
      expect(runOn(vm, fields, seen).event.value).toBe('a=1/0 b=20/0 c=3/1');
      fields[1]!.value = null;
      fields[2]!.display = 'visible';
      expect(runOn(vm, fields, seen).event.value).toBe('a=1/0 b=/0 c=3/0');
    });

    it('sees a list its caller changed in place', async () => {
      const vm = await sandbox();
      const chosen = ['Small'];
      const fields = fieldsOf({ size: '' });
      Object.assign(fields[0]!, { kind: 'listbox', value: chosen });
      const read = () => runOn(vm, fields, `event.value = getField('size').valueAsString;`);
      expect(read().event.value).toBe('Small');
      chosen[0] = 'Large';
      expect(read().event.value).toBe('Large');
      chosen[0] = 'Medium';
      expect(read().event.value).toBe('Medium');
    });

    it('starts without what the last script wrote, until its caller takes it', async () => {
      const vm = await sandbox();
      const fields = fieldsOf({ a: '1', b: '2' });
      const wrote = runOn(
        vm,
        fields,
        `getField('a').value = 'mine'; getField('b').display = display.hidden;`,
      );
      expect(wrote.formEffects).toHaveLength(2);
      expect(runOn(vm, fields, seen).event.value).toBe('a=1/0 b=2/0');
      runOn(vm, fields, `getField('a').value = 'mine'; throw new Error('no');`);
      expect(runOn(vm, fields, seen).event.value).toBe('a=1/0 b=2/0');
      expect(runOn(vm, fields, ``).formEffects).toEqual([]);
    });

    it('takes another form, with fields added, gone and moved', async () => {
      const vm = await sandbox();
      runOn(vm, fieldsOf({ a: '1', b: '2' }), `kept = getField('b'); gone = getField('a');`);
      const next = fieldsOf({ c: '3', b: '20' });
      expect(runOn(vm, next, seen).event.value).toBe('c=3/0 b=20/0');
      // A field a script keeps is that field of the form there is now.
      expect(runOn(vm, next, `event.value = kept.valueAsString;`).event.value).toBe('20');
      expect(runOn(vm, next, `kept.value = 'x'; gone.value = 'y';`).formEffects).toEqual([
        { kind: 'setValue', ref: ref('b'), value: { value: 'x' } },
      ]);
    });

    it("doesn't cost more for every script of a form with many fields", async () => {
      const vm = await sandbox();
      const fields = fieldsOf(
        Object.fromEntries(Array.from({ length: 2000 }, (_, index) => [`f${index}`, '1'])),
      );
      runOn(vm, fields, '');
      const startedAt = performance.now();
      for (let index = 0; index < 200; index += 1) {
        fields[index]!.value = '2';
        expect(runOn(vm, fields, `event.value = getField('f${index}').value;`).event.value).toBe(2);
      }
      // Sending the whole form for each of them takes seconds.
      expect(performance.now() - startedAt).toBeLessThan(1500);
    });
  });

  it('releases every QuickJS result handle across repeated runs', async () => {
    const vm = await sandbox();
    for (let index = 0; index < 200; index += 1) {
      expect(vm.run(`event.value = String(${index});`, input()).error).toBeUndefined();
    }

    expect(() => vm.destroy()).not.toThrow();
  });
});
