/**
 * The headline of a signature in the viewer's panels, from the verdict's two summaries: what a
 * save would write, and what the loaded file says. A signature that a save would invalidate
 * reads "valid, invalid once saved" when it reads valid in the loaded file, and only then.
 * Every other headline is the worse of the two, so a panel never reads better than the file.
 * The whole document's line reads by the same rule, and says what its worst signature says.
 */
import { describe, expect, it } from 'vitest';

import { documentVerdict, type SignatureVerdict } from '../../../../core/signature/src/index';
import { shownSummaryOf } from '../../../../core/signature/src/document-verdict';
import {
  DOCUMENT_HEADLINE_KEYS,
  HEADLINE_KEYS,
  HEADLINE_TONES,
  documentHeadlineOf,
  headlineOf,
  type SignatureHeadline,
} from '../../../chrome/src/ui/signature-headline';

type Summary = SignatureVerdict['summary'];
type Verdict = Pick<
  SignatureVerdict,
  'summary' | 'persistedSummary' | 'invalidationPredicted' | 'shownSummary' | 'trust'
>;

/**
 * A verdict by what a save would write, and by what the loaded file says (the same by default),
 * with `invalidationPredicted` as `validateSignatures` fills it. Its signer is trusted when
 * either summary is `valid`, and one the sources answered for otherwise.
 */
const verdictOf = (
  summary: Summary,
  persistedSummary: Summary = summary,
  trust: Verdict['trust'] = summary === 'valid' || persistedSummary === 'valid'
    ? 'trusted'
    : 'untrusted',
): Verdict => ({
  summary,
  persistedSummary,
  invalidationPredicted: summary === 'invalid' && persistedSummary !== 'invalid',
  shownSummary: shownSummaryOf(summary, persistedSummary),
  trust,
});

describe('headlineOf', () => {
  it('is the summary when the loaded file says the same', () => {
    expect(headlineOf(verdictOf('valid'))).toBe('valid');
    expect(headlineOf(verdictOf('valid-untrusted'))).toBe('valid-untrusted');
    expect(headlineOf(verdictOf('indeterminate'))).toBe('indeterminate');
    // A changed signed byte, a forbidden change saved in the file and a withdrawn certificate
    // read the same in both summaries, with unsaved edits and without.
    expect(headlineOf(verdictOf('invalid'))).toBe('invalid');
  });

  it('says invalid once saved for a signature that holds in the file and that a save would invalidate', () => {
    expect(headlineOf(verdictOf('invalid', 'valid'))).toBe('invalid-once-saved');
    // A signer nobody vouches for holds in the file just the same.
    expect(headlineOf(verdictOf('invalid', 'valid-untrusted'))).toBe('invalid-once-saved');
  });

  it('says invalid for a signature that is invalid in the loaded file, whatever a save would write', () => {
    // Unsaved edits take a forbidden change back: the file on disk still holds it.
    expect(headlineOf(verdictOf('valid', 'invalid'))).toBe('invalid');
    expect(headlineOf(verdictOf('valid-untrusted', 'invalid'))).toBe('invalid');
    expect(headlineOf(verdictOf('indeterminate', 'invalid'))).toBe('invalid');
  });

  it('never says valid for a signature the loaded file leaves undecided', () => {
    expect(headlineOf(verdictOf('valid', 'indeterminate'))).toBe('indeterminate');
    expect(headlineOf(verdictOf('valid-untrusted', 'indeterminate'))).toBe('indeterminate');
    // A save would write an invalid one: that is the worse of the two.
    expect(headlineOf(verdictOf('invalid', 'indeterminate'))).toBe('invalid');
  });

  it('is the worse of the two summaries for every other pair', () => {
    const worstFirst: Summary[] = ['invalid', 'indeterminate', 'valid-untrusted', 'valid'];
    const onceSaved = (summary: Summary, persisted: Summary) =>
      summary === 'invalid' && (persisted === 'valid' || persisted === 'valid-untrusted');
    for (const summary of worstFirst) {
      for (const persisted of worstFirst) {
        if (onceSaved(summary, persisted)) continue;
        const worse: SignatureHeadline =
          worstFirst[Math.min(worstFirst.indexOf(summary), worstFirst.indexOf(persisted))]!;
        expect(headlineOf(verdictOf(summary, persisted)), `${summary}, loaded ${persisted}`).toBe(
          worse,
        );
      }
    }
  });

  it('says signer not checked for a valid signature whose signer nothing could check', () => {
    expect(headlineOf(verdictOf('valid-untrusted', 'valid-untrusted', 'unknown'))).toBe(
      'valid-unchecked',
    );
    // The worse of the two summaries comes first: an undecided or invalid one says so.
    expect(headlineOf(verdictOf('valid-untrusted', 'indeterminate', 'unknown'))).toBe(
      'indeterminate',
    );
    expect(headlineOf(verdictOf('valid-untrusted', 'invalid', 'unknown'))).toBe('invalid');
    expect(headlineOf(verdictOf('invalid', 'valid-untrusted', 'unknown'))).toBe(
      'invalid-once-saved',
    );
    // A signer the sources answered for, and none vouches for, is not trusted.
    expect(headlineOf(verdictOf('valid-untrusted', 'valid-untrusted', 'untrusted'))).toBe(
      'valid-untrusted',
    );
  });

  it('has words and a color for every headline: red only for invalid, amber for a warning', () => {
    expect(HEADLINE_KEYS).toEqual({
      valid: 'demo.verdictValid',
      'valid-untrusted': 'demo.verdictValidUntrusted',
      'valid-unchecked': 'demo.verdictValidUnchecked',
      invalid: 'demo.verdictInvalid',
      'invalid-once-saved': 'demo.verdictWillInvalidate',
      indeterminate: 'demo.verdictIndeterminate',
    });
    expect(HEADLINE_TONES).toEqual({
      valid: 'text-green-600',
      'valid-untrusted': 'text-amber-600',
      'valid-unchecked': 'text-amber-600',
      invalid: 'text-red-600',
      'invalid-once-saved': 'text-amber-600',
      indeterminate: 'text-fg-muted',
    });
  });
});

