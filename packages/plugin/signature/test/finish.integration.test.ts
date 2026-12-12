/**
 * Signing as the last step, with the real plugins on a real engine and the suite's test
 * certificates. A sender's contract has fields for two signers, each a group. In `finish` mode a
 * signer fills in their fields in any order, places their mark, replaces it and takes it out,
 * and seals their part with one `finish()`: the day of signing is written first and is inside
 * the signed revision, their fields are locked and the next signer's are not, and after the
 * next signer finished both signatures verify. Also here: a form with no groups, where
 * `finish()` locks the fields that hold a value and leaves the empty ones for whoever comes
 * next; the form checked again after the key was asked for; what is sealed being what was
 * checked (a rule that reads the day of signing, whichever way it reads it; text still being
 * typed, text the form refuses, also from a box left a moment ago; `busy` through the whole of
 * it); what the file holds when the signing fails after the date was written; a second
 * `finish()`, one that meets another or a signing prepared in two steps; `sign()` without a
 * mark; `sign()` and `prepareSignature()` with text still being typed; `sign()` cancelled while
 * the key is asked for; and a placed or removed mark as one step of the history.
 */
import { createKernel, timerClock } from '@embedpdf/core';
import { createQuickJsSandbox } from '@embedpdf/core-js-sandbox';
import {
  buildDetachedCms,
  createTestCertificateAuthority,
  createTestSigner,
  createTestTimestampAuthority,
  profileFor,
  type CmsSigner,
  type SignerPort,
  type TestSigner,
} from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import {
  BANDS_JPEG,
  BANDS_PNG,
  BARE_PAGE_FIXTURE_PDF,
  pdfOf,
} from '@embedpdf/engine-core/conformance';
import type { FormFieldRef, PageRef } from '@embedpdf/engine-core/runtime';
import { actionsPlugin } from '@embedpdf/plugin-actions';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { formPlugin } from '@embedpdf/plugin-form';
import { FormToken } from '@embedpdf/plugin-form/contract/host';
import { historyPlugin, HistoryToken } from '@embedpdf/plugin-history';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';

import { SignatureToken, type SignatureConfig } from '../src/contract';
import { signaturePlugin } from '../src/signature.plugin';

/** The local engine, whose documents also render a box's picture as raw pixels. */
type LocalEngine = Awaited<ReturnType<typeof createLocalEngine>>;
type LocalDocument = Awaited<ReturnType<LocalEngine['open']>>;

let engine: LocalEngine;
let dana: TestSigner;
let ada: TestSigner;
/** The contract as its sender left it: both signers' fields placed, nothing filled in. */
let contract: Uint8Array;
/** One person's form, with no groups. */
let plain: Uint8Array;
/** A form two people sign, with no groups: each has a name and a signature field. */
let pair: Uint8Array;
/** A loan whose return date may not come before the day it is signed, by a rule of the form. */
let loan: Uint8Array;
/** An expense report whose expense may not be dated after the day it is signed. */
let report: Uint8Array;

/** The return date is on or after the day of signing: a rule that reads another field. */
const NOT_BEFORE_SIGNING = {
  validate: {
    type: 'javascript' as const,
    script:
      'var signed = this.getField("signed").value;' +
      ' if (signed && event.value && String(event.value) < String(signed)) {' +
      ' app.alert("Return on or after the day of signing"); event.rc = false; }',
  },
};

/** An expense is dated on or before the day the report is signed. */
const NOT_AFTER_SIGNING = {
  validate: {
    type: 'javascript' as const,
    script:
      'var signed = this.getField("signed").value;' +
      ' if (signed && event.value && String(event.value) > String(signed)) {' +
      ' app.alert("An expense is dated on or before the day of signing"); event.rc = false; }',
  },
};

/**
 * A form with no groups whose signature field `sig` carries a lock of its own, on `named`.
 * `named` and `other` both hold a value.
 */
const OWN_LOCK_PDF = pdfOf([
  '<< /Type /Catalog /Pages 2 0 R /AcroForm << /Fields [4 0 R 5 0 R 6 0 R] ' +
    '/DA (/Helv 10 Tf 0 g) /DR << /Font << /Helv << /Type /Font /Subtype /Type1 ' +
    '/BaseFont /Helvetica >> >> >> >> >>',
  '<< /Type /Pages /Kids [3 0 R] /Count 1 >>',
  '<< /Type /Page /Parent 2 0 R /MediaBox [0 0 400 400] /Contents 7 0 R /Resources << >> ' +
    '/Annots [4 0 R 5 0 R 6 0 R] >>',
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (named) /V (in the lock) ' +
    '/Rect [20 340 180 360] /F 4 /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Widget /FT /Tx /T (other) /V (not in the lock) ' +
    '/Rect [200 340 380 360] /F 4 /P 3 0 R >>',
  '<< /Type /Annot /Subtype /Widget /FT /Sig /T (sig) /Rect [20 20 170 70] /F 4 /P 3 0 R ' +
    '/Lock << /Type /SigFieldLock /Action /Include /Fields [(named)] >> >>',
  '<< /Length 0 >>\nstream\n\nendstream',
]);

const ref = (name: string): FormFieldRef => ({ kind: 'fqn', name });

const SEE = ['doc.open', 'doc.render', 'doc.download', 'doc.forms.read'];
const scopeOf = (group: string): string[] => [
  ...SEE,
  `fields:fill:group=${group}`,
  `fields:sign:group=${group}`,
];

const DANA = { userId: 'u_381', displayName: 'Dana Smith', email: 'dana@fernquill.example' };
const ADA = { userId: 'u_204', displayName: 'Ada Lovelace', email: 'ada@fernquill.example' };

/** The day a signer starts, and the day they finish. */
const STARTED = { year: 2026, month: 11, day: 26 };
const FINISHED = { year: 2026, month: 11, day: 30 };

/** A form on one bare page, built with the engine as its author. */
async function build(
  fields: (page: PageRef) => readonly Record<string, unknown>[],
): Promise<Uint8Array> {
  const author = await engine.open(
    { kind: 'bytes', id: `author-${Math.random()}`, bytes: BARE_PAGE_FIXTURE_PDF.slice() },
    { scope: ['*'] },
  );
  try {
    const page = (await author.pages.list()).pages[0]!.ref;
    for (const field of fields(page)) await author.forms.create(field as never);
    return await author.download();
  } finally {
    await author.close();
  }
}

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  dana = await createTestSigner({ commonName: 'Dana Smith' });
  ada = await createTestSigner({ commonName: 'Ada Lovelace' });
  const box = (page: PageRef, x: number, y: number, width = 160, height = 22) => ({
    widgets: [{ page, rect: { x, y, width, height } }],
  });
  contract = await build((page) => [
    {
      kind: 'text',
      name: 'buyer.name',
      groupId: 'buyer',
      purpose: 'name',
      required: true,
      ...box(page, 20, 20),
    },
    {
      kind: 'text',
      name: 'buyer.date',
      groupId: 'buyer',
      purpose: 'date-signed',
      readOnly: true,
      format: { kind: 'date', pattern: 'dd/mm/yyyy' },
      ...box(page, 20, 50),
    },
    {
      kind: 'checkbox',
      name: 'buyer.agree',
      groupId: 'buyer',
      required: true,
      ...box(page, 20, 80, 16, 16),
    },
    { kind: 'text', name: 'buyer.notes', groupId: 'buyer', ...box(page, 20, 110) },
    {
      kind: 'signature',
      name: 'buyer.sig',
      groupId: 'buyer',
      purpose: 'signature',
      required: true,
      ...box(page, 20, 140, 150, 50),
    },
    {
      kind: 'text',
      name: 'seller.name',
      groupId: 'seller',
      purpose: 'name',
      required: true,
      ...box(page, 220, 20),
    },
    // No date format of its own: the day of signing is written as an ISO date.
    {
      kind: 'text',
      name: 'seller.date',
      groupId: 'seller',
      purpose: 'date-signed',
      readOnly: true,
      ...box(page, 220, 50),
    },
    {
      kind: 'signature',
      name: 'seller.sig',
      groupId: 'seller',
      purpose: 'signature',
      required: true,
      ...box(page, 220, 140, 150, 50),
    },
  ]);
  plain = await build((page) => [
    { kind: 'text', name: 'name', purpose: 'name', required: true, ...box(page, 20, 20) },
    { kind: 'text', name: 'date', purpose: 'date-signed', readOnly: true, ...box(page, 20, 50) },
    // Left empty by the signer.
    { kind: 'text', name: 'notes', ...box(page, 20, 80) },
    { kind: 'checkbox', name: 'agree', ...box(page, 20, 110, 16, 16) },
    // Not required: `finish()` still asks for its mark.
    { kind: 'signature', name: 'sig', ...box(page, 20, 140, 150, 50) },
  ]);
  pair = await build((page) => [
    { kind: 'text', name: 'first.name', required: true, ...box(page, 20, 20) },
    { kind: 'signature', name: 'first.sig', ...box(page, 20, 140, 150, 50) },
    { kind: 'text', name: 'second.name', ...box(page, 220, 20) },
    { kind: 'signature', name: 'second.sig', ...box(page, 220, 140, 150, 50) },
  ]);
  loan = await build((page) => [
    { kind: 'text', name: 'borrower', required: true, ...box(page, 20, 20) },
    { kind: 'text', name: 'signed', purpose: 'date-signed', readOnly: true, ...box(page, 20, 50) },
    {
      kind: 'text',
      name: 'return',
      required: true,
      actions: NOT_BEFORE_SIGNING,
      ...box(page, 20, 80),
    },
    { kind: 'signature', name: 'sig', ...box(page, 20, 140, 150, 50) },
  ]);
  report = await build((page) => [
    { kind: 'text', name: 'employee', required: true, ...box(page, 20, 20) },
    { kind: 'text', name: 'signed', purpose: 'date-signed', readOnly: true, ...box(page, 20, 50) },
    {
      kind: 'text',
      name: 'expense',
      required: true,
      actions: NOT_AFTER_SIGNING,
      ...box(page, 20, 80),
    },
    { kind: 'signature', name: 'sig', ...box(page, 20, 140, 150, 50) },
  ]);
});
afterAll(async () => {
  await engine.destroy();
});

