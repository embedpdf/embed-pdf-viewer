/**
 * `finish` mode and `finish()`, each outcome on its own: the signature plugin over a real
 * engine document with one signature field, and the form plugin stubbed at its contract, so a
 * case says what the form answers (what is missing, what is invalid, typed text it refuses, a
 * check that can't run, a date that can't be written, what the engine's own form holds once a
 * signing is prepared) and reads what the plugin does with it, in which order.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest';
import { PluginError, type CapabilityToken } from '@embedpdf/core';
import { createTestContext, type TestContext } from '@embedpdf/core/testing';
import { createTestSigner, type TestSigner } from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import { BANDS_PNG } from '@embedpdf/engine-core/conformance';
import type {
  DocumentHandle,
  FormField,
  FormFieldRef,
  FormSnapshot,
} from '@embedpdf/engine-core/runtime';
import { FormToken } from '@embedpdf/plugin-form/contract';

import { SIGNATURE_DEFAULTS, type SignatureConfig, type SignatureSettings } from '../src/contract';
import { createSignatureController } from '../src/controller';
import { initialSignatureModel, type SignatureModel } from '../src/model';

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '../../../engine/main/test/fixtures');

type Engine = Awaited<ReturnType<typeof createLocalEngine>>;
let engine: Engine;
let base: Uint8Array;
let signer: TestSigner;
let openCount = 0;

beforeAll(async () => {
  engine = await createLocalEngine();
  base = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
  signer = await createTestSigner({ commonName: 'Dana Smith' });
});
afterAll(async () => {
  await engine.destroy();
});

const SIG: FormFieldRef = { kind: 'fqn', name: 'sig' };

/** A field as the form lists it: only what the plugin reads of it. */
const fieldNamed = (name: string, objectNumber: number): FormField =>
  ({ ref: { kind: 'objectNumber', objectNumber }, name, groupId: null }) as unknown as FormField;

const EMAIL = fieldNamed('email', 21);
const QUANTITY = fieldNamed('quantity', 22);

const contexts: TestContext<SignatureModel, SignatureSettings>[] = [];
const documents: DocumentHandle[] = [];
afterEach(async () => {
  for (const ctx of contexts.splice(0)) await ctx.destroy();
  for (const doc of documents.splice(0)) await doc.close();
});

interface FormAnswers {
  /** What `validateValues()` lists as missing and invalid; nothing, unless a case says so. */
  missing?: readonly FormField[];
  invalid?: readonly { field: FormField; message: string | null }[];
  /** What `validateValues()` rejects with, when it can't run. */
  checkFails?: PluginError;
  /** A date field the engine refuses to write. */
  dateFails?: boolean;
  /** The fields whose typed text the form's own rules refuse when it is written. */
  typingRefused?: readonly FormField[];
  /** What `validateConfirmed()` lists as missing and invalid in the form the engine prepared. */
  confirmedMissing?: readonly FormField[];
  confirmedInvalid?: readonly { field: FormField; message: string | null }[];
  /**
   * The form `validateConfirmed()` says the engine holds, from the one it does hold: for a
   * form that differs from what is shown. `call` counts from 1.
   */
  confirmedForm?: (held: FormSnapshot, call: number) => FormSnapshot;
  /** The fields the form shows, where it shows other ones than the engine holds. */
  shownFields?: readonly FormField[];
  /** The form shows a mark in the signature field that the engine doesn't hold. */
  shownMarked?: boolean;
}

/**
 * The signature capability over the fixture, with a form that answers as `answers` says. The
 * signature field's box holds a mark once a fill went through the document.
 */
