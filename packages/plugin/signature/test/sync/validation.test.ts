/**
 * Validation's two kinds of judgement, with judgements the test answers itself (the validator is
 * replaced, so a test decides when each one ends and what it finds): the plugin's own, where a
 * newer one wins whatever order they end in, and the ones a caller asks for, which run side by
 * side and end only when their caller cancels or the document closes. Neither publishes once the
 * document closed, nor once the document or `trust` changed after it started.
 */
import { createTestContext, manualClock, type TestContext } from '@embedpdf/core/testing';
import type { DocumentVerdict, RevocationSource, SignatureVerdict } from '@embedpdf/core-signature';
import type { DocumentHandle } from '@embedpdf/engine-core/runtime';
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { SIGNATURE_DEFAULTS, type SignatureSettings } from '../../src/contract';
import { initialSignatureModel, type SignatureModel } from '../../src/model';
import { createEvents } from '../../src/services/events';
import { createValidation } from '../../src/sync/validation';

/** The judgements started, in order; each ends when the test settles it. */
const judgements: {
  revocation: RevocationSource | null;
  resolve: (verdicts: readonly SignatureVerdict[]) => void;
  reject: (error: unknown) => void;
}[] = [];

// The plugin imports the validator when it first judges. Two imports started in the same tick
// don't both get this stand-in, so the cases start their calls a tick apart.
vi.mock('@embedpdf/core-signature', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@embedpdf/core-signature')>()),
  validateSignatures: (_doc: unknown, options: { revocation: RevocationSource | null }) =>
    new Promise((resolve, reject) => {
      judgements.push({ resolve, reject, revocation: options.revocation });
    }),
}));

/** A verdict told apart from another by its summary. */
const verdicts = (summary: SignatureVerdict['summary']): readonly SignatureVerdict[] => [
  {
    summary,
    persistedSummary: summary,
    invalidationPredicted: false,
    shownSummary: summary,
    signature: { index: 0, revisionIndex: 1, field: { kind: 'fqn', name: 'sig' } },
    modifications: { verdict: 'unchanged', basis: 'working-copy', detail: null },
  } as unknown as SignatureVerdict,
];

/** Let every promise step that can run, run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let ctx: TestContext<SignatureModel, SignatureSettings>;
let time: ReturnType<typeof manualClock>;
let events: ReturnType<typeof createEvents>;
let validation: ReturnType<typeof createValidation>;
let published: (readonly SignatureVerdict[])[];
/** The whole document's verdict each `onValidated` carried. */
let publishedDocuments: (DocumentVerdict | null)[];
let logged: ReturnType<typeof vi.spyOn>;

// Loaded once, so the plugin's own import of it is answered at once in every case.
beforeAll(async () => {
  await import('@embedpdf/core-signature');
});
beforeEach(() => {
  judgements.length = 0;
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
  time = manualClock();
  ctx = createTestContext({
    clock: time.clock,
    id: 'signature',
    state: initialSignatureModel(),
    settings: {
      defaults: SIGNATURE_DEFAULTS,
      whole: [
        'signingKey',
        'timestampAuthority',
        'revocation',
        'validationRevocation',
        'trust',
        'timestampTrust',
      ],
    },
    doc: { signatures: {} as DocumentHandle['signatures'] },
  });
  events = createEvents(ctx);
  published = [];
  publishedDocuments = [];
  events.validated.on(({ verdicts: list, documentVerdict }) => {
    published.push(list);
    publishedDocuments.push(documentVerdict);
  });
  validation = createValidation(ctx, { events });
  validation.connect();
});
afterEach(async () => {
  await ctx.destroy();
  logged.mockRestore();
});

it('a complete settings object can omit timestamp trust and validation lookups', () => {
  const settings: SignatureSettings = {
    signingKey: null,
    mode: null,
    timestampAuthority: null,
    revocation: null,
    documentTimestamp: false,
    trust: null,
    allowCertify: false,
  };
  ctx.settings().api.updateSettings(settings);
  expect(ctx.settings().get().timestampTrust).toBeNull();
  expect(ctx.settings().get().validationRevocation).toBeNull();
});