interface BootOptions {
  readonly scope?: readonly string[];
  readonly identity?: Record<string, string>;
  readonly config?: SignatureConfig;
  /** Whether the document's scripts run: the actions plugin with JavaScript on. */
  readonly scripts?: boolean;
  /** Called each time a script realm is started: a check of the form's values starts its own. */
  readonly onScriptRealm?: () => void;
  /**
   * Whether each answer of the engine arrives in a task of its own, as a worker's does
   * ({@link answeringInTasks}).
   */
  readonly answersInTasks?: boolean;
}

const isThenable = (value: unknown): value is PromiseLike<unknown> =>
  value !== null &&
  (typeof value === 'object' || typeof value === 'function') &&
  typeof (value as { then?: unknown }).then === 'function';

/**
 * The document as an engine in a worker answers it: each answer arrives in a task of its own,
 * in the order the engine gave them. The engine of this suite runs in the test's own thread and
 * answers within a task, so a read that an event starts lands before the call that awaited the
 * event's write has gone on. With a worker that read takes another round trip, and the call
 * goes on first. Events are published as the engine publishes them; `abort()` is kept.
 */
function answeringInTasks<Handle extends object>(handle: Handle): Handle {
  const wrapped = new WeakMap<object, object>();
  const later = <Value>(pending: PromiseLike<Value>): Promise<Value> => {
    const answered = new Promise<Value>((resolve, reject) => {
      pending.then(
        (value) => setTimeout(() => resolve(value), 0),
        (error: unknown) => setTimeout(() => reject(error), 0),
      );
    });
    const { abort } = pending as { abort?: (reason?: unknown) => void };
    if (typeof abort === 'function') {
      Object.defineProperty(answered, 'abort', {
        value: (reason?: unknown) => abort.call(pending, reason),
      });
    }
    return answered;
  };
  const wrap = (value: unknown, owner: object): unknown => {
    if (typeof value === 'function') {
      const call = value as (...args: unknown[]) => unknown;
      return (...args: unknown[]) => {
        const result = call.apply(owner, args);
        return isThenable(result) ? later(result) : wrap(result, owner);
      };
    }
    const service =
      value !== null &&
      typeof value === 'object' &&
      !isThenable(value) &&
      !ArrayBuffer.isView(value) &&
      !(value instanceof ArrayBuffer) &&
      !Array.isArray(value);
    return service ? proxyOf(value) : value;
  };
  const proxyOf = (target: object): object => {
    let proxy = wrapped.get(target);
    if (!proxy) {
      proxy = new Proxy(target, {
        get: (inner, prop) => wrap(Reflect.get(inner, prop, inner), inner),
      });
      wrapped.set(target, proxy);
    }
    return proxy;
  };
  return proxyOf(handle) as Handle;
}

async function boot(bytes: Uint8Array, options: BootOptions = {}) {
  let opened: LocalDocument | null = null;
  /** The day the host's calendar says, which a test moves on. */
  const calendar = { today: STARTED };
  /** Set to make the document's next change fail once, as when the connection drops. */
  const connection = { dropsNext: false };
  /** What the kernel was told went wrong. */
  const reports: unknown[] = [];
  /**
   * Set to hold the answer to every read of the whole form from then on, until it is released:
   * `asked` resolves when the first such read is asked for.
   */
  let failNextRead = false;
  const formReads: { held: { release: Promise<void>; asked(): void } | null } = { held: null };
  /** The document's form service, whose `list()` answers once a hold on it is released. */
  const holding = <Service extends object>(service: Service): Service =>
    new Proxy(service, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        if (typeof value !== 'function') return value;
        const call = value as (...args: unknown[]) => unknown;
        if (prop !== 'list') return call.bind(target);
        return (...args: unknown[]) => {
          if (failNextRead) {
            failNextRead = false;
            return Promise.reject(new Error('form unavailable'));
          }
          const { held } = formReads;
          if (!held) return call.apply(target, args);
          held.asked();
          return held.release.then(() => call.apply(target, args));
        };
      },
    });
  /** The document as the plugins get it: its `apply()` fails when the test says so. */
  const flaky = <Handle extends object>(handle: Handle): Handle =>
    new Proxy(handle, {
      get(target, prop) {
        const value = Reflect.get(target, prop, target) as unknown;
        if (prop === 'forms') return holding(value as object);
        if (typeof value !== 'function') return value;
        const call = value as (...args: unknown[]) => unknown;
        if (prop === 'apply') {
          return (...args: unknown[]) => {
            if (!connection.dropsNext) return call.apply(target, args);
            connection.dropsNext = false;
            return Promise.reject(new Error('the connection dropped'));
          };
        }
        // A handle with a call's facts is the same document.
        if (prop === 'with')
          return (...args: unknown[]) => flaky(call.apply(target, args) as object);
        return call.bind(target);
      },
    });
  const capturing = new Proxy(engine, {
    get(target, prop) {
      if (prop === 'open') {
        return async (...args: Parameters<LocalEngine['open']>) => {
          opened = await target.open(...args);
          return flaky(options.answersInTasks ? answeringInTasks(opened) : opened);
        };
      }
      const value = Reflect.get(target, prop, target) as unknown;
      return typeof value === 'function' ? (value as () => unknown).bind(target) : value;
    },
  });
  const kernel = createKernel({
    clock: { ...timerClock, today: () => calendar.today },
    report: (error) => {
      reports.push(error);
      console.error('[kernel]', error);
    },
    engine: capturing,
    plugins: [
      interactionPlugin(),
      ...(options.scripts
        ? [
            actionsPlugin({
              javascript: {
                enabled: true,
                sandboxFactory: () => {
                  options.onScriptRealm?.();
                  return createQuickJsSandbox();
                },
              },
            }),
          ]
        : []),
      annotationPlugin(),
      formPlugin(),
      historyPlugin(),
      signaturePlugin({ mode: 'finish', ...options.config }),
    ],
  });
  const id = `finish-${Math.random()}`;
  await kernel.documents.open({ kind: 'bytes', id, bytes: bytes.slice() }, {
    scope: options.scope ?? ['*'],
    identity: options.identity ?? {},
  } as never);
  const doc = opened as LocalDocument | null;
  if (!doc) throw new Error('the document did not open');
  const form = kernel.capability(FormToken);
  const signature = kernel.capability(SignatureToken);
  const history = kernel.capability(HistoryToken);
  await form.refresh();
  await signature.refresh();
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
  /** What a field holds, as the form shows it. */
  const valueOf = (name: string): unknown => {
    const field = form.get(ref(name));
    return field && 'value' in field ? field.value : null;
  };
  /** Whether a mark is drawn in a signature field's box. */
  const marked = (name: string): boolean =>
    form.getWidgets(ref(name)).some((widget) => widget.hasMark);
  /** The picture a field's box draws, as the engine has it now. */
  const pictureOf = async (name: string): Promise<Uint8Array> => {
    const row = form.getWidgets(ref(name))[0]!;
    const { appearances } = await doc
      .page(row.ref.page)
      .forms.renderAppearancesRaw({ viewport: { kind: 'scale', scale: 1 } });
    const own = appearances.find(
      (each) =>
        each.mode === 'normal' &&
        each.ref.kind === 'objectNumber' &&
        row.ref.kind === 'objectNumber' &&
        each.ref.objectNumber === row.ref.objectNumber,
    );
    return own ? new Uint8Array(own.raster.data) : new Uint8Array();
  };
  /** A field's value in the bytes a signature covers, read on their own. */
  const sealedValueOf = async (signed: FormFieldRef, name: string): Promise<unknown> => {
    const bytes = await signature.readRevision(signed);
    const revision = await engine.open(
      { kind: 'bytes', id: `revision-${Math.random()}`, bytes },
      { scope: ['*'] },
    );
    try {
      const field = await revision.forms.get(ref(name));
      return 'value' in field ? field.value : null;
    } finally {
      await revision.close();
    }
  };
  return {
    kernel,
    doc,
    form,
    signature,
    history,
    calendar,
    connection,
    reports,
    failNextFormRead: () => {
      failNextRead = true;
    },
    /**
     * Hold the answer to every read of the whole form from now on. Resolves how to wait for the
     * first such read to be asked for, and how to let them all answer.
     */
    holdFormReads: (): { asked: Promise<void>; release(): void } => {
      let release!: () => void;
      let asked!: () => void;
      const reached = new Promise<void>((resolve) => (asked = resolve));
      formReads.held = { release: new Promise<void>((resolve) => (release = resolve)), asked };
      return {
        asked: reached,
        release: () => {
          formReads.held = null;
          release();
        },
      };
    },
    close: () => kernel.documents.close(id),
    undo: () => step('undo'),
    redo: () => step('redo'),
    valueOf,
    marked,
    pictureOf,
    sealedValueOf,
    download: () => kernel.documents.download(id),
    /** Close the session, once the judgement a signing started has ended. */
    destroy: async () => {
      if (signature.listSignatures().length > 0) await signature.validate().catch(() => undefined);
      await kernel.destroy();
    },
  };
}

/** Each field's lock, by name: whether a signature locked it. */
const lockedOf = (session: Awaited<ReturnType<typeof boot>>): Record<string, boolean> =>
  Object.fromEntries(
    session.form.list().map((field) => [field.name, field.lockedBy !== null] as const),
  );

/** Let `count` tasks pass: an answer that arrives in a task of its own has arrived by then. */
const tasks = async (count: number): Promise<void> => {
  for (let passed = 0; passed < count; passed += 1) {
    await new Promise((resolve) => setTimeout(resolve, 0));
  }
};

const sameBytes = (left: Uint8Array, right: Uint8Array): boolean =>
  left.length === right.length && left.every((byte, at) => byte === right[at]);

/** A key that refuses to sign. */
const refusingKey: SignerPort = {
  kind: 'cms',
  sign: async () => {
    throw new Error('the key refused');
  },
};

/** A timestamp authority that never answers with a token. */
const silentAuthority: CmsSigner = {
  kind: 'cms',
  sign: async () => {
    throw new Error('the authority did not answer');
  },
};