async function open(config: SignatureConfig = {}, answers: FormAnswers = {}) {
  const doc = await engine.open(
    { kind: 'bytes', id: `finish-unit-${++openCount}`, bytes: base },
    { scope: ['*'] },
  );
  documents.push(doc);
  /** The form plugin's verbs, in the order `finish()` called them. */
  const calls: string[] = [];
  const own = async () =>
    (await doc.forms.list()).fields.find((field) => field.name === 'sig') ?? null;
  let sig = await own();
  let shown = await doc.forms.list();
  let confirmedCalls = 0;
  const form = {
    getFieldForWidget: () => null,
    get: (ref: FormFieldRef) =>
      ref.kind === 'fqn'
        ? ref.name === 'sig'
          ? sig
          : null
        : sig?.ref.kind === 'objectNumber' && ref.objectNumber === sig.ref.objectNumber
          ? sig
          : null,
    getSnapshot: () => ({ fields: answers.shownFields ?? shown.fields }),
    refresh: vi.fn(async () => undefined),
    // Nothing of the form is being read: a signing has no read of it to wait for.
    whenSynced: async () => undefined,
    getWidgets: () =>
      answers.shownMarked ? shown.widgets.map((row) => ({ ...row, hasMark: true })) : shown.widgets,
    commitDraftTexts: vi.fn(async () => {
      calls.push('commitDraftTexts');
      return (answers.typingRefused ?? []).map((field) => ({ field, status: 'rejected' }));
    }),
    validateValues: vi.fn(async () => {
      calls.push('validateValues');
      if (answers.checkFails) throw answers.checkFails;
      const missing = answers.missing ?? [];
      const invalid = answers.invalid ?? [];
      return {
        valid: missing.length === 0 && invalid.length === 0,
        required: missing,
        missing,
        invalid,
      };
    }),
    validateConfirmed: vi.fn(async () => {
      calls.push('validateConfirmed');
      const held = await doc.forms.list();
      const missing = answers.confirmedMissing ?? [];
      const invalid = answers.confirmedInvalid ?? [];
      return {
        valid: missing.length === 0 && invalid.length === 0,
        required: missing,
        missing,
        invalid,
        snapshot: answers.confirmedForm?.(held, ++confirmedCalls) ?? held,
      };
    }),
    setSigningDate: vi.fn(async () => {
      calls.push('setSigningDate');
      return answers.dateFails
        ? {
            applied: [],
            skipped: [],
            failed: [
              {
                ref: QUANTITY.ref,
                error: {
                  code: 'conflict',
                  message: 'the date could not be written',
                  capability: 'form',
                  permission: null,
                },
              },
            ],
          }
        : { applied: [], skipped: [], failed: [] };
    }),
  };
  const capabilities: [CapabilityToken<unknown>, unknown][] = [[FormToken, form]];
  const ctx = createTestContext({
    id: 'signature',
    state: initialSignatureModel(),
    settings: {
      defaults: SIGNATURE_DEFAULTS,
      registered: config,
      whole: ['signingKey', 'timestampAuthority', 'revocation', 'trust'],
    },
    documentId: 'doc-1',
    doc,
    capabilities,
  });
  contexts.push(ctx);
  const signature = ctx.connect(createSignatureController(ctx));
  await signature.refresh();
  /** Read the form's rows again, as the form plugin's mirror does after a change. */
  const reread = async () => {
    sig = await own();
    shown = await doc.forms.list();
  };
  /** Draw a mark into the field, and let the stubbed form see it. */
  const mark = async () => {
    await signature.fillField(SIG, { source: BANDS_PNG });
    await reread();
  };
  return { doc, signature, form, calls, mark, reread };
}

