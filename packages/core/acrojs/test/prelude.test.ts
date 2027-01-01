import { createContext, runInContext } from 'node:vm';
import { describe, expect, it } from 'vitest';

import {
  DEFAULT_SCRIPT_SECURITY_POLICY,
  PRELUDE_SOURCE,
  SCRIPT_EVENT_MATRIX,
  javaScriptProgramFromActionTree,
  type AcroJsVmGlobal,
  type ScriptFieldInput,
  type ScriptInput,
  type ScriptOutput,
} from '../src';

const ref = (name: string) => ({ kind: 'fqn' as const, name });

const field = (
  name: string,
  value: string,
  overrides: Partial<ScriptFieldInput> = {},
): ScriptFieldInput => ({
  ref: ref(name),
  name,
  kind: 'text',
  value,
  defaultValue: value,
  display: 'visible',
  readOnly: false,
  required: false,
  ...overrides,
});

const input = (fields: ScriptFieldInput[], event: ScriptInput['event']): ScriptInput => ({
  document: { id: 'doc-1', fileName: 'proposal.pdf', pageCount: 2, pageNumber: 0 },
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
  fields,
  event,
});

function createVm(): AcroJsVmGlobal {
  const context = createContext({});
  runInContext(PRELUDE_SOURCE, context);
  return context as unknown as AcroJsVmGlobal;
}

/** Strip the VM realm's prototypes; the contract itself is JSON-only. */
const plain = (output: ScriptOutput): ScriptOutput => JSON.parse(JSON.stringify(output));