describe('two signers, each sealing their part as the last step', () => {
  /** The file after the buyer finished: what the seller opens. */
  let afterBuyer: Uint8Array;

  it('a signer fills in any order, changes their mark, and seals everything with one call', async () => {
    const session = await boot(contract, {
      scope: scopeOf('buyer'),
      identity: DANA,
      config: { signingKey: dana },
    });
    try {
      const { form, signature, calendar, valueOf, marked } = session;
      expect(signature.getMode()).toBe('finish');
      expect(signature.canFinish()).toBe(true);
      // Everyone's unsigned fields are listed; one of them is this signer's.
      expect(signature.listUnsignedFields()).toHaveLength(2);

      // The values the session knows are written when the signer starts.
      await form.prefill();
      expect(valueOf('buyer.name')).toBe('Dana Smith');
      expect(valueOf('buyer.date')).toBe('26/11/2026');

      // A mark is drawn in, and nothing is sealed or locked.
      const placed = await signature.placeMark({ source: BANDS_PNG }, { field: ref('buyer.sig') });
      expect(placed.status).toBe('filled');
      expect(marked('buyer.sig')).toBe(true);
      expect(signature.listSignatures()).toEqual([]);
      expect(form.get(ref('buyer.name'))!.lockedBy).toBe(null);
      expect(signature.canFill(ref('buyer.sig'))).toBe(true);

      // A required box is still open: nothing is written, and the answer says what is left.
      const early = await signature.finish();
      expect(early).toMatchObject({ status: 'incomplete', invalid: [] });
      expect(early.status === 'incomplete' && early.missing.map((field) => field.name)).toEqual([
        'buyer.agree',
      ]);
      expect(signature.listSignatures()).toEqual([]);
      expect(valueOf('buyer.date')).toBe('26/11/2026');

      // The mark is replaced, taken out, and placed again; the other fields in any order.
      await signature.placeMark({ source: BANDS_JPEG }, { field: ref('buyer.sig') });
      expect(marked('buyer.sig')).toBe(true);
      await signature.clearField(ref('buyer.sig'));
      expect(marked('buyer.sig')).toBe(false);
      await form.setValue(ref('buyer.agree'), { checked: true });
      const unmarked = await signature.finish();
      expect(
        unmarked.status === 'incomplete' && unmarked.missing.map((field) => field.name),
      ).toEqual(['buyer.sig']);
      await form.setValue(ref('buyer.notes'), { value: 'Deliver on a weekday' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('buyer.sig') });
      const drawn = await session.pictureOf('buyer.sig');

      // They finish four days after they started.
      calendar.today = FINISHED;
      const finished = await signature.finish({ signer: { reason: 'I agree to the terms' } });
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(form.get(finished.field)!.name).toBe('buyer.sig');
      expect(finished.result.signature).toMatchObject({
        signed: true,
        coverage: 'whole-revision',
        signer: { name: 'Dana Smith', reason: 'I agree to the terms' },
      });
      expect(signature.isBusy()).toBe(false);

      // The day of signing is what the field holds, in its own format, inside what was signed.
      expect(valueOf('buyer.date')).toBe('30/11/2026');
      expect(await session.sealedValueOf(finished.field, 'buyer.date')).toBe('30/11/2026');
      expect(await session.sealedValueOf(finished.field, 'buyer.notes')).toBe(
        'Deliver on a weekday',
      );
      // The mark they placed is what the signed field shows.
      expect(sameBytes(await session.pictureOf('buyer.sig'), drawn)).toBe(true);

      // Their fields are final, and the next signer's are open.
      for (const name of ['buyer.name', 'buyer.date', 'buyer.agree', 'buyer.notes']) {
        expect(form.get(ref(name))!.lockedBy).not.toBe(null);
      }
      for (const name of ['seller.name', 'seller.date', 'seller.sig']) {
        expect(form.get(ref(name))!.lockedBy).toBe(null);
      }
      await expect(form.setValue(ref('buyer.date'), { value: '01/01/2027' })).rejects.toMatchObject(
        { code: 'permission-denied' },
      );
      expect(valueOf('buyer.date')).toBe('30/11/2026');
      for (const name of ['buyer.name', 'buyer.date', 'buyer.agree', 'buyer.notes']) {
        expect(form.canFill(ref(name))).toBe(false);
      }
      expect(form.canFill(ref('seller.name'))).toBe(false);
      expect(signature.canSign(ref('seller.sig'))).toBe(false);
      // The locked fields are nobody's to fill in now; the signed field is what is left, filled.
      const left = form.validate();
      expect(left).toMatchObject({ valid: true, missing: [] });
      expect(left.required.map((field) => field.name)).toEqual(['buyer.sig']);

      // There is nothing left for them to seal.
      expect(signature.canFinish()).toBe(false);
      expect(signature.listUnsignedFields()).toHaveLength(1);
      await expect(signature.finish()).rejects.toMatchObject({ code: 'not-found' });
      await expect(signature.finish({ field: ref('buyer.sig') })).rejects.toMatchObject({
        code: 'conflict',
      });
      await expect(signature.finish({ field: ref('seller.sig') })).rejects.toMatchObject({
        code: 'permission-denied',
      });

      const analysis = await signature.analyzeChanges({
        since: { signatureIndex: finished.result.signature.index },
      });
      expect(analysis.verdict).toBe('unchanged');
      afterBuyer = await session.download();
    } finally {
      await session.destroy();
    }
  });

  it('the next signer finishes the same way, and the first signature still verifies', async () => {
    const session = await boot(afterBuyer, {
      scope: scopeOf('seller'),
      identity: ADA,
      // The app trusts both signers' certificates, so a signature that holds reads `valid`.
      config: {
        signingKey: ada,
        trust: { anchors: async () => [dana.certificate, ada.certificate] },
      },
    });
    try {
      const { form, signature, calendar, valueOf } = session;
      calendar.today = FINISHED;
      // The buyer's part is final for the seller too, and the seller's own is open.
      expect(form.get(ref('buyer.name'))!.lockedBy).not.toBe(null);
      expect(signature.canFinish()).toBe(true);
      expect(form.validate().required.map((field) => field.name)).toEqual([
        'seller.name',
        'seller.sig',
      ]);

      await form.prefill();
      await signature.placeMark({ source: BANDS_JPEG }, { field: ref('seller.sig') });
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(form.get(finished.field)!.name).toBe('seller.sig');
      // No date format of its own: an ISO date.
      expect(valueOf('seller.date')).toBe('2026-11-30');
      expect(valueOf('buyer.date')).toBe('30/11/2026');

      // Both signatures verify, and what the seller did is what a later signer may do.
      const verdicts = await signature.validate({ until: 'persisted' });
      expect(verdicts.map((verdict) => [verdict.signature.fieldName, verdict.summary])).toEqual([
        ['buyer.sig', 'valid'],
        ['seller.sig', 'valid'],
      ]);
      expect(verdicts.map((verdict) => verdict.integrity)).toEqual(['valid', 'valid']);
      const first = verdicts[0]!.signature.index;
      expect((await signature.analyzeChanges({ since: { signatureIndex: first } })).verdict).toBe(
        'permitted',
      );
      expect(signature.canFinish()).toBe(false);
      expect(signature.listUnsignedFields()).toEqual([]);
    } finally {
      await session.destroy();
    }
  });
});

describe('a signer who also holds doc.sign', () => {
  it('still signs their own group’s field only, and is the one finish() picks', async () => {
    const session = await boot(contract, {
      scope: [...scopeOf('buyer'), 'doc.sign'],
      identity: DANA,
      config: { signingKey: dana },
    });
    try {
      const { form, signature } = session;
      expect(signature.canSign(ref('buyer.sig'))).toBe(true);
      expect(signature.canSign(ref('seller.sig'))).toBe(false);
      await expect(signature.finish({ field: ref('seller.sig') })).rejects.toMatchObject({
        code: 'permission-denied',
      });
      await form.prefill();
      await form.setValue(ref('buyer.agree'), { checked: true });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('buyer.sig') });
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(form.get(finished.field)!.name).toBe('buyer.sig');
      expect(form.get(ref('seller.name'))!.lockedBy).toBe(null);
    } finally {
      await session.destroy();
    }
  });
});