describe('finish mode', () => {
  it('is the mode in effect when it is set, and the default is as it was', async () => {
    expect((await open({ mode: 'finish', signingKey: signer })).signature.getMode()).toBe('finish');
    expect((await open({ mode: 'finish' })).signature.getMode()).toBe('finish');
    expect((await open({ signingKey: signer })).signature.getMode()).toBe('sign');
    expect((await open()).signature.getMode()).toBe('visual');
  });

  it('a mark placed in a field is drawn in and seals nothing, with a key set', async () => {
    const { doc, signature, reread } = await open({ mode: 'finish', signingKey: signer });
    const filled: FormFieldRef[] = [];
    signature.onFilled((event) => filled.push(event.field));
    const signed = vi.fn();
    signature.onSigned(signed);

    const placed = await signature.placeMark({ source: BANDS_PNG }, { field: SIG });
    expect(placed).toEqual({ status: 'filled', field: SIG });
    expect(filled).toEqual([SIG]);
    expect(signed).not.toHaveBeenCalled();
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    await reread();
    expect(signature.canFinish()).toBe(true);
    // Taken out again, and placed again: nothing is final until `finish()`.
    await signature.clearField(SIG);
    await signature.placeMark({ source: BANDS_PNG }, { field: SIG });
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
  });
});

