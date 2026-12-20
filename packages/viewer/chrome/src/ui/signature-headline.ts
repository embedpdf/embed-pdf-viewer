/**
 * The line both signature panels lead with: a verdict as one of six headlines, each with its
 * words and its color. The panels show the verdict that counts unsaved edits, so it has two
 * summaries: `summary` is what a save would write and `persistedSummary` what the loaded file
 * says. A headline never reads better than the loaded file.
 */
import type { SignatureVerdict } from '@embedpdf/react/signature';

export type SignatureHeadline =
  | 'valid'
  | 'valid-untrusted'
  | 'valid-unchecked'
  | 'invalid'
  | 'invalid-once-saved'
  | 'indeterminate';

/** The summaries from the worst to the best. */
const WORST_FIRST = ['invalid', 'indeterminate', 'valid-untrusted', 'valid'] as const;

/**
 * The headline of a verdict. `invalid-once-saved` reads "valid, invalid once saved", so it is
 * only for a signature that reads valid in the loaded file, its signer trusted or not, and that
 * a save would invalidate. Every other headline is the worse of the two summaries: a signature
 * that is invalid in the loaded file reads invalid also when unsaved edits take the reason
 * back, and one the loaded file leaves undecided never reads valid.
 *
 * A valid signature whose signer isn't trusted says which of two answers that is:
 * `valid-untrusted` when the sources answered and none vouches, `valid-unchecked` when nothing
 * could check the signer (trust `unknown`: no `trust`, or a source that couldn't answer).
 */
export function headlineOf(
  verdict: Pick<
    SignatureVerdict,
    'summary' | 'persistedSummary' | 'invalidationPredicted' | 'trust'
  >,
): SignatureHeadline {
  const { summary, persistedSummary } = verdict;
  if (verdict.invalidationPredicted && persistedSummary !== 'indeterminate') {
    return 'invalid-once-saved';
  }
  const worse =
    WORST_FIRST.find((each) => each === summary || each === persistedSummary) ?? 'indeterminate';
  return worse === 'valid-untrusted' && verdict.trust === 'unknown' ? 'valid-unchecked' : worse;
}

/** The words of each headline, as translation keys. */
export const HEADLINE_KEYS: Record<SignatureHeadline, string> = {
  valid: 'demo.verdictValid',
  'valid-untrusted': 'demo.verdictValidUntrusted',
  'valid-unchecked': 'demo.verdictValidUnchecked',
  invalid: 'demo.verdictInvalid',
  'invalid-once-saved': 'demo.verdictWillInvalidate',
  indeterminate: 'demo.verdictIndeterminate',
};

/** The color of each headline: green holds, amber warns, red is proof of a broken signature. */
export const HEADLINE_TONES: Record<SignatureHeadline, string> = {
  valid: 'text-green-600',
  'valid-untrusted': 'text-amber-600',
  'valid-unchecked': 'text-amber-600',
  invalid: 'text-red-600',
  'invalid-once-saved': 'text-amber-600',
  indeterminate: 'text-fg-muted',
};