describe('a form with no groups', () => {
  const trusting = (key: TestSigner): SignatureConfig => ({
    signingKey: key,
    trust: { anchors: async () => [dana.certificate, ada.certificate] },
  });
  it('one person fills in, marks and finishes: the fields that hold a value are locked, the empty ones stay open', async () => {
    const session = await boot(plain, { identity: DANA, config: trusting(dana) });
    try {
      const { form, signature, history, calendar, valueOf } = session;
      await form.prefill();
      expect(form.validate().missing).toEqual([]);
      // Nothing is missing for the form, and `finish()` still signs no empty box.
      const unmarked = await signature.finish();
      expect(
        unmarked.status === 'incomplete' && unmarked.missing.map((field) => field.name),
      ).toEqual(['sig']);
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      expect(history.canUndo()).toBe(true);
      calendar.today = FINISHED;
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(valueOf('date')).toBe('2026-11-30');
      expect(await session.sealedValueOf(finished.field, 'date')).toBe('2026-11-30');
      expect(signature.canFinish()).toBe(false);
      // A signing is final: the steps before it, the mark and the date among them, are gone.
      expect(history.canUndo()).toBe(false);

      // What the person signed is final: their name, and the day of signing written last.
      expect(lockedOf(session)).toEqual({
        name: true,
        date: true,
        notes: false,
        agree: false,
        sig: false,
      });
      for (const name of ['name', 'date']) {
        await expect(form.setValue(ref(name), { value: 'changed' })).rejects.toMatchObject({
          code: 'permission-denied',
        });
      }
      expect(valueOf('name')).toBe('Dana Smith');
      expect(valueOf('date')).toBe('2026-11-30');

      // What they left empty takes a value later, and the signature still verifies.
      expect((await form.setValue(ref('notes'), { value: 'added later' })).status).toBe('applied');
      expect((await form.setValue(ref('agree'), { checked: true })).status).toBe('applied');
      const [verdict] = await signature.validate();
      expect(verdict).toMatchObject({ summary: 'valid', integrity: 'valid' });
      expect(verdict!.modifications.verdict).toBe('permitted');
    } finally {
      await session.destroy();
    }
  });

  it('the room reserved for the signature is the one the call asks for', async () => {
    const session = await boot(plain, { identity: DANA, config: trusting(dana) });
    try {
      const { form, signature, calendar } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      calendar.today = FINISHED;
      const finished = await signature.finish({ contentsSizeBytes: 32768 });
      if (finished.status !== 'signed') throw new Error('not signed');
      // The gap the byte range leaves around `/Contents`, without its brackets, as hex digits.
      const [start, firstLength, secondStart] = finished.result.signature.byteRange!;
      expect((secondStart - start - firstLength - 2) / 2).toBe(32768);
      const [verdict] = await signature.validate();
      expect(verdict).toMatchObject({ summary: 'valid', integrity: 'valid' });
    } finally {
      await session.destroy();
    }
  });

  it('two people sign one after the other: the second fills in what the first left, and both verify', async () => {
    let afterFirst: Uint8Array;
    const first = await boot(pair, { identity: DANA, config: trusting(dana) });
    try {
      const { form, signature } = first;
      await form.setValue(ref('first.name'), { value: 'Dana Smith' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('first.sig') });
      // Two fields are theirs to sign: the first in document order is the one.
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(form.get(finished.field)!.name).toBe('first.sig');
      expect(lockedOf(first)).toEqual({
        'first.name': true,
        'first.sig': false,
        'second.name': false,
        'second.sig': false,
      });
      // The other signature field is not locked, so it can still be signed.
      expect(signature.canSign(ref('second.sig'))).toBe(true);
      expect(signature.canFinish()).toBe(true);
      afterFirst = await first.download();
    } finally {
      await first.destroy();
    }

    const second = await boot(afterFirst, { identity: ADA, config: trusting(ada) });
    try {
      const { form, signature } = second;
      await expect(
        form.setValue(ref('first.name'), { value: 'Someone else' }),
      ).rejects.toMatchObject({ code: 'permission-denied' });
      await form.setValue(ref('second.name'), { value: 'Ada Lovelace' });
      await signature.placeMark({ source: BANDS_JPEG }, { field: ref('second.sig') });
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(form.get(finished.field)!.name).toBe('second.sig');
      expect(lockedOf(second)).toMatchObject({ 'first.name': true, 'second.name': true });

      const verdicts = await signature.validate({ until: 'persisted' });
      expect(verdicts.map((verdict) => [verdict.signature.fieldName, verdict.summary])).toEqual([
        ['first.sig', 'valid'],
        ['second.sig', 'valid'],
      ]);
      const analysis = await signature.analyzeChanges({
        since: { signatureIndex: verdicts[0]!.signature.index },
      });
      expect(analysis.verdict).toBe('permitted');
      expect(signature.canFinish()).toBe(false);
    } finally {
      await second.destroy();
    }
  });

  it('`lock: null` adds no lock of its own: nothing is locked here, and a group still is', async () => {
    const session = await boot(plain, { identity: DANA, config: trusting(dana) });
    try {
      const { form, signature } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      expect((await signature.finish({ lock: null })).status).toBe('signed');
      expect(Object.values(lockedOf(session))).toEqual([false, false, false, false, false]);
      expect((await form.setValue(ref('name'), { value: 'Changed' })).status).toBe('applied');
    } finally {
      await session.destroy();
    }

    // A field in a group: the engine's own lock on the group is not `finish()`'s to take away.
    const grouped = await boot(contract, {
      scope: scopeOf('buyer'),
      identity: DANA,
      config: trusting(dana),
    });
    try {
      const { form, signature } = grouped;
      await form.prefill();
      await form.setValue(ref('buyer.agree'), { checked: true });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('buyer.sig') });
      expect((await signature.finish({ lock: null })).status).toBe('signed');
      expect(form.get(ref('buyer.name'))!.lockedBy).not.toBe(null);
      expect(form.get(ref('seller.name'))!.lockedBy).toBe(null);
    } finally {
      await grouped.destroy();
    }
  });

  it('a call names its own lock, and that is the lock', async () => {
    const session = await boot(plain, { identity: DANA, config: trusting(dana) });
    try {
      const { form, signature } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      const named = await signature.finish({ lock: { action: 'include', fields: ['notes'] } });
      expect(named.status).toBe('signed');
      // Only what the call named: the empty field, and neither of the filled ones.
      expect(lockedOf(session)).toEqual({
        name: false,
        date: false,
        notes: true,
        agree: false,
        sig: false,
      });
    } finally {
      await session.destroy();
    }

    const all = await boot(plain, { identity: DANA, config: trusting(dana) });
    try {
      const { form, signature } = all;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      const finished = await signature.finish({ lock: { action: 'all', fields: [] } });
      expect(finished.status).toBe('signed');
      expect(lockedOf(all)).toMatchObject({ name: true, date: true, notes: true, agree: true });
      await expect(form.setValue(ref('notes'), { value: 'too late' })).rejects.toMatchObject({
        code: 'permission-denied',
      });
    } finally {
      await all.destroy();
    }
  });

  it('a signature field that carries a lock of its own keeps it: finish() adds none', async () => {
    const session = await boot(OWN_LOCK_PDF, { identity: DANA, config: trusting(dana) });
    try {
      const { form, signature } = session;
      expect(signature.getSignature(ref('sig'))!.lock).toEqual({
        action: 'include',
        fields: ['named'],
      });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      expect((await signature.finish()).status).toBe('signed');
      // The field's own lock decides: `other` holds a value too, and stays open.
      expect(lockedOf(session)).toEqual({ named: true, other: false, sig: false });
      expect((await form.setValue(ref('other'), { value: 'still open' })).status).toBe('applied');
    } finally {
      await session.destroy();
    }
  });
});

describe('the form is checked again once the key is in hand', () => {
  /** A key the app hands over when the test says so, as when it asks the signer for a PIN. */
  const lateKey = () => {
    let asked!: () => void;
    let give!: (key: SignerPort) => void;
    let refuse!: (error: Error) => void;
    const wasAsked = new Promise<void>((resolveAsked) => (asked = resolveAsked));
    const signingKey = () => {
      asked();
      return new Promise<SignerPort>((resolveKey, rejectKey) => {
        give = resolveKey;
        refuse = rejectKey;
      });
    };
    return {
      signingKey,
      wasAsked,
      give: (key: SignerPort) => give(key),
      refuse: () => refuse(new Error('no PIN')),
    };
  };
  const ready = async (signingKey: () => Promise<SignerPort>) => {
    const session = await boot(contract, {
      scope: scopeOf('buyer'),
      identity: DANA,
      config: { signingKey },
    });
    await session.form.prefill();
    await session.form.setValue(ref('buyer.agree'), { checked: true });
    await session.signature.placeMark({ source: BANDS_PNG }, { field: ref('buyer.sig') });
    session.calendar.today = FINISHED;
    return session;
  };

  it('a required field emptied while the key was asked for makes it incomplete, with nothing signed', async () => {
    const key = lateKey();
    const session = await ready(key.signingKey);
    try {
      const { form, signature, valueOf } = session;
      const finishing = signature.finish();
      // The form was complete, so the key is asked for. The day of signing is written by
      // then: the first check was of the form with it.
      await key.wasAsked;
      expect(valueOf('buyer.date')).toBe('30/11/2026');
      expect(signature.isBusy()).toBe(true);
      expect((await form.setValue(ref('buyer.name'), { value: '' })).status).toBe('applied');
      key.give(dana);
      const result = await finishing;
      expect(result.status === 'incomplete' && result.missing.map((field) => field.name)).toEqual([
        'buyer.name',
      ]);
      expect(signature.listSignatures()).toEqual([]);
      expect(form.get(ref('buyer.agree'))!.lockedBy).toBe(null);
      expect(valueOf('buyer.date')).toBe('30/11/2026');
      expect(signature.isBusy()).toBe(false);
    } finally {
      await session.destroy();
    }
  });

  it('a value changed while the key was asked for is checked, and signed as it is then', async () => {
    const key = lateKey();
    const session = await ready(key.signingKey);
    try {
      const { form, signature } = session;
      const finishing = signature.finish();
      await key.wasAsked;
      await form.setValue(ref('buyer.notes'), { value: 'Added while the key was asked for' });
      key.give(dana);
      const result = await finishing;
      if (result.status !== 'signed') throw new Error('not signed');
      expect(await session.sealedValueOf(result.field, 'buyer.notes')).toBe(
        'Added while the key was asked for',
      );
    } finally {
      await session.destroy();
    }
  });

  it('a key that is not handed over rejects, with the day of signing written and nothing prepared', async () => {
    const key = lateKey();
    const session = await ready(key.signingKey);
    try {
      const { signature, valueOf } = session;
      const finishing = signature.finish();
      await key.wasAsked;
      key.refuse();
      await expect(finishing).rejects.toMatchObject({ name: 'PluginError', message: 'no PIN' });
      // It is today's date, and the next `finish()` writes it again.
      expect(valueOf('buyer.date')).toBe('30/11/2026');
      expect(signature.getPending()).toBe(null);
      expect(signature.listSignatures()).toEqual([]);
      expect(signature.isBusy()).toBe(false);
      expect(signature.canFinish()).toBe(true);
    } finally {
      await session.destroy();
    }
  });
});

/**
 * A change made while `finish()` runs, at every moment a probe can reach. The last check is
 * made once the engine has prepared the signing and refuses every change, so each such change
 * either comes before the prepare, and is checked, or after it, and is refused.
 */
