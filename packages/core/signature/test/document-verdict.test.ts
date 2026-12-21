/**
 * The answer to show for one signature, and the verdict of a whole document. The first part
 * builds verdicts by hand, to reach every pair of answers; the second signs real documents.
 */
import { readFile } from 'node:fs/promises';
import { dirname, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';

import { createLocalEngine } from '@embedpdf/engine';
import type { DocumentHandle, Engine } from '@embedpdf/engine-core/runtime';
import { afterAll, beforeAll, describe, expect, test } from 'vitest';

import { shownSummaryOf } from '../src/document-verdict';
import {
  createTestSigner,
  createTestTimestampAuthority,
  documentVerdict,
  sign,
  validateSignatures,
  type DocumentVerdict,
  type SignatureVerdict,
  type TestSigner,
  type TestTimestampAuthority,
  type TrustPort,
} from '../src/index';

type Summary = SignatureVerdict['summary'];

const WORST_FIRST: readonly Summary[] = ['invalid', 'indeterminate', 'valid-untrusted', 'valid'];
const worst = (summaries: readonly Summary[]): Summary =>
  WORST_FIRST.find((summary) => summaries.includes(summary))!;
const holds = (summary: Summary) => summary === 'valid' || summary === 'valid-untrusted';

/** The line a verdict leads with, as the docs read it: the answer to show, or the warning. */
type Line = Summary | 'invalid-once-saved';
const LINES_WORST_FIRST: readonly Line[] = [
  'invalid',
  'indeterminate',
  'invalid-once-saved',
  'valid-untrusted',
  'valid',
];
const lineOf = (verdict: Pick<DocumentVerdict, 'shownSummary' | 'invalidationPredicted'>): Line =>
  verdict.invalidationPredicted && holds(verdict.shownSummary)
    ? 'invalid-once-saved'
    : verdict.shownSummary;

interface Place {
  /** The revision the signature seals; `null` when it seals no whole revision. */
  revisionIndex?: number | null;
  laterRevisions?: number;
  certification?: boolean;
  field?: string;
}

let made = 0;
/**
 * A verdict by what a save would write (`summary`) and what the loaded file says (`persisted`),
 * with the derived answers as `validateSignatures` fills them.
 */
function verdict(summary: Summary, persisted: Summary = summary, place: Place = {}) {
  const index = made++;
  return {
    signature: {
      index,
      fieldName: place.field ?? `sig${index}`,
      revisionIndex: place.revisionIndex === undefined ? index : place.revisionIndex,
      catalogCertification: place.certification ?? false,
    },
    summary,
    persistedSummary: persisted,
    invalidationPredicted: summary === 'invalid' && persisted !== 'invalid',
    shownSummary: shownSummaryOf(summary, persisted),
    modifications: {
      verdict: place.laterRevisions ? 'permitted' : 'unchanged',
      basis: 'persisted',
      ...(place.laterRevisions ? { laterRevisions: place.laterRevisions } : {}),
    },
  } as unknown as SignatureVerdict;
}

/**
 * Every pair one signature can have. Only `modifications` differs between the two answers, so a
 * signer trusted in one is trusted in the other: `valid` and `valid-untrusted` never meet.
 */
const REACHABLE: [Summary, Summary][] = [];
for (const holding of ['valid', 'valid-untrusted'] as const) {
  for (const summary of ['invalid', 'indeterminate', holding] as const) {
    for (const persisted of ['invalid', 'indeterminate', holding] as const) {
      if (!REACHABLE.some(([s, p]) => s === summary && p === persisted)) {
        REACHABLE.push([summary, persisted]);
      }
    }
  }
}

describe('the answer to show for one signature', () => {
  // Every pair of `summary` (rows) and `persistedSummary` (columns).
  test.each([
    ['valid', 'valid', 'valid'],
    ['valid', 'valid-untrusted', 'valid-untrusted'],
    ['valid', 'indeterminate', 'indeterminate'],
    ['valid', 'invalid', 'invalid'],
    ['valid-untrusted', 'valid', 'valid-untrusted'],
    ['valid-untrusted', 'valid-untrusted', 'valid-untrusted'],
    ['valid-untrusted', 'indeterminate', 'indeterminate'],
    ['valid-untrusted', 'invalid', 'invalid'],
    ['indeterminate', 'valid', 'indeterminate'],
    ['indeterminate', 'valid-untrusted', 'indeterminate'],
    ['indeterminate', 'indeterminate', 'indeterminate'],
    ['indeterminate', 'invalid', 'invalid'],
    // A save would invalidate one that holds in the file: the file's answer, with the warning.
    ['invalid', 'valid', 'valid'],
    ['invalid', 'valid-untrusted', 'valid-untrusted'],
    // One that is indeterminate in the file and that a save would invalidate reads invalid.
    ['invalid', 'indeterminate', 'invalid'],
    ['invalid', 'invalid', 'invalid'],
  ] as [Summary, Summary, Summary][])('%s once saved, %s in the file: %s', (s, p, shown) => {
    expect(shownSummaryOf(s, p)).toBe(shown);
  });

  test('it never reads better than the file, and the line warns where it reads better than a save', () => {
    for (const [s, p] of REACHABLE) {
      const one = verdict(s, p);
      expect(WORST_FIRST.indexOf(one.shownSummary)).toBeLessThanOrEqual(WORST_FIRST.indexOf(p));
      if (WORST_FIRST.indexOf(one.shownSummary) > WORST_FIRST.indexOf(s)) {
        expect(lineOf(one), `${s}/${p}`).toBe('invalid-once-saved');
      }
    }
  });
});

describe('the verdict of a whole document, from its signatures', () => {
  test('a document with nothing signed has none', () => {
    expect(documentVerdict([])).toBeNull();
  });

  test.each(REACHABLE)(
    'one signature, %s once saved and %s in the file: its own answers',
    (s, p) => {
      const one = verdict(s, p);
      const document = documentVerdict([one])!;
      expect(document).toEqual({
        summary: s,
        persistedSummary: p,
        shownSummary: one.shownSummary,
        invalidationPredicted: one.invalidationPredicted,
        decidedBy: one,
        coverage: { last: one, complete: true },
        certification: null,
      });
    },
  );

  test('every combination of one to three signatures reads what its worst signature reads', () => {
    const combinations = (count: number): SignatureVerdict[][] =>
      count === 0
        ? [[]]
        : combinations(count - 1).flatMap((rest) =>
            REACHABLE.map(([s, p]) => [...rest, verdict(s, p)]),
          );
    let checked = 0;
    for (const count of [1, 2, 3]) {
      for (const verdicts of combinations(count)) {
        const document = documentVerdict(verdicts)!;
        const label = verdicts.map((one) => `${one.summary}/${one.persistedSummary}`).join(' + ');
        const lines = verdicts.map(lineOf);
        const worstLine = LINES_WORST_FIRST.find((line) => lines.includes(line));
        expect(lineOf(document), label).toBe(worstLine);
        expect(lineOf(document.decidedBy), label).toBe(worstLine);
        expect(document.summary, label).toBe(worst(verdicts.map((one) => one.summary)));
        expect(document.persistedSummary, label).toBe(
          worst(verdicts.map((one) => one.persistedSummary)),
        );
        expect(document.shownSummary, label).toBe(worst(verdicts.map((one) => one.shownSummary)));
        checked++;
      }
    }
    expect(checked).toBe(14 + 14 ** 2 + 14 ** 3);
  });

  test('the worst decides, and among equals the one signed first is named', () => {
    const second = verdict('indeterminate', 'indeterminate', { revisionIndex: 2 });
    const first = verdict('indeterminate', 'indeterminate', { revisionIndex: 1 });
    const fine = verdict('valid', 'valid', { revisionIndex: 0 });
    expect(documentVerdict([fine, second, first])).toMatchObject({
      summary: 'indeterminate',
      shownSummary: 'indeterminate',
      decidedBy: first,
    });
    // The list's order doesn't decide; the signing order does.
    expect(documentVerdict([first, second, fine])!.decidedBy).toBe(first);
  });

  test('one a save would invalidate reads worse than any that holds', () => {
    const untrusted = verdict('valid-untrusted', 'valid-untrusted', { revisionIndex: 0 });
    const breaking = verdict('invalid', 'valid', { revisionIndex: 1 });
    const document = documentVerdict([untrusted, breaking])!;
    expect(document).toMatchObject({
      summary: 'invalid',
      persistedSummary: 'valid-untrusted',
      shownSummary: 'valid-untrusted',
      invalidationPredicted: true,
      decidedBy: breaking,
    });
    // Indeterminate is worse still.
    const unknown = verdict('indeterminate', 'indeterminate', { revisionIndex: 2 });
    expect(documentVerdict([untrusted, breaking, unknown])!.decidedBy).toBe(unknown);
  });

  test('one that seals no whole revision is never signed first or last before one that does', () => {
    const loose = verdict('indeterminate', 'indeterminate', { revisionIndex: null });
    const sealed = verdict('indeterminate', 'indeterminate', { revisionIndex: 3 });
    const document = documentVerdict([loose, sealed])!;
    expect(document.decidedBy).toBe(sealed);
    expect(document.coverage).toEqual({ last: sealed, complete: true });
    // With no place for any, the list's order decides.
    const other = verdict('indeterminate', 'indeterminate', { revisionIndex: null });
    expect(documentVerdict([loose, other])).toMatchObject({
      decidedBy: loose,
      coverage: { last: other, complete: false },
    });
  });

  test('coverage: the one signed last, and whether anything follows it', () => {
    const early = verdict('valid', 'valid', { revisionIndex: 0, laterRevisions: 2 });
    const late = verdict('valid', 'valid', { revisionIndex: 1 });
    expect(documentVerdict([late, early])!.coverage).toEqual({ last: late, complete: true });

    const followed = verdict('valid', 'valid', { revisionIndex: 1, laterRevisions: 1 });
    expect(documentVerdict([early, followed])!.coverage).toEqual({
      last: followed,
      complete: false,
    });
    // Coverage is a fact of its own: it changes no answer.
    expect(documentVerdict([early, followed])).toMatchObject({
      summary: 'valid',
      shownSummary: 'valid',
    });
  });

  test('the certification, when there is one', () => {
    const certification = verdict('valid', 'valid', { revisionIndex: 0, certification: true });
    const approval = verdict('valid', 'valid', { revisionIndex: 1 });
    expect(documentVerdict([certification, approval])!.certification).toBe(certification);
    expect(documentVerdict([approval])!.certification).toBeNull();
  });
});

const here = dirname(fileURLToPath(import.meta.url));
const fixtures = resolve(here, '..', '..', '..', 'engine', 'main', 'test', 'fixtures');
const FIELD = { kind: 'fqn', name: 'sig' } as const;

describe('the verdict of a signed document', () => {
  let engine: Engine;
  /** An engine that lets a change through that the document's signatures forbid, to judge it. */
  let permissive: Engine;
  let base: Uint8Array;
  let signer: TestSigner;
  let stamper: TestTimestampAuthority;
  let trust: TrustPort;
  let opened = 0;

  beforeAll(async () => {
    engine = createLocalEngine({ runtime: { prefer: 'wasm' } });
    permissive = createLocalEngine({ runtime: { prefer: 'wasm' }, signedDocumentPolicy: 'permit' });
    base = new Uint8Array(await readFile(resolve(fixtures, 'unsigned_sigfield.pdf')));
    signer = await createTestSigner({ commonName: 'Document verdict' });
    stamper = await createTestTimestampAuthority({ commonName: 'Document stamper' });
    trust = {
      anchors: async () => [signer.certificate],
      timestampAnchors: async () => [stamper.certificate],
    };
  });
  afterAll(async () => {
    await engine.destroy();
    await permissive.destroy();
  });

  async function withDocument<T>(
    bytes: Uint8Array,
    body: (doc: DocumentHandle) => Promise<T>,
    on: Engine = engine,
  ): Promise<T> {
    const doc = await on.open(
      { kind: 'bytes', id: `document-verdict-${opened++}`, bytes },
      { scope: ['*'] },
    );
    try {
      return await body(doc);
    } finally {
      await doc.close();
    }
  }

  const firstPage = async (doc: DocumentHandle) => (await doc.pages.list()).pages[0]!;

  /** A change an approval signature allows, and a certification for form filling doesn't. */
  async function addComment(doc: DocumentHandle): Promise<void> {
    const page = await firstPage(doc);
    await doc.page(page.ref).annotations.create({
      subtype: 'text',
      rect: { x: 40, y: 40, width: 20, height: 20 },
      contents: 'Looks good to us.',
    } as never);
  }

  /** A change no signature allows: a new form field. */
  async function addField(doc: DocumentHandle): Promise<void> {
    const page = await firstPage(doc);
    await doc.forms.create({
      kind: 'text',
      name: 'purchase_order',
      widgets: [{ page: page.ref, rect: { x: 40, y: 80, width: 120, height: 20 } }],
    } as never);
  }

  const judged = async (doc: DocumentHandle, until?: 'working-copy') =>
    documentVerdict(await validateSignatures(doc, { trust, ...(until ? { until } : {}) }));

  test('nothing signed: no verdict', async () => {
    await withDocument(base, async (doc) => {
      expect(await judged(doc)).toBeNull();
    });
  });

  test('an approval signature, then changes it allows and changes it forbids', async () => {
    const signed = await withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, key: signer });
      return new Uint8Array(await doc.download());
    });
    await withDocument(signed, async (doc) => {
      const [only] = await validateSignatures(doc, { trust });
      expect(await judged(doc)).toEqual({
        summary: 'valid',
        persistedSummary: 'valid',
        shownSummary: 'valid',
        invalidationPredicted: false,
        decidedBy: only,
        coverage: { last: only, complete: true },
        certification: null,
      });

      // A comment follows the signature, and the signature allows it.
      await addComment(doc);
      const commented = (await judged(doc, 'working-copy'))!;
      expect(commented).toMatchObject({ shownSummary: 'valid', invalidationPredicted: false });
      expect(commented.coverage.complete).toBe(false);
      expect(commented.coverage.last.modifications).toMatchObject({
        verdict: 'permitted',
        basis: 'working-copy',
        laterRevisions: 1,
      });
      // The loaded file alone: nothing follows it.
      expect((await judged(doc))!.coverage.complete).toBe(true);

      // A new field: valid in the file, invalid once saved.
      await addField(doc);
      const broken = (await judged(doc, 'working-copy'))!;
      expect(broken).toMatchObject({
        summary: 'invalid',
        persistedSummary: 'valid',
        shownSummary: 'valid',
        invalidationPredicted: true,
      });
      expect(lineOf(broken)).toBe('invalid-once-saved');
      expect(broken.coverage.last.modifications.verdict).toBe('forbidden');
    });
  });

  test('a certification and a document timestamp', async () => {
    const stamped = await withDocument(base, async (doc) => {
      await sign(doc, { field: FIELD, key: signer, certify: { permission: 2 } });
      await sign(doc, { kind: 'timestamp', key: stamper });
      return new Uint8Array(await doc.download());
    });
    await withDocument(
      stamped,
      async (doc) => {
        const verdicts = await validateSignatures(doc, { trust });
        const certification = verdicts.find((one) => one.signature.kind === 'signature')!;
        const timestamp = verdicts.find((one) => one.signature.kind === 'timestamp')!;
        expect(certification.signature.catalogCertification).toBe(true);
        // The document timestamp counts like a signature, and it was signed last.
        expect(documentVerdict(verdicts)).toEqual({
          summary: 'valid',
          persistedSummary: 'valid',
          shownSummary: 'valid',
          invalidationPredicted: false,
          decidedBy: certification,
          coverage: { last: timestamp, complete: true },
          certification,
        });

        // A comment the certification forbids: the certification decides, and a save would
        // invalidate the document.
        await addComment(doc);
        const commented = (await judged(doc, 'working-copy'))!;
        expect(commented).toMatchObject({
          summary: 'invalid',
          persistedSummary: 'valid',
          shownSummary: 'valid',
          invalidationPredicted: true,
        });
        expect(commented.decidedBy.signature.index).toBe(certification.signature.index);
        expect(commented.certification!.summary).toBe('invalid');
        expect(commented.coverage.last.signature.index).toBe(timestamp.signature.index);
        expect(commented.coverage.complete).toBe(false);
      },
      permissive,
    );
  });
});