describe('finish()', () => {
  it('signs the field with the mark in it: date, typing, check, key, date, typing, the check of the prepared form, the key signs', async () => {
    // The key is a function, so the order shows when it is asked for, and when it signs.
    let order: string[] = [];
    const signingKey = () => {
      order.push('signingKey');
      return {
        ...signer,
        sign: (data: Uint8Array) => (order.push('the key signs'), signer.sign(data)),
      };
    };
    const { signature, calls, mark } = await open({ mode: 'finish', signingKey });
    order = calls;
    await mark();
    const signed: FormFieldRef[] = [];
    signature.onSigned((event) => signed.push(event.field));

    const finished = await signature.finish({ signer: { reason: 'I agree', location: 'Leiden' } });
    expect(calls).toEqual([
      'setSigningDate',
      'commitDraftTexts',
      'validateValues',
      'signingKey',
      'setSigningDate',
      'commitDraftTexts',
      'validateConfirmed',
      'the key signs',
    ]);
    if (finished.status !== 'signed') throw new Error('not signed');
    expect(finished.field).toEqual(signature.getSignature(SIG)!.field);
    // Everything `sign()` resolves, under `result`.
    expect(finished.result).toMatchObject({
      status: 'completed',
      signature: { signed: true, signer: { name: 'Dana Smith', reason: 'I agree' } },
      validationInfo: null,
      validationInfoError: null,
    });
    expect(finished.result.version).toBeDefined();
    expect(finished.result.protection).toBeDefined();
    expect(signed).toHaveLength(1);
    expect(signature.isBusy()).toBe(false);
    expect(signature.canFinish()).toBe(false);
  });

  it('resolves incomplete with what is missing and invalid, checked with the day of signing written', async () => {
    const invalid = [{ field: QUANTITY, message: 'A quantity is a whole number' }];
    const { doc, signature, form, calls, mark } = await open(
      { mode: 'finish', signingKey: signer },
      { missing: [EMAIL], invalid },
    );
    await mark();
    const finished = await signature.finish();
    expect(finished).toEqual({ status: 'incomplete', missing: [EMAIL], invalid });
    // The date comes first: a rule of the form may read it.
    expect(calls).toEqual(['setSigningDate', 'commitDraftTexts', 'validateValues']);
    expect(form.validateConfirmed).not.toHaveBeenCalled();
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    expect(signature.isBusy()).toBe(false);
  });

  it('the last check is of the form the engine prepared: one no longer complete is not signed, and the key signs nothing', async () => {
    const answers: FormAnswers = {};
    let signed = 0;
    const signingKey = vi.fn(() => {
      // The person empties a required field while they are first asked for the key.
      if (signingKey.mock.calls.length === 1) answers.confirmedMissing = [EMAIL];
      return { ...signer, sign: (data: Uint8Array) => (signed++, signer.sign(data)) };
    });
    const { doc, signature, calls, mark } = await open({ mode: 'finish', signingKey }, answers);
    await mark();
    const finished = await signature.finish();
    expect(finished).toEqual({ status: 'incomplete', missing: [EMAIL], invalid: [] });
    expect(signingKey).toHaveBeenCalledTimes(1);
    expect(signed).toBe(0);
    // The form as it shows is asked once, before the key. The date is written before each
    // check, so both are of the form with it.
    expect(calls).toEqual([
      'setSigningDate',
      'commitDraftTexts',
      'validateValues',
      'setSigningDate',
      'commitDraftTexts',
      'validateConfirmed',
    ]);
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    expect(signature.isBusy()).toBe(false);
    // The prepared signing was cancelled: nothing is pending, and the document takes changes.
    expect(signature.getPending()).toBe(null);
    answers.confirmedMissing = [];
    expect((await signature.finish()).status).toBe('signed');
    expect(signed).toBe(1);
  });

  it('a value the prepared form holds and a rule refuses is not signed', async () => {
    const invalid = [{ field: QUANTITY, message: 'A quantity is a whole number' }];
    const { doc, signature, mark } = await open(
      { mode: 'finish', signingKey: signer },
      { confirmedInvalid: invalid },
    );
    await mark();
    expect(await signature.finish()).toEqual({ status: 'incomplete', missing: [], invalid });
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    expect(signature.getPending()).toBe(null);
  });

  it('a mark the form shows and the engine does not hold is no mark: the field is missing', async () => {
    // A mark placed while the signing was prepared is shown, and refused by the engine.
    const { doc, signature } = await open(
      { mode: 'finish', signingKey: signer },
      { shownMarked: true },
    );
    const finished = await signature.finish();
    expect(finished.status === 'incomplete' && finished.missing.map((field) => field.name)).toEqual(
      ['sig'],
    );
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    expect(signature.getPending()).toBe(null);
  });

  it('locks the fields the prepared form holds a value in: one filled in after the lock was chosen prepares again', async () => {
    // The form shows no filled field when the lock is chosen; the engine holds one.
    const { doc, signature, form, mark } = await open(
      { mode: 'finish', signingKey: signer },
      { shownFields: [] },
    );
    await mark();
    const finished = await signature.finish();
    expect(finished.status).toBe('signed');
    // Prepared with no lock, cancelled, and prepared again with the lock of the form it held.
    expect(form.validateConfirmed).toHaveBeenCalledTimes(2);
    const total = (await doc.forms.list()).fields.find((field) => field.name === 'group.total')!;
    expect(total.lockedBy).not.toBe(null);
  });

  it('gives up with conflict when the form keeps changing under the lock, and signs nothing', async () => {
    let signed = 0;
    const key = { ...signer, sign: (data: Uint8Array) => (signed++, signer.sign(data)) };
    // Every other read of the engine's form finds the filled field empty.
    const emptied = (held: FormSnapshot): FormSnapshot => ({
      ...held,
      fields: held.fields.map((field) =>
        field.name === 'group.total' ? ({ ...field, value: '' } as FormField) : field,
      ),
    });
    const { doc, signature, form, mark } = await open(
      { mode: 'finish', signingKey: key },
      { confirmedForm: (held, call) => (call % 2 === 1 ? emptied(held) : held) },
    );
    await mark();
    await expect(signature.finish()).rejects.toMatchObject({
      name: 'PluginError',
      code: 'conflict',
      capability: 'signature',
    });
    expect(form.validateConfirmed).toHaveBeenCalledTimes(3);
    expect(signed).toBe(0);
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    expect(signature.getPending()).toBe(null);
    expect(signature.isBusy()).toBe(false);
  });

  it('a lock of the call, and none, are taken as they are: the prepared form is not compared', async () => {
    const { signature, form, mark } = await open(
      { mode: 'finish', signingKey: signer },
      { shownFields: [] },
    );
    await mark();
    expect((await signature.finish({ lock: null })).status).toBe('signed');
    expect(form.validateConfirmed).toHaveBeenCalledTimes(1);
  });

  it('typed text the form refuses makes it incomplete, before the key is asked for', async () => {
    const signingKey = vi.fn(() => signer);
    const { doc, signature, form, calls, mark } = await open(
      { mode: 'finish', signingKey },
      { typingRefused: [QUANTITY] },
    );
    await mark();
    const finished = await signature.finish();
    // The field kept the value it had, which passes: the person meant another.
    expect(finished).toEqual({
      status: 'incomplete',
      missing: [],
      invalid: [{ field: QUANTITY, message: null }],
    });
    expect(calls).toEqual(['setSigningDate', 'commitDraftTexts', 'validateValues']);
    expect(signingKey).not.toHaveBeenCalled();
    expect(form.validateConfirmed).not.toHaveBeenCalled();
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
  });

  it('names a field once when its typed text is refused and its value is invalid too', async () => {
    const invalid = [{ field: QUANTITY, message: 'A quantity is a whole number' }];
    const { signature, mark } = await open(
      { mode: 'finish', signingKey: signer },
      { typingRefused: [QUANTITY], invalid },
    );
    await mark();
    expect(await signature.finish()).toEqual({ status: 'incomplete', missing: [], invalid });
  });

  it('stays busy while another operation ends during it', async () => {
    let handOver!: (key: TestSigner) => void;
    let asked!: () => void;
    const wasAsked = new Promise<void>((resolveAsked) => (asked = resolveAsked));
    const signingKey = () => {
      asked();
      return new Promise<TestSigner>((resolveKey) => (handOver = resolveKey));
    };
    const { signature, mark, reread } = await open({ mode: 'finish', signingKey });
    await mark();
    const finishing = signature.finish();
    await wasAsked;
    expect(signature.isBusy()).toBe(true);
    // A mark replaced while the key is asked for: its own busy bracket ends, `finish()`'s not.
    await signature.fillField(SIG, { source: BANDS_PNG });
    await reread();
    expect(signature.isBusy()).toBe(true);
    handOver(signer);
    expect((await finishing).status).toBe('signed');
    expect(signature.isBusy()).toBe(false);
  });

  it('rejects with what the key function rejects with, with nothing prepared', async () => {
    const signingKey = vi.fn(async () => {
      throw new Error('the person closed the PIN dialog');
    });
    const { doc, signature, form, mark } = await open({ mode: 'finish', signingKey });
    await mark();
    await expect(signature.finish()).rejects.toMatchObject({
      name: 'PluginError',
      message: 'the person closed the PIN dialog',
    });
    expect(form.validateValues).toHaveBeenCalledTimes(1);
    // The day of signing was written for the first check; nothing was prepared.
    expect(form.setSigningDate).toHaveBeenCalledTimes(1);
    expect(form.validateConfirmed).not.toHaveBeenCalled();
    expect(signature.getPending()).toBe(null);
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
  });

  it('lists the signature field as missing while it holds no mark, once', async () => {
    const unmarked = await open({ mode: 'finish', signingKey: signer });
    const first = await unmarked.signature.finish();
    expect(first.status === 'incomplete' && first.missing.map((field) => field.name)).toEqual([
      'sig',
    ]);

    // A required one is on the form's own list already.
    const own = (await unmarked.doc.forms.list()).fields.find((field) => field.name === 'sig')!;
    const required = await open({ mode: 'finish', signingKey: signer }, { missing: [own] });
    const second = await required.signature.finish();
    expect(second.status === 'incomplete' && second.missing).toEqual([own]);
  });

  it('passes on what the check rejects with, and signs nothing', async () => {
    const stuck = new PluginError('operation-failed', 'form', 'a script did not run to its end');
    const { doc, signature, form, mark } = await open(
      { mode: 'finish', signingKey: signer },
      { checkFails: stuck },
    );
    await mark();
    await expect(signature.finish()).rejects.toMatchObject({
      name: 'PluginError',
      code: 'operation-failed',
      message: 'a script did not run to its end',
    });
    expect(form.validateConfirmed).not.toHaveBeenCalled();
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
    expect(signature.isBusy()).toBe(false);
  });

  it('rejects when the date cannot be written: nothing is checked or signed', async () => {
    const { doc, signature, form, mark } = await open(
      { mode: 'finish', signingKey: signer },
      { dateFails: true },
    );
    await mark();
    await expect(signature.finish()).rejects.toMatchObject({
      name: 'PluginError',
      code: 'conflict',
      capability: 'signature',
      message: 'the date could not be written',
    });
    expect(form.validateValues).not.toHaveBeenCalled();
    expect((await doc.signatures.list()).signatures.every((each) => !each.signed)).toBe(true);
  });

  it('needs a key, as sign() does, before anything is checked', async () => {
    const { signature, form, mark } = await open({ mode: 'finish' });
    await mark();
    await expect(signature.finish()).rejects.toMatchObject({ code: 'invalid-input' });
    expect(form.validateValues).not.toHaveBeenCalled();
    expect(form.setSigningDate).not.toHaveBeenCalled();
    // A key given with the call is enough, in any mode.
    expect((await signature.finish({ signingKey: signer })).status).toBe('signed');
  });

  it('works in visual mode with a key of the call', async () => {
    const { signature, mark } = await open({ mode: 'visual' });
    await mark();
    expect((await signature.finish({ signingKey: signer })).status).toBe('signed');
  });

  it('rejects not-found with no field to sign, and for a field that is none', async () => {
    const { signature, form, mark } = await open({ mode: 'finish', signingKey: signer });
    await expect(
      signature.finish({ field: { kind: 'fqn', name: 'nobody' } }),
    ).rejects.toMatchObject({ code: 'not-found' });
    await mark();
    expect((await signature.finish()).status).toBe('signed');
    form.validateValues.mockClear();
    // Signed: nothing is left, and the field itself can't be finished again.
    expect(signature.canFinish()).toBe(false);
    await expect(signature.finish()).rejects.toMatchObject({ code: 'not-found' });
    await expect(signature.finish({ field: SIG })).rejects.toMatchObject({ code: 'conflict' });
    expect(form.validateValues).not.toHaveBeenCalled();
  });

  it('refuses a certification without the permission, before anything is checked', async () => {
    const doc = await engine.open(
      { kind: 'bytes', id: `finish-unit-${++openCount}`, bytes: base },
      { scope: ['doc.open', 'doc.forms.read', 'doc.forms.fill', 'doc.sign'] },
    );
    documents.push(doc);
    const sig = (await doc.forms.list()).fields.find((field) => field.name === 'sig')!;
    const form = {
      getFieldForWidget: () => null,
      get: () => sig,
      getSnapshot: () => ({}),
      getWidgets: () => [],
      validateValues: vi.fn(),
      setSigningDate: vi.fn(),
    };
    const ctx = createTestContext({
      id: 'signature',
      state: initialSignatureModel(),
      settings: {
        defaults: SIGNATURE_DEFAULTS,
        registered: { mode: 'finish', signingKey: signer } as SignatureConfig,
        whole: ['signingKey', 'timestampAuthority', 'revocation', 'trust'],
      },
      documentId: 'doc-1',
      doc,
      capabilities: [[FormToken, form]],
    });
    contexts.push(ctx);
    const signature = ctx.connect(createSignatureController(ctx));
    await signature.refresh();
    await expect(signature.finish({ certify: { permission: 2 } })).rejects.toMatchObject({
      code: 'permission-denied',
    });
    expect(form.validateValues).not.toHaveBeenCalled();
  });

  it('a signal that already fired leaves everything as it was', async () => {
    const { signature, form, mark } = await open({ mode: 'finish', signingKey: signer });
    await mark();
    const controller = new AbortController();
    controller.abort();
    await expect(signature.finish({ signal: controller.signal })).rejects.toMatchObject({
      code: 'operation-cancelled',
    });
    expect(form.validateValues).not.toHaveBeenCalled();
    expect(form.setSigningDate).not.toHaveBeenCalled();
    expect(signature.canFinish()).toBe(true);
  });
});