describe('a change made while finish() runs', () => {
  /** How a write ended: its status, or the code it rejected with. */
  const ended = (write: Promise<{ status: string } | void>): Promise<string> =>
    write.then(
      (result) => (result ? result.status : 'applied'),
      (error: { code?: string }) => String(error.code),
    );

  /** A key that makes `change` after `ticks` promise ticks from the moment it is handed over. */
  const keyThenChange = (ticks: number, change: () => void) => (): SignerPort => {
    let wait = Promise.resolve();
    for (let tick = 0; tick < ticks; tick += 1) wait = wait.then(() => undefined);
    void wait.then(change);
    return dana;
  };

  /** A change a callback makes later: whether it was made, and how it ended. */
  const laterChange = () => {
    let made: Promise<string> | null = null;
    return {
      make: (change: Promise<string>): void => void (made = change),
      wasMade: (): boolean => made !== null,
      ended: (): Promise<string> => made ?? Promise.resolve('not made'),
    };
  };

  /** The furthest tick tried: past the engine's prepare, where every change is refused. */
  const TICKS = 60;

  it('a required field emptied at any tick after the key is never signed empty', async () => {
    const seen = new Set<string>();
    for (let ticks = 0; ticks <= TICKS; ticks += 1) {
      const late = laterChange();
      const session = await boot(plain, {
        identity: DANA,
        config: {
          signingKey: keyThenChange(ticks, () => {
            late.make(ended(session.form.setValue(ref('name'), { value: '' })));
          }),
        },
      });
      try {
        const { form, signature } = session;
        await form.prefill();
        await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
        const finished = await signature.finish();
        const write = await late.ended();
        if (finished.status === 'signed') {
          // Signed: the name is in what the signature covers, and the late write was refused.
          expect(await session.sealedValueOf(finished.field, 'name')).toBe('Dana Smith');
          expect(write).toBe('conflict');
          expect(session.valueOf('name')).toBe('Dana Smith');
        } else {
          // Not signed: the write came first, and the check saw it.
          expect(finished.missing.map((field) => field.name)).toEqual(['name']);
          expect(write).toBe('applied');
          expect(signature.listSignatures()).toEqual([]);
          expect(signature.getPending()).toBe(null);
        }
        seen.add(`${finished.status}, the write ${write}`);
      } finally {
        await session.destroy();
      }
    }
    // The ticks tried reach both sides of the prepare.
    expect([...seen].sort()).toEqual([
      'incomplete, the write applied',
      'signed, the write conflict',
    ]);
  }, 120_000);

  it('a field filled in at any tick after the key is locked when it is signed, and open when it is not', async () => {
    const seen = new Set<string>();
    for (let ticks = 0; ticks <= TICKS; ticks += 1) {
      const late = laterChange();
      const session = await boot(plain, {
        identity: DANA,
        config: {
          signingKey: keyThenChange(ticks, () => {
            late.make(ended(session.form.setValue(ref('notes'), { value: 'added late' })));
          }),
        },
      });
      try {
        const { form, signature } = session;
        await form.prefill();
        await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
        const finished = await signature.finish();
        if (finished.status !== 'signed') throw new Error('not signed');
        const write = await late.ended();
        const sealed = await session.sealedValueOf(finished.field, 'notes');
        const locked = form.get(ref('notes'))!.lockedBy !== null;
        // What the signature covers and what it locks are of one form.
        expect([write, sealed, locked]).toEqual(
          write === 'applied' ? ['applied', 'added late', true] : ['conflict', '', false],
        );
        seen.add(write);
      } finally {
        await session.destroy();
      }
    }
    expect([...seen].sort()).toEqual(['applied', 'conflict']);
  }, 120_000);

  it('a mark taken out at any tick after the key is never signed without', async () => {
    const seen = new Set<string>();
    for (let ticks = 0; ticks <= TICKS; ticks += 1) {
      const late = laterChange();
      const session = await boot(plain, {
        identity: DANA,
        config: {
          signingKey: keyThenChange(ticks, () => {
            late.make(ended(session.signature.clearField(ref('sig'))));
          }),
        },
      });
      try {
        const { form, signature } = session;
        await form.prefill();
        await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
        const finished = await signature.finish();
        const cleared = await late.ended();
        if (finished.status === 'signed') {
          expect(cleared).not.toBe('applied');
        } else {
          expect(finished.missing.map((field) => field.name)).toEqual(['sig']);
          expect(cleared).toBe('applied');
          expect(signature.listSignatures()).toEqual([]);
        }
        seen.add(`${finished.status}, the mark ${cleared === 'applied' ? 'taken out' : 'kept'}`);
      } finally {
        await session.destroy();
      }
    }
    expect([...seen].sort()).toEqual(['incomplete, the mark taken out', 'signed, the mark kept']);
  }, 120_000);

  it('a required field emptied while the last check runs its rules is refused, and what was checked is signed', async () => {
    let armed = false;
    const late = laterChange();
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: {
        // The key is asked for after the first check: the next realm is the last check's.
        signingKey: () => {
          armed = true;
          return dana;
        },
      },
      onScriptRealm: () => {
        if (!armed || late.wasMade()) return;
        late.make(ended(session.form.setValue(ref('borrower'), { value: '' })));
      },
    });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-12-05' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      // The engine had prepared the signing by then: it took no change.
      expect(await late.ended()).toBe('conflict');
      expect(await session.sealedValueOf(finished.field, 'borrower')).toBe('Dana Smith');
      expect(valueOf('borrower')).toBe('Dana Smith');
      expect((await form.validateValues()).valid).toBe(true);
    } finally {
      await session.destroy();
    }
  });
});