describe('documentHeadlineOf', () => {
  /** Every pair one signature can have: a signer trusted in one answer is trusted in the other. */
  const reachable: [Summary, Summary][] = [];
  for (const holding of ['valid', 'valid-untrusted'] as const) {
    for (const summary of ['invalid', 'indeterminate', holding] as const) {
      for (const persisted of ['invalid', 'indeterminate', holding] as const) {
        if (!reachable.some(([s, p]) => s === summary && p === persisted)) {
          reachable.push([summary, persisted]);
        }
      }
    }
  }
  /** The panels' headlines from the worst: the line of a document reads the worst of them. */
  const worstFirst: SignatureHeadline[] = [
    'invalid',
    'indeterminate',
    'invalid-once-saved',
    'valid-untrusted',
    'valid-unchecked',
    'valid',
  ];
  let index = 0;
  const signed = (summary: Summary, persisted: Summary) =>
    ({
      ...verdictOf(summary, persisted),
      signature: { index, revisionIndex: index++, catalogCertification: false },
      modifications: { verdict: 'unchanged', basis: 'persisted' },
    }) as unknown as SignatureVerdict;

  it('reads what the headline of its worst signature reads, for every two signatures', () => {
    for (const [s1, p1] of reachable) {
      for (const [s2, p2] of reachable) {
        const verdicts = [signed(s1, p1), signed(s2, p2)];
        const panels = verdicts.map(headlineOf);
        const worst = worstFirst.find((headline) => panels.includes(headline));
        expect(documentHeadlineOf(documentVerdict(verdicts)!), `${s1}/${p1} + ${s2}/${p2}`).toBe(
          worst,
        );
      }
    }
  });

  it('says signer not checked by the signature that decides', () => {
    const unchecked = { ...signed('valid-untrusted', 'valid-untrusted'), trust: 'unknown' };
    expect(documentHeadlineOf(documentVerdict([unchecked as SignatureVerdict])!)).toBe(
      'valid-unchecked',
    );
  });

  it('has words for every headline', () => {
    expect(DOCUMENT_HEADLINE_KEYS).toEqual({
      valid: 'demo.documentVerdictValid',
      'valid-untrusted': 'demo.documentVerdictValidUntrusted',
      'valid-unchecked': 'demo.documentVerdictValidUnchecked',
      invalid: 'demo.documentVerdictInvalid',
      'invalid-once-saved': 'demo.documentVerdictWillInvalidate',
      indeterminate: 'demo.documentVerdictIndeterminate',
    });
  });
});
