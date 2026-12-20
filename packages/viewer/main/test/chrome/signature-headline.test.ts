/**
 * The headline of a signature in the viewer's panels, from the verdict's two summaries: what a
 * save would write, and what the loaded file says. A signature that a save would invalidate
 * reads "valid, invalid once saved" when it reads valid in the loaded file, and only then.
 * Every other headline is the worse of the two, so a panel never reads better than the file.
 */
import { describe, expect, it } from 'vitest';

import {
  HEADLINE_KEYS,
  HEADLINE_TONES,
  headlineOf,
  type SignatureHeadline,
} from '../../../chrome/src/ui/signature-headline';

type Verdict = Parameters<typeof headlineOf>[0];
type Summary = Verdict['summary'];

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