describe('what is sealed is what was checked', () => {
  it('a rule that reads the day of signing is asked with the day that is sealed', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { signingKey: dana },
    });
    try {
      const { form, signature, calendar, valueOf } = session;
      // The signer starts on the 26th: a return on the 27th passes the form's rule.
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      expect(valueOf('signed')).toBe('2026-11-26');
      expect((await form.setValue(ref('return'), { value: '2026-11-25' })).status).toBe('rejected');
      expect((await form.setValue(ref('return'), { value: '2026-11-27' })).status).toBe('applied');
      expect((await form.validateValues()).valid).toBe(true);
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });

      // They finish on the 30th: with that day the return date breaks the rule, so nothing
      // is signed. The form's own words come with it.
      calendar.today = FINISHED;
      const late = await signature.finish();
      expect(late).toMatchObject({ status: 'incomplete', missing: [] });
      expect(
        late.status === 'incomplete' &&
          late.invalid.map(({ field, message }) => [field.name, message]),
      ).toEqual([['return', 'Return on or after the day of signing']]);
      expect(signature.listSignatures()).toEqual([]);
      expect(valueOf('signed')).toBe('2026-11-30');
      expect(form.get(ref('return'))!.lockedBy).toBe(null);

      // With a return date the rule accepts, the same call seals, and the pair that is sealed
      // is one the rule accepts.
      expect((await form.setValue(ref('return'), { value: '2026-12-05' })).status).toBe('applied');
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(await session.sealedValueOf(finished.field, 'signed')).toBe('2026-11-30');
      expect(await session.sealedValueOf(finished.field, 'return')).toBe('2026-12-05');
    } finally {
      await session.destroy();
    }
  });

  it('a value the day the signer started would refuse is signed when the day of signing accepts it', async () => {
    const session = await boot(report, {
      identity: DANA,
      scripts: true,
      config: { signingKey: dana },
    });
    try {
      const { form, signature, calendar, valueOf } = session;
      // The report is started on the 26th, and an expense of the 28th arrives from the app's
      // own data two days later. Typed in on the 26th it would have been refused.
      await form.prefill();
      await form.setValue(ref('employee'), { value: 'Dana Smith' });
      expect(valueOf('signed')).toBe('2026-11-26');
      expect((await form.setValue(ref('expense'), { value: '2026-11-28' })).status).toBe(
        'rejected',
      );
      expect((await form.importValues({ expense: '2026-11-28' })).applied).toHaveLength(1);
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      expect((await form.validateValues()).valid).toBe(false);

      // Signed on the 30th: the first check is asked with that day too, so the form is
      // complete, and the pair that is sealed is one the rule accepts.
      calendar.today = FINISHED;
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error(`not signed: ${JSON.stringify(finished)}`);
      expect(await session.sealedValueOf(finished.field, 'signed')).toBe('2026-11-30');
      expect(await session.sealedValueOf(finished.field, 'expense')).toBe('2026-11-28');
    } finally {
      await session.destroy();
    }
  });

  it('text someone is still typing is written first, and is what gets signed', async () => {
    const session = await boot(plain, { identity: DANA, config: { signingKey: dana } });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      expect(valueOf('name')).toBe('Dana Smith');
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      // A correction typed into the box, which the cursor has not left yet.
      form.draftText(ref('name'), 'Dana Jones');
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(valueOf('name')).toBe('Dana Jones');
      expect(await session.sealedValueOf(finished.field, 'name')).toBe('Dana Jones');
      // Nothing is left to write when the cursor leaves the box.
      expect(await form.commitDraftText(ref('name'))).toBe(null);
    } finally {
      await session.destroy();
    }
  });

  it('typed text the form refuses makes it incomplete: the value the field kept is not signed for it', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { signingKey: dana },
    });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-11-27' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      // A date before the day of signing, typed and not left: the form's rule refuses it.
      form.draftText(ref('return'), '2026-11-01');
      const refused = await signature.finish();
      expect(refused).toMatchObject({ status: 'incomplete', missing: [] });
      expect(
        refused.status === 'incomplete' &&
          refused.invalid.map(({ field, message }) => [field.name, message]),
      ).toEqual([['return', null]]);
      expect(valueOf('return')).toBe('2026-11-27');
      expect(signature.listSignatures()).toEqual([]);

      // The cursor is still in the box, with the refused text in it. Asked again, nothing
      // having been typed since, `finish()` says the same: the value the field kept is not
      // what the person sees.
      const again = await signature.finish();
      expect(
        again.status === 'incomplete' &&
          again.invalid.map(({ field, message }) => [field.name, message]),
      ).toEqual([['return', null]]);
      expect(signature.listSignatures()).toEqual([]);

      // With a date the rule accepts typed in its place, the same call seals it.
      form.draftText(ref('return'), '2026-12-05');
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(await session.sealedValueOf(finished.field, 'return')).toBe('2026-12-05');
    } finally {
      await session.destroy();
    }
  });

  it('refused text the person gives up is forgotten: the value the field shows again is signed', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { signingKey: dana },
    });
    try {
      const { form, signature } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-11-27' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      form.draftText(ref('return'), '2026-11-01');
      expect((await signature.finish()).status).toBe('incomplete');
      // Escape: the box shows the field's value again.
      form.discardDraftText(ref('return'));
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(await session.sealedValueOf(finished.field, 'return')).toBe('2026-11-27');
    } finally {
      await session.destroy();
    }
  });

  it('text of a box left a moment ago, which the form refuses, makes it incomplete too', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { signingKey: dana },
    });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-11-27' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      // A press on a Finish button: the box loses the cursor, which starts the write of its
      // text, and then the button's call runs, with that write still on its way.
      form.draftText(ref('return'), '2026-11-01');
      const leaving = form.commitDraftText(ref('return'));
      const refused = await signature.finish();
      expect(
        refused.status === 'incomplete' &&
          refused.invalid.map(({ field, message }) => [field.name, message]),
      ).toEqual([['return', null]]);
      expect((await leaving)?.status).toBe('rejected');
      expect(valueOf('return')).toBe('2026-11-27');
      expect(signature.listSignatures()).toEqual([]);

      // Nothing is signed over that edit until its person has been back to the box: pressed
      // again with the form untouched, Finish says the same.
      const again = await signature.finish();
      expect(again.status === 'incomplete' && again.invalid.map(({ field }) => field.name)).toEqual(
        ['return'],
      );
      // Back in the box, which shows the field's value again, and out of it: the form layer
      // gives the edit up, and what the field shows is signed.
      form.discardDraftText(ref('return'));
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(await session.sealedValueOf(finished.field, 'return')).toBe('2026-11-27');
    } finally {
      await session.destroy();
    }
  });

  it('a refused edit is kept however long the press takes, and on a later day than the signer started', async () => {
    for (const pressTakes of [0, 60]) {
      const session = await boot(loan, {
        identity: DANA,
        scripts: true,
        config: { signingKey: dana },
      });
      try {
        const { form, signature, calendar, valueOf } = session;
        await form.prefill();
        await form.setValue(ref('borrower'), { value: 'Dana Smith' });
        await form.setValue(ref('return'), { value: '2026-12-05' });
        await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
        // The signer comes back four days later, changes the return date to one the form
        // refuses, and presses Finish: the box loses the cursor when the mouse goes down, the
        // click comes when it goes up. The refused write is over long before that, and before
        // `finish()` has written the day of signing.
        calendar.today = FINISHED;
        form.draftText(ref('return'), '2026-11-01');
        const leaving = form.commitDraftText(ref('return'));
        if (pressTakes > 0) {
          expect((await leaving)?.status).toBe('rejected');
          await new Promise((resolve) => setTimeout(resolve, pressTakes));
        }
        const refused = await signature.finish();
        expect(
          refused.status === 'incomplete' && refused.invalid.map(({ field }) => field.name),
        ).toEqual(['return']);
        expect(valueOf('return')).toBe('2026-12-05');
        expect(signature.listSignatures()).toEqual([]);
        expect(signature.getPending()).toBe(null);
      } finally {
        await session.destroy();
      }
    }
  });

  it('a refused edit is kept whoever writes the typed text first, at any tick: a download, a signing, or the box being left', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { signingKey: dana },
    });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-12-05' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });

      const ticksLater = (ticks: number): Promise<void> => {
        let wait = Promise.resolve();
        for (let tick = 0; tick < ticks; tick += 1) wait = wait.then(() => undefined);
        return wait;
      };
      const ended = (work: Promise<unknown>): Promise<void> =>
        work.then(
          () => undefined,
          () => undefined,
        );
      /** What the form shows in the field at the moments the box is left. */
      const shownWhenLeft = new Set<unknown>();
      const leaveBox = (): Promise<void> => {
        shownWhenLeft.add(valueOf('return'));
        return ended(form.commitDraftText(ref('return')));
      };
      const download = (): Promise<void> => ended(session.download());
      const signingAsks = (): Promise<void> => ended(form.commitDraftTexts());
      /** Two writers of the typed text, the second `ticks` promise ticks after the first. */
      const orders: Record<string, (ticks: number) => Promise<unknown>> = {
        'a download, then the box is left': async (ticks) => {
          const first = download();
          await ticksLater(ticks);
          await Promise.all([first, leaveBox()]);
        },
        'a signing asks, then the box is left': async (ticks) => {
          const first = signingAsks();
          await ticksLater(ticks);
          await Promise.all([first, leaveBox()]);
        },
        'the box is left, then a download': async (ticks) => {
          const first = leaveBox();
          await ticksLater(ticks);
          await Promise.all([first, download()]);
        },
        'the box is left, then a signing asks': async (ticks) => {
          const first = leaveBox();
          await ticksLater(ticks);
          await Promise.all([first, signingAsks()]);
        },
        'the box is left, refused, left once more, then a signing asks': async (ticks) => {
          await leaveBox();
          const again = leaveBox();
          await ticksLater(ticks);
          await Promise.all([again, signingAsks()]);
        },
        'the box is left, refused, left once more, then a download': async (ticks) => {
          await leaveBox();
          const again = leaveBox();
          await ticksLater(ticks);
          await Promise.all([again, download()]);
        },
      };
      const signedAt: string[] = [];
      for (const [order, run] of Object.entries(orders)) {
        for (let ticks = 0; ticks <= 12; ticks += 1) {
          form.draftText(ref('return'), '2026-11-01');
          await run(ticks);
          // Nothing was typed since, nothing given up, and the field holds what it held.
          const finished = await signature.finish();
          const refused =
            finished.status === 'incomplete' && finished.invalid.map(({ field }) => field.name);
          if (JSON.stringify(refused) !== JSON.stringify(['return'])) {
            signedAt.push(`${order}, ${ticks} ticks: ${finished.status}`);
          }
          expect(signature.listSignatures()).toEqual([]);
          expect(valueOf('return')).toBe('2026-12-05');
          form.discardDraftText(ref('return'));
        }
      }
      expect(signedAt).toEqual([]);
      // The sweep reached the moments that matter: a box left while the form showed the typed
      // text as the field's, and one left with the field showing what it held.
      expect([...shownWhenLeft].sort()).toEqual(['2026-11-01', '2026-12-05']);
    } finally {
      await session.destroy();
    }
  });

  it('refused text of a box that was left is nobody’s once its field takes another value', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { signingKey: dana },
    });
    try {
      const { form, signature } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-11-27' });
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      form.draftText(ref('return'), '2026-11-01');
      expect((await form.commitDraftText(ref('return')))?.status).toBe('rejected');
      // A date picked from a calendar beside the field: the box shows it, and the refused text
      // is gone with what the field held.
      expect((await form.setValue(ref('return'), { value: '2026-12-10' })).status).toBe('applied');
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(await session.sealedValueOf(finished.field, 'return')).toBe('2026-12-10');
      expect(await form.commitDraftText(ref('return'))).toBe(null);
    } finally {
      await session.destroy();
    }
  });

  it('typed text whose write fails is still typed text: the next finish() writes and signs it', async () => {
    const session = await boot(plain, { identity: DANA, config: { signingKey: dana } });
    try {
      const { form, signature, connection, valueOf } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      // A correction typed into the box, which the cursor has not left; the write of it fails.
      form.draftText(ref('name'), 'Dana Jones');
      connection.dropsNext = true;
      await expect(signature.finish()).rejects.toMatchObject({
        name: 'PluginError',
        code: 'operation-failed',
      });
      expect(connection.dropsNext).toBe(false);
      expect(valueOf('name')).toBe('Dana Smith');
      expect(signature.listSignatures()).toEqual([]);
      expect(signature.isBusy()).toBe(false);
      // Pressed again with the field untouched: the box still shows what was typed, and that
      // is what gets written and signed.
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect(valueOf('name')).toBe('Dana Jones');
      expect(await session.sealedValueOf(finished.field, 'name')).toBe('Dana Jones');
    } finally {
      await session.destroy();
    }
  });

  it('text of a box left a moment ago, which the form takes, is what gets signed', async () => {
    const session = await boot(plain, { identity: DANA, config: { signingKey: dana } });
    try {
      const { form, signature } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      form.draftText(ref('name'), 'Dana Jones');
      const leaving = form.commitDraftText(ref('name'));
      const finished = await signature.finish();
      if (finished.status !== 'signed') throw new Error('not signed');
      expect((await leaving)?.status).toBe('applied');
      expect(await session.sealedValueOf(finished.field, 'name')).toBe('Dana Jones');
    } finally {
      await session.destroy();
    }
  });

  it('busy stays true through the whole of it, also when a mark is replaced meanwhile', async () => {
    let asked!: () => void;
    let give!: (key: SignerPort) => void;
    const wasAsked = new Promise<void>((resolveAsked) => (asked = resolveAsked));
    const signingKey = () => {
      asked();
      return new Promise<SignerPort>((resolveKey) => (give = resolveKey));
    };
    const session = await boot(plain, { identity: DANA, config: { signingKey } });
    try {
      const { form, signature } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      expect(signature.isBusy()).toBe(false);
      const finishing = signature.finish();
      await wasAsked;
      expect(signature.isBusy()).toBe(true);
      const replacing = signature.placeMark({ source: BANDS_JPEG }, { field: ref('sig') });
      expect(signature.isBusy()).toBe(true);
      await replacing;
      // The replacement is done, and `finish()` still waits for the key.
      expect(signature.isBusy()).toBe(true);
      give(dana);
      expect((await finishing).status).toBe('signed');
      expect(signature.isBusy()).toBe(false);
    } finally {
      await session.destroy();
    }
  });
});

describe('when the signing fails after the date was written', () => {
  const ready = async (config: SignatureConfig) => {
    const session = await boot(contract, { scope: scopeOf('buyer'), identity: DANA, config });
    await session.form.prefill();
    await session.form.setValue(ref('buyer.agree'), { checked: true });
    await session.signature.placeMark({ source: BANDS_PNG }, { field: ref('buyer.sig') });
    session.calendar.today = FINISHED;
    return session;
  };

  it('a key that refuses to sign leaves the day of signing written, nothing signed and nothing locked', async () => {
    const session = await ready({ signingKey: refusingKey });
    try {
      const { form, signature, valueOf, marked } = session;
      await expect(signature.finish()).rejects.toMatchObject({ name: 'PluginError' });
      expect(valueOf('buyer.date')).toBe('30/11/2026');
      expect(signature.listSignatures()).toEqual([]);
      expect(signature.getPending()).toBe(null);
      expect(signature.isBusy()).toBe(false);
      expect(marked('buyer.sig')).toBe(true);
      expect(form.get(ref('buyer.name'))!.lockedBy).toBe(null);
      expect(signature.canFinish()).toBe(true);
      // The same call with a key that signs goes through, and writes the date again.
      const finished = await signature.finish({ signingKey: dana });
      expect(finished.status).toBe('signed');
      expect(valueOf('buyer.date')).toBe('30/11/2026');
    } finally {
      await session.destroy();
    }
  });

  it('a timestamp authority that does not answer leaves the same, with no signing parked', async () => {
    const session = await ready({ signingKey: dana, timestampAuthority: silentAuthority });
    try {
      const { form, signature, valueOf } = session;
      await expect(signature.finish()).rejects.toMatchObject({ code: 'operation-failed' });
      expect(valueOf('buyer.date')).toBe('30/11/2026');
      expect(signature.listSignatures()).toEqual([]);
      expect(signature.getPending()).toBe(null);
      expect(form.get(ref('buyer.name'))!.lockedBy).toBe(null);
      // Without the timestamp, this once, it seals.
      const finished = await signature.finish({ timestampAuthority: null });
      expect(finished.status).toBe('signed');
    } finally {
      await session.destroy();
    }
  });

  it('without a key nothing is checked or written', async () => {
    const session = await ready({});
    try {
      const { signature, valueOf } = session;
      await expect(signature.finish()).rejects.toMatchObject({ code: 'invalid-input' });
      // The date is the one `prefill()` wrote at the start.
      expect(valueOf('buyer.date')).toBe('26/11/2026');
    } finally {
      await session.destroy();
    }
  });
});