describe('AcroJS prelude', () => {
  it('boots name-tree functions once and keeps them for later field events', () => {
    const vm = createVm();
    const fields = [field('price', '12'), field('quantity', '3'), field('total', '0')];

    const boot = plain(
      vm.__acrojsBoot(
        [
          `function recalc() {
             event.value = Number(this.getField('price').value) * Number(this.getField('quantity').value);
           }`,
        ],
        input(fields, { kind: 'name-tree-boot' }),
      ),
    );
    expect(boot.error).toBeUndefined();

    const out = plain(
      vm.__acrojsRun(
        'recalc.call(this);',
        input(fields, {
          kind: 'field-calculate',
          target: ref('total'),
          source: ref('quantity'),
          value: '0',
        }),
      ),
    );
    expect(out.formEffects).toEqual([
      { kind: 'setValue', ref: ref('total'), value: { value: '36' } },
    ]);
  });

  it('returns validation rejection and alerts without committing form effects', () => {
    const vm = createVm();
    const out = plain(
      vm.__acrojsRun(
        `if (event.value.indexOf('@') < 1) {
           app.alert('Please enter a valid email.', 1);
           event.rc = false;
         }`,
        input([field('email', '')], {
          kind: 'field-validate',
          target: ref('email'),
          value: 'invalid',
        }),
      ),
    );

    expect(out.event.rc).toBe(false);
    expect(out.formEffects).toEqual([]);
    expect(out.uiEffects).toEqual([
      { type: 'alert', message: 'Please enter a valid email.', icon: 1 },
    ]);
  });

  it("asks for the cursor in a field with setFocus(), by the field's full name", () => {
    const vm = createVm();
    const out = plain(
      vm.__acrojsRun(
        `if (event.value === '') this.getField('email').setFocus();`,
        input([field('email', ''), field('name', '')], {
          kind: 'field-validate',
          target: ref('name'),
          value: '',
        }),
      ),
    );
    expect(out.uiEffects).toEqual([{ type: 'focusField', field: 'email' }]);
    expect(out.diagnostics).toEqual([]);
  });

  it("gives a field's page as a number, or each widget's when it has more than one", () => {
    const vm = createVm();
    const output = vm.__acrojsRun(
      `var page = function (name) { return JSON.stringify(this.getField(name).page); };
       event.value = [page('one'), page('two'), page('none'), String(page('unknown'))].join(' ');`,
      input(
        [
          field('one', '', { pages: [3] }),
          field('two', '', { pages: [0, 2] }),
          field('none', '', { pages: [] }),
          field('unknown', ''),
        ],
        { kind: 'widget-activate' },
      ),
    );
    expect(output.error).toBeUndefined();
    expect(output.event.value).toBe('3 [0,2] -1 undefined');
  });

  it('uses only the injected identity, clock and timezone for dynamic text', () => {
    const vm = createVm();
    const out = plain(
      vm.__acrojsRun(
        `event.value = identity.name + ' • ' + util.printd('mmm d, yyyy HH:MM', new Date());`,
        input([field('label', '')], {
          kind: 'field-format',
          target: ref('label'),
          value: '',
        }),
      ),
    );

    expect(out.formEffects).toEqual([
      {
        kind: 'setAppearanceText',
        ref: ref('label'),
        text: 'Alex Morgan • Jul 15, 2026 12:30',
      },
    ]);
  });

  it('runs the dynamic scripts embedded in the approval-stamp fixture', () => {
    const vm = createVm();
    const scripts = [
      {
        source: `var v = '';
          try { v = identity.name || identity.loginName || ''; } catch (e) {}
          if (!v) v = 'Name not configured';
          event.value = v;`,
        expected: 'Alex Morgan',
      },
      {
        source: `var v = '';
          try { v = identity.corporation || ''; } catch (e) {}
          if (!v) v = 'Company not configured';
          event.value = v;`,
        expected: 'EmbedPDF',
      },
      {
        source: `event.value = util.printd('mmm d, yyyy', new Date());`,
        expected: 'Jul 15, 2026',
      },
      {
        source: `var v = '';
          try {
            if (event.source && event.source.source)
              v = event.source.source.documentFileName || '';
          } catch (e) {}
          if (!v) v = 'Document';
          event.value = v;`,
        expected: 'proposal.pdf',
      },
    ];

    for (const { source, expected } of scripts) {
      const out = plain(
        vm.__acrojsRun(
          source,
          input([field('dynamic-label', '')], {
            kind: 'field-format',
            target: ref('dynamic-label'),
            value: '',
          }),
        ),
      );

      expect(out.error).toBeUndefined();
      expect(out.event.value).toBe(expected);
      expect(out.formEffects).toEqual([
        { kind: 'setAppearanceText', ref: ref('dynamic-label'), text: expected },
      ]);
    }
  });

  it('derives reset, value and display effects from the final field overlay', () => {
    const vm = createVm();
    const fields = [field('name', 'changed', { defaultValue: 'default' }), field('total', '0')];
    const out = plain(
      vm.__acrojsRun(
        `this.resetForm(['name']);
         var total = this.getField('total');
         total.value = '42';
         total.display = display.hidden;`,
        input(fields, { kind: 'name-tree-boot' }),
      ),
    );

    expect(out.formEffects).toEqual([
      { kind: 'reset', refs: [ref('name')] },
      { kind: 'setValue', ref: ref('total'), value: { value: '42' } },
      { kind: 'setDisplay', ref: ref('total'), display: 'hidden' },
    ]);
  });

  it('restores an original non-default value after resetting the field', () => {
    const vm = createVm();
    const fields = [field('total', '$680.00', { defaultValue: '$0.00' })];
    const out = plain(
      vm.__acrojsRun(
        `this.resetForm(['total']);
         this.getField('total').value = '$680.00';`,
        input(fields, { kind: 'name-tree-boot' }),
      ),
    );

    expect(out.formEffects).toEqual([
      { kind: 'reset', refs: [ref('total')] },
      {
        kind: 'setValue',
        ref: ref('total'),
        value: { value: '$680.00' },
      },
    ]);
  });

  it('implements the common AFSimple_Calculate helper', () => {
    const vm = createVm();
    const fields = [field('a', '$10.50'), field('b', '2'), field('total', '0')];
    const out = plain(
      vm.__acrojsRun(
        `AFSimple_Calculate('SUM', ['a', 'b']);`,
        input(fields, {
          kind: 'field-calculate',
          target: ref('total'),
          value: '0',
        }),
      ),
    );

    expect(out.formEffects[0]).toEqual({
      kind: 'setValue',
      ref: ref('total'),
      value: { value: '12.5' },
    });
  });

  it('discards every staged effect when the script throws', () => {
    const vm = createVm();
    const out = plain(
      vm.__acrojsRun(
        `getField('name').value = 'landed?';
         app.alert('also discarded');
         throw new Error('boom');`,
        input([field('name', 'before')], { kind: 'name-tree-boot' }),
      ),
    );

    expect(out.error).toMatchObject({ kind: 'exception', message: 'boom' });
    expect(out.formEffects).toEqual([]);
    expect(out.uiEffects).toEqual([]);
  });

  it('doc.submitForm emits a submit INTENT effect (object and positional forms)', () => {
    const vm = createVm();
    const out = plain(
      vm.__acrojsRun(
        `this.submitForm({ cURL: 'https://example.com/collect', aFields: ['a', 'b'],
           bEmpty: true, cSubmitAs: 'XFDF', bGet: true });
         this.submitForm('https://example.com/plain');
         this.submitForm('https://example.com/html', false, false, ['c']);`,
        input([], { kind: 'name-tree-boot' }),
      ),
    );

    expect(out.formEffects).toEqual([]);
    expect(out.diagnostics).toEqual([]);
    expect(out.uiEffects).toEqual([
      {
        type: 'submitForm',
        url: 'https://example.com/collect',
        fieldNames: ['a', 'b'],
        includeEmpty: true,
        format: 'xfdf',
        method: 'get',
      },
      // Positional default: FDF via POST, whole eligible form.
      {
        type: 'submitForm',
        url: 'https://example.com/plain',
        fieldNames: null,
        includeEmpty: false,
      },
      // bFDF === false is Acrobat's HTML-format switch.
      {
        type: 'submitForm',
        url: 'https://example.com/html',
        fieldNames: ['c'],
        includeEmpty: false,
        format: 'html',
      },
    ]);
  });

  it('rejects an output that asks for more than the effect budget', () => {
    const vm = createVm();
    const out = plain(
      vm.__acrojsRun(
        `app.alert('one'); app.alert('two'); getField('a').value = '1';`,
        input([field('a', '0')], { kind: 'name-tree-boot' }),
        { maxEffects: 1 },
      ),
    );

    expect(out.error).toMatchObject({ kind: 'budget' });
    expect(out.uiEffects).toEqual([]);
    expect(out.formEffects).toEqual([]);
  });

  it('may change every field of the form, however many it has', () => {
    const vm = createVm();
    const fields = Array.from({ length: 600 }, (_, index) => field(`f${index}`, 'old'));
    const out = plain(
      vm.__acrojsRun(
        `for (var i = 0; i < this.numFields; i++) getField(this.getNthFieldName(i)).value = '';`,
        input(fields, { kind: 'widget-activate' }),
      ),
    );

    expect(out.error).toBeUndefined();
    expect(out.formEffects).toHaveLength(600);
  });

  it('ships conservative defaults and the SHIPPED event matrix (phases 1-4)', () => {
    expect(DEFAULT_SCRIPT_SECURITY_POLICY.enabled).toBe(false);
    expect(DEFAULT_SCRIPT_SECURITY_POLICY.submitForm).toBe('sink-chain');
    expect(DEFAULT_SCRIPT_SECURITY_POLICY.executionOwner).toBe('originating-client-only');
    expect(SCRIPT_EVENT_MATRIX.field.calculate).toBe('execute-in-calculation-order');
    expect(SCRIPT_EVENT_MATRIX.annotation.widgetActivate).toBe('execute-on-originating-client');
    expect(SCRIPT_EVENT_MATRIX.annotation.other).toBe('execute-full-matrix');
    expect(SCRIPT_EVENT_MATRIX.openAction).toBe('execute-lifecycle');
    expect(SCRIPT_EVENT_MATRIX.catalogLifecycle).toBe('execute-on-verb');
  });

  it('linearizes complete /Next action trees without executing non-JavaScript nodes', () => {
    expect(
      javaScriptProgramFromActionTree({
        root: {
          type: 'javascript',
          subtype: 'JavaScript',
          script: 'root();',
          next: [
            { type: 'uri', subtype: 'URI', uri: 'https://example.test/', isMap: false, next: [] },
            {
              type: 'javascript',
              subtype: 'JavaScript',
              script: 'next();',
              next: [],
            },
          ],
        },
        incomplete: false,
        warnings: [],
      }),
    ).toBe('root();\n;\nnext();');

    expect(() =>
      javaScriptProgramFromActionTree({
        root: null,
        incomplete: true,
        warnings: ['incomplete'],
      }),
    ).toThrow(/incomplete/);
  });
});