it('rechecks when validation lookups change and drops a late answer after opt-out', async () => {
  validation.validateNow();
  await flush();
  judgements[0]!.resolve(verdicts('valid-untrusted'));
  await flush();
  const source = { fetch: vi.fn(async () => new Uint8Array()) };
  ctx.settings().api.updateSettings({ revocation: source });
  await flush();
  expect(judgements).toHaveLength(1);
  const trust = { anchors: async () => [] };
  ctx.settings().api.updateSettings({ trust, validationRevocation: source });
  await flush();
  expect(ctx.state.get().verdictsPending).toBe(true);
  ctx.settings().api.updateSettings({ validationRevocation: null });
  await flush();
  expect(judgements).toHaveLength(3);
  expect(judgements[2]!.revocation).toBeNull();
  await expect(
    judgements[1]!.revocation!.fetch({ kind: 'crl', url: 'https://issuer.example/list' }),
  ).rejects.toThrow();
  expect(source.fetch).not.toHaveBeenCalled();
  judgements[2]!.resolve(verdicts('valid-untrusted'));
  await flush();
  judgements[1]!.resolve(verdicts('valid'));
  await flush();
  expect(published).toEqual([verdicts('valid-untrusted'), verdicts('valid-untrusted')]);
});

describe("the plugin's own judgements", () => {
  it('keep the newer verdicts when the older judgement ends last', async () => {
    validation.validateNow();
    await flush();
    validation.validateNow();
    await flush();
    expect(judgements).toHaveLength(2);

    judgements[1]!.resolve(verdicts('valid'));
    await flush();
    judgements[0]!.resolve(verdicts('invalid'));
    await flush();

    expect(ctx.state.get().verdicts).toEqual(verdicts('valid'));
    expect(published).toEqual([verdicts('valid')]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('publish nothing and log nothing when the document closes first', async () => {
    validation.validateNow();
    await flush();
    await ctx.destroy();
    judgements[0]!.resolve(verdicts('valid'));
    await flush();

    expect(ctx.state.get().verdicts).toBeNull();
    expect(published).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('fire no onValidated when a state listener closes the document as the verdicts land', async () => {
    ctx.state.onChange(() => void ctx.destroy());
    validation.validateNow();
    await flush();
    judgements[0]!.resolve(verdicts('valid'));
    await flush();

    expect(ctx.state.get().verdicts).toEqual(verdicts('valid'));
    expect(published).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('log a judgement that failed', async () => {
    validation.validateNow();
    await flush();
    judgements[0]!.reject(new Error('the validator broke'));
    await flush();

    expect(logged).toHaveBeenCalledWith('[signature] validation failed:', expect.anything());
    expect(ctx.state.get().verdicts).toBeNull();
  });
});

describe("the whole document's verdict", () => {
  it('is made from the verdicts, published with them and sent with onValidated', async () => {
    expect(ctx.state.get().documentVerdict).toBeNull();
    validation.validateNow();
    await flush();
    const judged = verdicts('indeterminate');
    judgements[0]!.resolve(judged);
    await flush();

    const document = ctx.state.get().documentVerdict;
    expect(document).toMatchObject({
      summary: 'indeterminate',
      shownSummary: 'indeterminate',
      decidedBy: judged[0],
      coverage: { last: judged[0] },
    });
    expect(publishedDocuments).toEqual([document]);
  });

  it('is null for a document with nothing signed', async () => {
    validation.validateNow();
    await flush();
    judgements[0]!.resolve([]);
    await flush();

    expect(ctx.state.get().verdicts).toEqual([]);
    expect(ctx.state.get().documentVerdict).toBeNull();
    expect(publishedDocuments).toEqual([null]);
  });

  it('follows the newer verdicts when the older judgement ends last', async () => {
    validation.validateNow();
    await flush();
    validation.validateNow();
    await flush();
    judgements[1]!.resolve(verdicts('valid'));
    await flush();
    judgements[0]!.resolve(verdicts('invalid'));
    await flush();

    expect(ctx.state.get().documentVerdict?.summary).toBe('valid');
    expect(publishedDocuments.map((document) => document?.summary)).toEqual(['valid']);
  });
});

describe('the judgements a caller asks for', () => {
  it("resolve with their own verdicts and publish them, whatever the plugin's own do meanwhile", async () => {
    const asked = validation.validate();
    await flush();
    validation.validateNow();
    await flush();
    expect(judgements).toHaveLength(2);

    judgements[1]!.resolve(verdicts('valid'));
    await flush();
    judgements[0]!.resolve(verdicts('invalid'));

    await expect(asked).resolves.toEqual(verdicts('invalid'));
    expect(published).toEqual([verdicts('valid'), verdicts('invalid')]);
  });

  it('run side by side, each resolving with its own verdicts', async () => {
    const first = validation.validate();
    await flush();
    const second = validation.validate({ until: 'persisted' });
    await flush();
    expect(judgements).toHaveLength(2);

    judgements[1]!.resolve(verdicts('valid'));
    await expect(second).resolves.toEqual(verdicts('valid'));
    judgements[0]!.resolve(verdicts('invalid'));
    await expect(first).resolves.toEqual(verdicts('invalid'));

    expect(published).toEqual([verdicts('valid'), verdicts('invalid')]);
  });

  it('a failed saved-file check leaves the pending working-copy check alone', async () => {
    validation.revalidateSoon();
    const saved = validation.validate({ until: 'persisted' });
    await flush();
    judgements[0]!.reject(new Error('could not check the opened file'));
    await expect(saved).rejects.toThrow('could not check the opened file');
    expect(ctx.state.get()).toMatchObject({ validationFailed: false, verdictsPending: true });
    expect(published).toEqual([]);
  });

  it('a saved-file check cannot settle a pending edit or clear its failure', async () => {
    validation.revalidateSoon();
    const saved = validation.validate({ until: 'persisted' });
    await flush();
    judgements[0]!.resolve(verdicts('valid'));
    await expect(saved).resolves.toEqual(verdicts('valid'));
    expect(ctx.state.get()).toMatchObject({ verdictsPending: true, documentVerdict: null });

    validation.validateNow();
    await flush();
    judgements[1]!.reject(new Error('check failed'));
    await flush();
    expect(ctx.state.get().validationFailed).toBe(true);

    const second = validation.validate({ until: 'persisted' });
    await flush();
    judgements[2]!.resolve(verdicts('valid'));
    await second;
    expect(ctx.state.get()).toMatchObject({ validationFailed: true, verdictsPending: true });
    expect(published).toEqual([]);
  });

  it('reject instance-closed at once and publish nothing when the document closes first', async () => {
    const asked = validation.validate();
    await flush();
    await ctx.destroy();

    // The judgement is still running: the close doesn't wait for it.
    await expect(asked).rejects.toMatchObject({ code: 'instance-closed' });
    judgements[0]!.resolve(verdicts('valid'));
    await flush();
    expect(ctx.state.get().verdicts).toBeNull();
    expect(published).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
  });

  it('fire no onValidated when a state listener closes the document as the verdicts land', async () => {
    ctx.state.onChange(() => void ctx.destroy());
    const asked = validation.validate();
    await flush();
    judgements[0]!.resolve(verdicts('valid'));

    // Published before the close: the call has its verdicts, and no listener hears of them.
    await expect(asked).resolves.toEqual(verdicts('valid'));
    expect(ctx.state.get().verdicts).toEqual(verdicts('valid'));
    expect(published).toEqual([]);
  });

  it('resolve with their verdicts when an onValidated listener closes the document', async () => {
    events.validated.on(() => void ctx.destroy());
    const asked = validation.validate();
    await flush();
    judgements[0]!.resolve(verdicts('valid'));

    await expect(asked).resolves.toEqual(verdicts('valid'));
    expect(published).toEqual([verdicts('valid')]);
  });

  it('reject operation-cancelled at once when their caller cancels, also while another runs', async () => {
    const running = validation.validate();
    await flush();
    const controller = new AbortController();
    const asked = validation.validate({ signal: controller.signal });
    await flush();
    expect(judgements).toHaveLength(2);
    controller.abort();

    await expect(asked).rejects.toMatchObject({ code: 'operation-cancelled' });
    judgements[1]!.resolve(verdicts('invalid'));
    judgements[0]!.resolve(verdicts('valid'));
    await expect(running).resolves.toEqual(verdicts('valid'));
    expect(published).toEqual([verdicts('valid')]);
  });
});

it('a manual check started before an edit cannot replace the result after it', async () => {
  const manual = validation.validate();
  await flush();
  validation.revalidateSoon();
  time.advance(300);
  await flush();
  expect(judgements).toHaveLength(2);
  judgements[1]!.resolve(verdicts('invalid'));
  await flush();
  expect(ctx.state.get().verdicts).toEqual(verdicts('invalid'));
  judgements[0]!.resolve(verdicts('valid'));
  await expect(manual).resolves.toEqual(verdicts('valid'));
  expect.soft(ctx.state.get().verdicts).toEqual(verdicts('invalid'));
  expect(published).toEqual([verdicts('invalid')]);
});

it('hides old verdicts and ignores an older check while edits are still arriving', async () => {
  validation.validateNow();
  await flush();
  judgements[0]!.resolve(verdicts('valid'));
  await flush();
  const earlier = validation.validate();
  await flush();
  validation.revalidateSoon();
  expect(ctx.state.get().verdictsPending).toBe(true);
  time.advance(200);
  validation.revalidateSoon();
  judgements[1]!.resolve(verdicts('valid'));
  await earlier;
  time.advance(200);
  await flush();
  expect(judgements).toHaveLength(2);
  expect(published).toHaveLength(1);
  expect(ctx.state.get().verdictsPending).toBe(true);
  time.advance(100);
  await flush();
  judgements[2]!.reject(new Error('check interrupted'));
  await flush();
  expect(ctx.state.get()).toMatchObject({ verdictsPending: true, validationFailed: true });
  const retry = validation.validate();
  await flush();
  judgements[3]!.resolve(verdicts('invalid'));
  await retry;
  expect(ctx.state.get()).toMatchObject({ verdictsPending: false, validationFailed: false });
  expect(published).toEqual([verdicts('valid'), verdicts('invalid')]);
});

it('a late failure from before an edit cannot mark a newer result as failed', async () => {
  const earlier = validation.validate();
  await flush();
  validation.revalidateSoon();
  time.advance(300);
  await flush();
  judgements[1]!.resolve(verdicts('invalid'));
  await flush();
  judgements[0]!.reject(new Error('earlier check failed'));
  await expect(earlier).rejects.toThrow('earlier check failed');
  expect(ctx.state.get()).toMatchObject({
    verdicts: verdicts('invalid'),
    verdictsPending: false,
    validationFailed: false,
  });
  expect(published).toEqual([verdicts('invalid')]);
});

describe('a change of trust', () => {
  const another = { anchors: async () => [new Uint8Array([1])] };
  const changeTrust = () => ctx.settings().api.updateSettings({ trust: another });
  const pending = () => ctx.state.get().verdictsPending;

  /** Verdicts published before the change, under the first `trust`. */
  async function judged(): Promise<void> {
    validation.validateNow();
    await flush();
    judgements.shift()!.resolve(verdicts('valid-untrusted'));
    await flush();
    expect(ctx.state.get().verdicts).toEqual(verdicts('valid-untrusted'));
    published.length = 0;
  }

  it('does not schedule a second check when a pending edit triggers a change of trust', async () => {
    await judged();
    ctx.state.onChange(({ next }) => {
      if (next.verdictsPending) changeTrust();
    });
    validation.revalidateSoon();
    await flush();
    expect(judgements).toHaveLength(1);
    judgements[0]!.resolve(verdicts('invalid'));
    await flush();
    time.advance(300);
    await flush();
    expect(judgements).toHaveLength(1);
    expect(published).toEqual([verdicts('invalid')]);
  });

  it('marks the verdicts pending at once, and judges again', async () => {
    await judged();
    changeTrust();
    expect(pending()).toBe(true);
    await flush();
    expect(judgements).toHaveLength(1);

    judgements[0]!.resolve(verdicts('valid'));
    await flush();
    expect(pending()).toBe(false);
    expect(ctx.state.get().verdicts).toEqual(verdicts('valid'));
    expect(published).toEqual([verdicts('valid')]);
  });

  it('a check asked for by hand that ends late resolves, and publishes nothing', async () => {
    await judged();
    const asked = validation.validate();
    await flush();
    changeTrust();
    await flush();
    expect(judgements).toHaveLength(2);

    judgements[0]!.resolve(verdicts('invalid'));
    await expect(asked).resolves.toEqual(verdicts('invalid'));
    // The old verdicts stay, still marked as pending.
    expect(ctx.state.get().verdicts).toEqual(verdicts('valid-untrusted'));
    expect(pending()).toBe(true);
    expect(published).toEqual([]);

    judgements[1]!.resolve(verdicts('valid'));
    await flush();
    expect(ctx.state.get().verdicts).toEqual(verdicts('valid'));
    expect(pending()).toBe(false);
    expect(published).toEqual([verdicts('valid')]);
  });

  it('marks a replacement pending even when the first check failed', async () => {
    validation.validateNow();
    await flush();
    judgements[0]!.reject(new Error('interrupted'));
    await flush();
    expect(ctx.state.get()).toMatchObject({ verdicts: null, validationFailed: true });
    changeTrust();
    expect(ctx.state.get()).toMatchObject({
      verdicts: null,
      verdictsPending: true,
      validationFailed: false,
    });
    await flush();
    judgements[1]!.resolve(verdicts('valid'));
    await flush();
    expect(pending()).toBe(false);
    expect(published).toEqual([verdicts('valid')]);
  });

  it('marks a replacement pending when the first check is still running', async () => {
    validation.validateNow();
    await flush();
    changeTrust();
    expect(pending()).toBe(true);
    await flush();
    expect(judgements).toHaveLength(2);

    judgements[0]!.resolve(verdicts('invalid'));
    await flush();
    expect(ctx.state.get().verdicts).toBeNull();
    judgements[1]!.resolve(verdicts('valid'));
    await flush();
    expect(published).toEqual([verdicts('valid')]);
  });

  it('replaces a first manual check if trust changes while it runs', async () => {
    const asked = validation.validate();
    await flush();
    changeTrust();
    await flush();
    judgements[0]!.resolve(verdicts('valid'));
    await asked;
    expect(published).toEqual([]);
    expect(judgements).toHaveLength(2);
    judgements[1]!.resolve(verdicts('valid-untrusted'));
    await flush();
    expect(published).toEqual([verdicts('valid-untrusted')]);
  });

  it('does not emit an old verdict when a state listener changes trust as it lands', async () => {
    let changed = false;
    ctx.state.onChange(() => {
      if (changed) return;
      changed = true;
      changeTrust();
    });
    validation.validateNow();
    await flush();
    judgements[0]!.resolve(verdicts('valid'));
    await flush();
    expect(pending()).toBe(true);
    expect(published).toEqual([]);
    judgements[1]!.resolve(verdicts('valid-untrusted'));
    await flush();
    expect(pending()).toBe(false);
    expect(published).toEqual([verdicts('valid-untrusted')]);
  });

  it('with nothing judged and nothing running, judges nothing', async () => {
    changeTrust();
    await flush();
    expect(judgements).toHaveLength(0);
    expect(pending()).toBe(false);
  });

  it('another setting judges nothing again', async () => {
    await judged();
    ctx.settings().api.updateSettings({ timestampTrust: another, allowCertify: true });
    await flush();
    expect(judgements).toHaveLength(0);
    expect(pending()).toBe(false);
  });

  it('ignores a late failure under superseded trust', async () => {
    await judged();
    const asked = validation.validate();
    await flush();
    changeTrust();
    await flush();
    judgements[0]!.reject(new Error('failed'));
    await expect(asked).rejects.toThrow('failed');
    expect(ctx.state.get().validationFailed).toBe(false);
    expect(pending()).toBe(true);
    judgements[1]!.resolve(verdicts('valid'));
    await flush();
    expect(published).toEqual([verdicts('valid')]);
  });

  it('a failure leaves old verdicts pending until a successful retry', async () => {
    await judged();
    changeTrust();
    await flush();
    judgements[0]!.reject(new Error('the validator broke'));
    await flush();
    expect(pending()).toBe(true);
    expect(ctx.state.get().validationFailed).toBe(true);
    expect(logged).toHaveBeenCalledWith('[signature] validation failed:', expect.anything());
    const retry = validation.validate();
    await flush();
    judgements[1]!.resolve(verdicts('valid'));
    await retry;
    expect(ctx.state.get().validationFailed).toBe(false);
    expect(pending()).toBe(false);
    expect(published).toEqual([verdicts('valid')]);
  });
});