describe('finish() beside another signing', () => {
  it('refuses while a signature prepared in two steps is pending, and works once it is cancelled', async () => {
    const session = await boot(plain, { identity: DANA, config: { signingKey: dana } });
    try {
      const { form, signature, calendar, valueOf } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      calendar.today = FINISHED;
      await signature.prepareSignature({ field: ref('sig') });
      expect(signature.getPending()).not.toBe(null);
      await expect(signature.finish()).rejects.toMatchObject({ code: 'conflict' });
      expect(valueOf('date')).toBe('2026-11-26');
      await signature.cancelPending();
      expect((await signature.finish()).status).toBe('signed');
    } finally {
      await session.destroy();
    }
  });

  it('a second finish() while the first runs is refused, and the first one seals', async () => {
    const session = await boot(plain, { identity: DANA, config: { signingKey: dana } });
    try {
      const { form, signature } = session;
      await form.prefill();
      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      const first = signature.finish();
      const second = signature.finish();
      await expect(second).rejects.toMatchObject({ code: 'conflict' });
      expect((await first).status).toBe('signed');
      expect(signature.isBusy()).toBe(false);
      expect(signature.listSignatures()).toHaveLength(1);
    } finally {
      await session.destroy();
    }
  });
});

describe('sign() without a mark', () => {
  it('keeps the mark that was drawn into the field', async () => {
    const session = await boot(plain, { config: { mode: 'visual' } });
    try {
      const { signature } = session;
      await signature.fillField(ref('sig'), { source: BANDS_PNG });
      const drawn = await session.pictureOf('sig');
      const result = await signature.sign({ field: ref('sig'), signingKey: dana });
      expect(result.signature.signed).toBe(true);
      expect(sameBytes(await session.pictureOf('sig'), drawn)).toBe(true);
    } finally {
      await session.destroy();
    }
  });

  it('signs a field that holds no mark with nothing to show', async () => {
    const session = await boot(plain, { config: { mode: 'visual' } });
    try {
      const { signature } = session;
      const result = await signature.sign({ field: ref('sig'), signingKey: dana });
      expect(result.signature.signed).toBe(true);
      const shown = await session.pictureOf('sig');
      expect(shown.every((byte) => byte === 0)).toBe(true);
    } finally {
      await session.destroy();
    }
  });
});

describe('sign() and prepareSignature(), with text still being typed', () => {
  it('sign() writes it first, and it is what gets signed', async () => {
    const session = await boot(plain, {
      identity: DANA,
      config: {
        mode: 'sign',
        signingKey: dana,
        trust: { anchors: async () => [dana.certificate] },
      },
    });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      expect(valueOf('name')).toBe('Dana Smith');
      // A correction typed into the box, which the cursor has not left yet.
      form.draftText(ref('name'), 'Dana Jones');
      const result = await signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } });
      expect(valueOf('name')).toBe('Dana Jones');
      expect(await session.sealedValueOf(result.signature.field, 'name')).toBe('Dana Jones');
      // Nothing is left to write when the cursor leaves the box, so nothing changes after the
      // signature.
      expect(await form.commitDraftText(ref('name'))).toBe(null);
      const [verdict] = await signature.validate();
      expect(verdict!.modifications.verdict).toBe('unchanged');
    } finally {
      await session.destroy();
    }
  });

  it('sign() writes what was typed while the key was asked for too', async () => {
    let asked!: () => void;
    let give!: (key: SignerPort) => void;
    const wasAsked = new Promise<void>((resolveAsked) => (asked = resolveAsked));
    const signingKey = () => {
      asked();
      return new Promise<SignerPort>((resolveKey) => (give = resolveKey));
    };
    const session = await boot(plain, { identity: DANA, config: { mode: 'sign', signingKey } });
    try {
      const { form, signature } = session;
      await form.prefill();
      const signing = signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } });
      await wasAsked;
      form.draftText(ref('name'), 'Dana Jones');
      give(dana);
      const result = await signing;
      expect(await session.sealedValueOf(result.signature.field, 'name')).toBe('Dana Jones');
    } finally {
      await session.destroy();
    }
  });

  it('typed text the form refuses rejects sign(), with nothing signed', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { mode: 'sign', signingKey: dana },
    });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-11-27' });
      // A date before the day of signing, typed and not left: the form's rule refuses it.
      form.draftText(ref('return'), '2026-11-01');
      const refused = await signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } }).then(
        () => null,
        (error: { code: string; details: { fields: FormFieldRef[] } }) => error,
      );
      expect(refused?.code).toBe('invalid-input');
      expect(refused?.details.fields).toEqual([form.get(ref('return'))!.ref]);
      expect(valueOf('return')).toBe('2026-11-27');
      expect(signature.listSignatures()).toEqual([]);
      expect(signature.getPending()).toBe(null);
      expect(signature.isBusy()).toBe(false);
      // The refused text is still in the box: asked again, `sign()` says the same.
      await expect(
        signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } }),
      ).rejects.toMatchObject({ code: 'invalid-input' });
      expect(signature.listSignatures()).toEqual([]);
      // With a date the rule accepts typed in its place, the same call signs it.
      form.draftText(ref('return'), '2026-12-05');
      const result = await signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } });
      expect(await session.sealedValueOf(result.signature.field, 'return')).toBe('2026-12-05');
    } finally {
      await session.destroy();
    }
  });

  it('sign() is refused for the refused text of a box that was left, until the edit is given up', async () => {
    const session = await boot(loan, {
      identity: DANA,
      scripts: true,
      config: { mode: 'sign', signingKey: dana },
    });
    try {
      const { form, signature } = session;
      await form.prefill();
      await form.setValue(ref('borrower'), { value: 'Dana Smith' });
      await form.setValue(ref('return'), { value: '2026-11-27' });
      form.draftText(ref('return'), '2026-11-01');
      expect((await form.commitDraftText(ref('return')))?.status).toBe('rejected');
      await new Promise((resolve) => setTimeout(resolve, 30));
      const refused = await signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } }).then(
        () => null,
        (error: { code: string; details: { fields: FormFieldRef[] } }) => error,
      );
      expect(refused?.code).toBe('invalid-input');
      expect(refused?.details.fields).toEqual([form.get(ref('return'))!.ref]);
      expect(signature.listSignatures()).toEqual([]);
      form.discardDraftText(ref('return'));
      const result = await signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } });
      expect(await session.sealedValueOf(result.signature.field, 'return')).toBe('2026-11-27');
    } finally {
      await session.destroy();
    }
  });

  it('sign() writes typed text again after a write of it failed', async () => {
    const session = await boot(plain, {
      identity: DANA,
      config: { mode: 'sign', signingKey: dana },
    });
    try {
      const { form, signature, connection, valueOf } = session;
      await form.prefill();
      form.draftText(ref('name'), 'Dana Jones');
      connection.dropsNext = true;
      await expect(
        signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } }),
      ).rejects.toMatchObject({ code: 'operation-failed' });
      expect(valueOf('name')).toBe('Dana Smith');
      expect(signature.listSignatures()).toEqual([]);
      const result = await signature.sign({ field: ref('sig'), mark: { source: BANDS_PNG } });
      expect(await session.sealedValueOf(result.signature.field, 'name')).toBe('Dana Jones');
    } finally {
      await session.destroy();
    }
  });

  it('sign() cancelled while the key is asked for writes nothing, and the key signs nothing', async () => {
    let asked!: () => void;
    let give!: (key: SignerPort) => void;
    const wasAsked = new Promise<void>((resolveAsked) => (asked = resolveAsked));
    const signingKey = () => {
      asked();
      return new Promise<SignerPort>((resolveKey) => (give = resolveKey));
    };
    let signed = 0;
    const counting = {
      ...dana,
      sign: (data: Uint8Array) => ((signed += 1), dana.sign(data)),
    } as SignerPort;
    const session = await boot(plain, { identity: DANA, config: { mode: 'sign', signingKey } });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      const cancel = new AbortController();
      const signing = signature.sign(
        { field: ref('sig'), mark: { source: BANDS_PNG } },
        { signal: cancel.signal },
      );
      await wasAsked;
      // A correction typed while the key prompt is up; then the person cancels.
      form.draftText(ref('name'), 'Dana Jones');
      cancel.abort();
      // At once, not when the key arrives.
      await expect(signing).rejects.toMatchObject({ code: 'operation-cancelled' });
      expect(signature.isBusy()).toBe(false);
      give(counting);
      await new Promise((resolve) => setTimeout(resolve, 20));
      expect(valueOf('name')).toBe('Dana Smith');
      expect(signed).toBe(0);
      expect(signature.getPending()).toBe(null);
      expect(signature.listSignatures()).toEqual([]);
      // What was typed is still theirs to write: leaving the box writes it.
      expect((await form.commitDraftText(ref('name')))?.status).toBe('applied');
      expect(valueOf('name')).toBe('Dana Jones');
    } finally {
      await session.destroy();
    }
  });

  it('prepareSignature() writes it before the document stops taking changes', async () => {
    const session = await boot(plain, { identity: DANA, config: { mode: 'sign' } });
    try {
      const { form, signature, valueOf } = session;
      await form.prefill();
      form.draftText(ref('name'), 'Dana Jones');
      await signature.prepareSignature({ field: ref('sig') });
      expect(valueOf('name')).toBe('Dana Jones');
      expect(await form.commitDraftText(ref('name'))).toBe(null);
      await signature.cancelPending();
    } finally {
      await session.destroy();
    }
  });
});

