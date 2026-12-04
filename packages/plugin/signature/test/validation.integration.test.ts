/**
 * A document closed while its signatures are being judged, with the real plugins on a real
 * engine: signing starts a judgement, and an app that closes the document a moment after `sign()`
 * resolves closes it during that judgement. Nothing is reported to the kernel and nothing is
 * logged, whether the close comes a moment after, while the judgement waits for the trust
 * anchors, during a `validate()` the app asked for, which rejects `instance-closed` without
 * waiting for the anchors, or from a store subscriber as the verdicts land.
 */
import { createKernel, timerClock } from '@embedpdf/core';
import { createTestSigner, type TestSigner } from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import { BARE_PAGE_FIXTURE_PDF } from '@embedpdf/engine-core/conformance';
import { annotationPlugin } from '@embedpdf/plugin-annotation';
import { formPlugin } from '@embedpdf/plugin-form';
import { interactionPlugin } from '@embedpdf/plugin-interaction';
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest';

import { SignatureToken, type SignatureCapability } from '../src/contract';
import { signaturePlugin } from '../src/signature.plugin';

type LocalEngine = Awaited<ReturnType<typeof createLocalEngine>>;

let engine: LocalEngine;
let signer: TestSigner;
/** One page with one empty signature field, `sig`. */
let form: Uint8Array;

beforeAll(async () => {
  engine = await createLocalEngine({ runtime: { prefer: 'wasm' } });
  signer = await createTestSigner({ commonName: 'Dana Smith' });
  const author = await engine.open(
    { kind: 'bytes', id: 'validation-author', bytes: BARE_PAGE_FIXTURE_PDF.slice() },
    { scope: ['*'] },
  );
  try {
    const page = (await author.pages.list()).pages[0]!.ref;
    await author.forms.create({
      kind: 'signature',
      name: 'sig',
      widgets: [{ page, rect: { x: 20, y: 20, width: 150, height: 50 } }],
    } as never);
    form = await author.download();
  } finally {
    await author.close();
  }
});
afterAll(async () => {
  await engine.destroy();
});

/** The trust anchors, held back until the test lets them go: a judgement waits there. */
function heldAnchors() {
  let letGo!: () => void;
  const released = new Promise<void>((resolve) => (letGo = resolve));
  let asks = 0;
  const waiting: { asks: number; reached: () => void }[] = [];
  return {
    trust: {
      anchors: async () => {
        asks += 1;
        for (const wait of waiting) if (asks >= wait.asks) wait.reached();
        await released;
        return [signer.certificate];
      },
    },
    /** Resolves once `count` judgements asked for the anchors. */
    asked: (count: number) =>
      new Promise<void>((reached) => {
        if (asks >= count) reached();
        else waiting.push({ asks: count, reached });
      }),
    letGo,
  };
}

/** What the kernel reported and what was logged, from the boot on. */
let reported: unknown[];
let logged: ReturnType<typeof vi.spyOn>;
beforeEach(() => {
  reported = [];
  logged = vi.spyOn(console, 'error').mockImplementation(() => {});
});
afterEach(() => {
  logged.mockRestore();
});

let openCount = 0;
async function boot(trust?: ReturnType<typeof heldAnchors>['trust']) {
  const kernel = createKernel({
    clock: timerClock,
    engine,
    report: (error) => reported.push(error),
    plugins: [
      interactionPlugin(),
      annotationPlugin(),
      formPlugin(),
      signaturePlugin({ signingKey: () => signer, ...(trust ? { trust } : {}) }),
    ],
  });
  const id = `validation-${++openCount}`;
  await kernel.documents.open({ kind: 'bytes', id, bytes: form.slice() }, {
    scope: ['*'],
  } as never);
  const signature: SignatureCapability = kernel.capability(SignatureToken);
  await signature.refresh();
  const validatedAfterClose: unknown[] = [];
  let closing: Promise<void> | null = null;
  signature.onValidated((event) => {
    if (closing) validatedAfterClose.push(event);
  });
  /** Starts the close at once; resolves when it's through. */
  const close = () => (closing ??= kernel.documents.close(id));
  return { kernel, id, signature, validatedAfterClose, close };
}

/** Longer than the pause before a re-judgement and than a judgement on this one-page form. */
const settle = () => new Promise((resolve) => setTimeout(resolve, 500));

describe('a document closed while its signatures are judged', () => {
  it('reports nothing and logs nothing when it closes a moment after sign() resolves', async () => {
    const { signature, validatedAfterClose, close } = await boot();
    await signature.sign({ field: { kind: 'fqn', name: 'sig' } });
    // One turn of the timers: the judgement the signing started is running by then.
    await new Promise((resolve) => setTimeout(resolve, 0));
    await close();
    await settle();

    expect(reported).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
    expect(validatedAfterClose).toEqual([]);
  });

  it('reports nothing and logs nothing when it closes while a judgement waits for the anchors', async () => {
    const anchors = heldAnchors();
    const { signature, validatedAfterClose, close } = await boot(anchors.trust);
    await signature.sign({ field: { kind: 'fqn', name: 'sig' } });
    await anchors.asked(1);
    await close();
    anchors.letGo();
    await settle();

    expect(reported).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
    expect(validatedAfterClose).toEqual([]);
  });

  it('rejects a validate() it overtakes with instance-closed, and reports and logs nothing', async () => {
    const anchors = heldAnchors();
    const { signature, validatedAfterClose, close } = await boot(anchors.trust);
    await signature.sign({ field: { kind: 'fqn', name: 'sig' } });
    await anchors.asked(1); // the judgement the signing started
    const asked = signature.validate();
    await anchors.asked(2);
    await close();

    // Still held: the call doesn't wait for the anchors.
    await expect(asked).rejects.toMatchObject({ code: 'instance-closed' });
    anchors.letGo();
    await settle();
    expect(reported).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
    expect(validatedAfterClose).toEqual([]);
  });

  it('fires no onValidated when a store subscriber closes it as the verdicts land', async () => {
    const { kernel, id, signature, validatedAfterClose, close } = await boot();
    await signature.sign({ field: { kind: 'fqn', name: 'sig' } });
    await settle();
    const slice = () => kernel.getState().plugins[`signature::${id}`] as { verdicts: unknown };
    const before = slice().verdicts;
    kernel.subscribe(() => {
      if (slice()?.verdicts !== before) void close();
    });

    // Published before the close: the call has its verdicts, and no listener hears of them.
    await expect(signature.validate()).resolves.toHaveLength(1);
    await close();
    await settle();
    expect(reported).toEqual([]);
    expect(logged).not.toHaveBeenCalled();
    expect(validatedAfterClose).toEqual([]);
  });
});
