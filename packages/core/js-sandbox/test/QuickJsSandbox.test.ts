import { createContext, runInContext } from 'node:vm';
import { afterEach, describe, expect, it } from 'vitest';

import {
  DEFAULT_SCRIPT_BUDGET,
  type AcroJsVmGlobal,
  type ScriptAnnotInput,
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

  describe("asked for a page's annotations", () => {
    const annot = (page: number, index: number) =>
      ({
        ref: {
          kind: 'objectNumber',
          page: { kind: 'objectNumber', objectNumber: 3 },
          objectNumber: index,
        },
        name: `${page}:${index}`,
        subtype: 'square',
        page,
        contents: 'A note',
      }) as unknown as ScriptAnnotInput;
    const reading = (annotsOnPage: ScriptInput['annotsOnPage'], pageCount = 2): ScriptInput => ({
      ...input('widget-activate'),
      document: { ...input().document, pageCount },
      annotsOnPage,
    });

    it('answers once a run, also after a script replaced what reads the answer', async () => {
      const vm = await sandbox();
      const asked: number[] = [];
      const pages = reading((page) => {
        asked.push(page);
        return [annot(page, asked.length)];
      });
      const source = `JSON.parse = function () { return []; };
        event.value = this.getAnnot(1, '1:1').name + this.getAnnots({ nPage: 1 }).length;`;
      expect(vm.run(source, pages).event.value).toBe('1:11');
      expect(asked).toEqual([1]);
      expect(vm.run('event.value = this.getAnnots({ nPage: 1 })[0].name;', pages).event.value).toBe(
        '1:2',
      );
      expect(asked).toEqual([1, 1]);
    });

    it('gives a script no other way to ask', async () => {
      const vm = await sandbox();
      const source = `event.value = [typeof askAnnots, Object.getOwnPropertyNames(globalThis)
        .filter(function (name) { return /annot/i.test(name); }).sort().join()].join(' ');`;
      expect(
        vm.run(
          source,
          reading(() => []),
        ).event.value,
      ).toBe('undefined getAnnot,getAnnots');
    });

    it("doesn't count handing them over as the script's time, and still stops one that never ends", async () => {
      const slow = (page: number) => {
        const until = Date.now() + 40;
        while (Date.now() < until);
        return [annot(page, 1)];
      };
      const vm = await sandbox();
      const pages = reading(slow, 4);
      expect(vm.run('event.value = String(this.getAnnots().length);', pages)).toMatchObject({
        event: { value: '4' },
        diagnostics: [],
      });
      expect(vm.run('this.getAnnots(); while (true) {}', pages).error?.kind).toBe('budget');
      expect(vm.destroyed).toBe(true);
    });

    it('fails the script, not the realm, when the host cannot answer', async () => {
      const vm = await sandbox();
      const broken = reading(() => {
        throw new Error('gone');
      });
      expect(vm.run('this.getAnnots();', broken).error).toMatchObject({
        kind: 'exception',
        message: 'gone',
      });
      expect(vm.run("event.value = 'on';", broken).event.value).toBe('on');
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