describe('an engine that answers as a worker does, each answer in a task of its own', () => {
  const ALL = { action: 'all' as const, fields: [] };
  const prepared = async (lock?: typeof ALL) => {
    const session = await boot(plain, {
      identity: DANA,
      config: { signingKey: dana },
      answersInTasks: true,
    });
    await session.form.prefill();
    await session.signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
    return { session, lock };
  };

  it('returns the confirmed signature when onSigned closes the document immediately', async () => {
    const { session } = await prepared();
    try {
      let closing: Promise<unknown> | undefined;
      const fields: string[] = [];
      session.signature.onSigned(({ result }) => {
        fields.push(result.signature.fieldName);
        closing = session.close();
      });
      const result = await session.signature.sign({ field: ref('sig') });
      await closing;
      expect(result.signature.signed).toBe(true);
      expect(fields).toEqual(['sig']);
      expect(session.reports).toEqual([]);
    } finally {
      await session.kernel.destroy();
    }
  });

  it('a close during the second seal can only return that signing’s confirmation', async () => {
    const session = await boot(pair, {
      identity: DANA,
      config: { signingKey: dana },
      answersInTasks: true,
    });
    try {
      const { signature } = session;
      const first = await signature.sign({ field: ref('first.sig') });
      const parked = await signature.prepareSignature({ field: ref('second.sig') });
      const cms = await buildDetachedCms({
        digest: parked.digest,
        hash: parked.algorithm,
        profile: profileFor('ETSI.CAdES.detached'),
        signer: dana,
      });
      let closing: Promise<unknown> | undefined;
      signature.onSigned(() => {
        closing = session.close();
      });
      const second = await signature.completeSignature(parked.signingId, cms);
      expect(closing).toBeDefined();
      await closing;
      expect(second.signature.fieldName).toBe('second.sig');
      expect(second.version).not.toEqual(first.version);
      expect(session.reports).toEqual([]);
    } finally {
      await session.kernel.destroy();
    }
  });

  it('keeps the seal when the form read fails and recovers on refresh', async () => {
    const { session } = await prepared();
    try {
      const { form, signature } = session;
      let loads = 0;
      form.onResynced(() => loads++);
      signature.onSigned(session.failNextFormRead);
      const result = await signature.sign({ field: ref('sig'), lock: ALL });
      expect(result.signature.signed).toBe(true);
      expect(signature.isBusy()).toBe(false);
      expect(form.getStatus()).toBe('error');
      expect(lockedOf(session).name).toBe(false);
      expect(loads).toBe(0);
      await form.refresh();
      expect(form.getStatus()).toBe('ready');
      expect(lockedOf(session).name).toBe(true);
      expect(loads).toBe(1);
    } finally {
      await session.destroy();
    }
  });

  it('returns the timestamp field when its onSigned listener aborts the call', async () => {
    const authority = await createTestCertificateAuthority();
    const timestampAuthority = await createTestTimestampAuthority();
    const session = await boot(plain, {
      identity: DANA,
      answersInTasks: true,
      config: {
        signingKey: await authority.issueSigner({ commonName: 'Dana' }),
        timestampAuthority,
        trust: {
          anchors: async () => [authority.certificate],
          timestampAnchors: async () => [timestampAuthority.certificate],
        },
      },
    });
    try {
      const { signature } = session;
      const cancel = new AbortController();
      const kinds: string[] = [];
      signature.onSigned(({ result }) => {
        kinds.push(result.signature.kind);
        if (result.signature.kind === 'timestamp') cancel.abort();
      });
      await signature.sign({ field: ref('sig') });
      signature.updateSettings({ revocation: authority.revocation, documentTimestamp: true });
      const added = await signature.addValidationInfo(undefined, { signal: cancel.signal });
      expect(kinds).toEqual(['signature', 'timestamp']);
      expect(cancel.signal.aborted).toBe(true);
      await signature.refresh();
      expect(added.documentTimestamp).toEqual(
        signature.listSignatures().find((s) => s.kind === 'timestamp')!.field,
      );
    } finally {
      await session.destroy();
    }
  });

  it('finish() resolves once the form shows what the signature locked', async () => {
    const { session } = await prepared();
    try {
      const { form, signature } = session;
      const finished = await signature.finish();
      // Read in the turn the call resolved in: nothing has waited for anything since.
      const locked = lockedOf(session);
      const mayFill = form.canFill(ref('name'));
      expect(finished.status).toBe('signed');
      expect(locked).toEqual({ name: true, date: true, notes: false, agree: false, sig: false });
      expect(mayFill).toBe(false);
    } finally {
      await session.destroy();
    }
  });

  it('sign() resolves once the form shows what the signature locked', async () => {
    const { session } = await prepared();
    try {
      const { signature } = session;
      const result = await signature.sign({ field: ref('sig'), lock: ALL });
      const locked = lockedOf(session);
      expect(result.signature.signed).toBe(true);
      expect(locked).toMatchObject({ name: true, date: true, notes: true, agree: true });
    } finally {
      await session.destroy();
    }
  });

  it('completeSignature() resolves once the form shows what the signature locked', async () => {
    const { session } = await prepared();
    try {
      const { signature } = session;
      const parked = await signature.prepareSignature({ field: ref('sig'), lock: ALL });
      const cms = await buildDetachedCms({
        digest: parked.digest,
        hash: parked.algorithm,
        profile: profileFor('ETSI.CAdES.detached'),
        signer: dana,
      });
      const result = await signature.completeSignature(parked.signingId, cms);
      const locked = lockedOf(session);
      expect(result.signature.signed).toBe(true);
      expect(locked).toMatchObject({ name: true, date: true, notes: true, agree: true });
    } finally {
      await session.destroy();
    }
  });

  it('a document timestamp is listed, as a signature and as a field, once the call that added it resolves', async () => {
    const authority = await createTestCertificateAuthority();
    const signer = await authority.issueSigner({ commonName: 'Dana Smith' });
    const timestampAuthority = await createTestTimestampAuthority();
    const session = await boot(plain, {
      identity: DANA,
      answersInTasks: true,
      config: {
        mode: 'sign',
        signingKey: signer,
        timestampAuthority,
        revocation: authority.revocation,
        documentTimestamp: true,
        trust: {
          anchors: async () => [authority.certificate],
          timestampAnchors: async () => [timestampAuthority.certificate],
        },
      },
    });
    try {
      const { form, signature } = session;
      const result = await signature.sign({ field: ref('sig') });
      const signatures = signature.listSignatures().map((each) => [each.fieldName, each.kind]);
      const fields = form.list().filter((field) => field.kind === 'signature');
      expect(result.validationInfoError).toBeNull();
      expect(result.validationInfo!.documentTimestamp).not.toBeNull();
      expect(signatures).toEqual([
        ['sig', 'signature'],
        ['Timestamp1', 'timestamp'],
      ]);
      expect(fields.map((field) => field.name)).toEqual(['sig', 'Timestamp1']);
    } finally {
      await session.destroy();
    }
  });
});

describe('the read of the form that follows a signing', () => {
  /** A session about to finish, whose form reads are held from the moment the signing is sealed. */
  const sealing = async () => {
    const session = await boot(plain, { identity: DANA, config: { signingKey: dana } });
    await session.form.prefill();
    await session.signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
    let held: ReturnType<typeof session.holdFormReads> | null = null;
    const asked = new Promise<void>((resolve) => {
      session.signature.onSigned(() => {
        held = session.holdFormReads();
        void held.asked.then(resolve);
      });
    });
    return {
      session,
      /** The form is being read again, and the signing's answer has reached the plugin. */
      reading: async () => {
        await asked;
        await tasks(3);
      },
      release: () => held?.release(),
    };
  };
  const LOCKED = { name: true, date: true, notes: false, agree: false, sig: false };
  const OPEN = { name: false, date: false, notes: false, agree: false, sig: false };

  it('finish() waits for it, however long it takes', async () => {
    const { session, reading, release } = await sealing();
    try {
      let resolved = false;
      const finishing = session.signature.finish().then((finished) => {
        resolved = true;
        return finished;
      });
      await reading();
      // Sealed, and the form not read yet: the call hasn't resolved to a form that shows no lock.
      expect(session.signature.listSignatures()[0]!.signed).toBe(true);
      expect(lockedOf(session)).toEqual(OPEN);
      expect(resolved).toBe(false);
      expect(session.signature.isBusy()).toBe(true);
      release();
      expect((await finishing).status).toBe('signed');
      expect(lockedOf(session)).toEqual(LOCKED);
      expect(session.signature.isBusy()).toBe(false);
    } finally {
      await session.destroy();
    }
  });

  it('a document that closes meanwhile ends the wait: finish() resolves signed, and nothing is reported', async () => {
    const { session, reading, release } = await sealing();
    try {
      const finishing = session.signature.finish();
      await reading();
      await session.close();
      // The read is still held: only the close ended the wait.
      expect((await finishing).status).toBe('signed');
      expect(session.reports).toEqual([]);
    } finally {
      release();
      await session.kernel.destroy();
    }
  });

  it('a caller that cancels meanwhile ends the wait: the signing is done, and finish() resolves signed', async () => {
    const { session, reading, release } = await sealing();
    try {
      const cancel = new AbortController();
      const finishing = session.signature.finish({ signal: cancel.signal });
      await reading();
      cancel.abort();
      expect((await finishing).status).toBe('signed');
      // Nothing waited for the read: the form shows the locks once it lands.
      expect(lockedOf(session)).toEqual(OPEN);
      release();
      await session.form.whenSynced();
      expect(lockedOf(session)).toEqual(LOCKED);
      expect(session.reports).toEqual([]);
    } finally {
      release();
      await session.destroy();
    }
  });
});

describe('a mark as a step of the history', () => {
  it('a placed mark is undone and redone, a replaced one comes back, and so does a cleared one', async () => {
    const session = await boot(plain, { config: { signingKey: dana } });
    try {
      const { signature, history, marked, undo, redo } = session;
      expect(history.canUndo()).toBe(false);

      await signature.placeMark({ source: BANDS_PNG }, { field: ref('sig') });
      const first = await session.pictureOf('sig');
      expect(history.getUndoLabel()).toEqual({ key: 'signature.fillField' });
      await undo();
      expect(marked('sig')).toBe(false);
      await redo();
      expect(marked('sig')).toBe(true);
      expect(sameBytes(await session.pictureOf('sig'), first)).toBe(true);

      // Another mark in its place, then one step back: the first mark shows again.
      await signature.placeMark({ source: BANDS_JPEG }, { field: ref('sig') });
      expect(sameBytes(await session.pictureOf('sig'), first)).toBe(false);
      await undo();
      expect(marked('sig')).toBe(true);
      expect(sameBytes(await session.pictureOf('sig'), first)).toBe(true);

      // Taken out, then one step back: it is in the field again.
      await signature.clearField(ref('sig'));
      expect(history.getUndoLabel()).toEqual({ key: 'signature.clearField' });
      expect(marked('sig')).toBe(false);
      await undo();
      expect(marked('sig')).toBe(true);
      expect(sameBytes(await session.pictureOf('sig'), first)).toBe(true);
    } finally {
      await session.destroy();
    }
  });
});
