/**
 * `validateField()` answers from its own check: another check that publishes as it ends doesn't
 * change its answer. The document is a real one with one signature field, `sig`; the validator is
 * replaced, so the test decides when each check ends and what it finds.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createTestContext, withTemporaryInput } from '@embedpdf/core/testing';
import type { SignatureVerdict } from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import type { FormFieldRef } from '@embedpdf/engine-core/runtime';
import { FormToken } from '@embedpdf/plugin-form/contract';
import { afterAll, beforeAll, expect, it, vi } from 'vitest';

import { SIGNATURE_DEFAULTS } from '../../src/contract';
import { createSignatureController } from '../../src/controller';
import { initialSignatureModel } from '../../src/model';

/** The checks started, in order; each ends when the test settles it. */
const judgements: { resolve: (verdicts: readonly SignatureVerdict[]) => void }[] = [];

// The plugin imports the validator when it first judges. Two imports started in the same tick
// don't both get this stand-in, so the case starts its calls a tick apart.
vi.mock('@embedpdf/core-signature', async (importOriginal) => ({
  ...(await importOriginal<typeof import('@embedpdf/core-signature')>()),
  validateSignatures: () =>
    new Promise((resolve) => {
      judgements.push({ resolve });
    }),
}));

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '../../../../engine/main/test/fixtures');
const SIG: FormFieldRef = { kind: 'fqn', name: 'sig' };

/** A verdict on the signature at `index`, told apart from another by its summary. */
const verdicts = (
  summary: SignatureVerdict['summary'],
  index: number,
): readonly SignatureVerdict[] => [
  {
    summary,
    signature: { index, field: SIG },
    modifications: { verdict: 'unchanged', basis: 'persisted', detail: null },
  } as unknown as SignatureVerdict,
];

/** Let every promise step that can run, run. */
const flush = () => new Promise((resolve) => setTimeout(resolve, 0));

let engine: Awaited<ReturnType<typeof createLocalEngine>>;
let bytes: Uint8Array;

beforeAll(async () => {
  engine = await createLocalEngine();
  bytes = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
  await import('@embedpdf/core-signature');
});
afterAll(async () => {
  await engine.destroy();
});

it("validateField() resolves its own check's verdict when another check publishes as it ends", async () => {
  const doc = await engine.open({ kind: 'bytes', id: 'judging-1', bytes }, { scope: ['*'] });
  const ctx = createTestContext({
    id: 'signature',
    state: initialSignatureModel(),
    settings: { defaults: SIGNATURE_DEFAULTS },
    documentId: 'judging-1',
    doc,
    capabilities: [
      [
        FormToken,
        {
          getFieldForWidget: () => null,
          get: () => ({ groupId: null }),
          commitDraftTexts: async () => [],
          whenSynced: async () => undefined,
        },
      ],
    ],
  });
  try {
    const signature = ctx.connect(createSignatureController(ctx));
    await signature.refresh();
    const { index } = signature.getSnapshot()!.signatures[0]!;

    const field = withTemporaryInput(SIG, (ref) =>
      signature.validateField(ref, { until: 'persisted' }),
    );
    await flush();
    const other = signature.validate();
    await flush();
    expect(judgements).toHaveLength(2);
    // Both end in the same turn, the field's first: the other check's verdicts are published last.
    judgements[0]!.resolve(verdicts('valid', index));
    judgements[1]!.resolve(verdicts('invalid', index));

    await expect(field).resolves.toMatchObject({ summary: 'valid' });
    await other;
    expect(signature.getVerdict(SIG)).toMatchObject({ summary: 'invalid' });
  } finally {
    await ctx.destroy();
    await doc.close();
  }
});
