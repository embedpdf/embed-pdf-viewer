/**
 * The line a verdict leads with: one of six headlines, each with its words and its color, for a
 * signature in both signature panels and for the whole document above the page. The viewer
 * judges unsaved edits, so a verdict has two summaries, `summary` for what a save would write and
 * `persistedSummary` for what the loaded file says, and `shownSummary` is the one to show. A
 * headline never reads better than the loaded file, and the document's reads what the headline
 * of its worst signature reads.
 */
import type { DocumentVerdict, SignatureVerdict } from '@embedpdf/react/signature';

export type SignatureHeadline =
  | 'valid'
  | 'valid-untrusted'
  | 'valid-unchecked'
  | 'invalid'
  | 'invalid-once-saved'
  | 'indeterminate';

/**
 * The headline of a verdict: `shownSummary`, or `invalid-once-saved` ("valid, invalid once
 * saved") for one that reads valid in the loaded file, its signer trusted or not, and that a save
 * would invalidate.
 *
 * A valid verdict whose signer isn't trusted says which of two answers that is:
 * `valid-untrusted` when the sources answered and none vouches, `valid-unchecked` when nothing
 * could check the signer (trust `unknown`: no `trust`, or a source that couldn't answer).
 */
export function headlineOf(
  verdict: Pick<SignatureVerdict, 'shownSummary' | 'invalidationPredicted' | 'trust'>,
): SignatureHeadline {
  const { shownSummary } = verdict;
  const holds = shownSummary === 'valid' || shownSummary === 'valid-untrusted';
  if (verdict.invalidationPredicted && holds) return 'invalid-once-saved';
  return shownSummary === 'valid-untrusted' && verdict.trust === 'unknown'
    ? 'valid-unchecked'
    : shownSummary;
}

/** The headline of the whole document, by the same rule: its signer is the one that decides. */
export const documentHeadlineOf = (verdict: DocumentVerdict): SignatureHeadline =>
  headlineOf({
    shownSummary: verdict.shownSummary,
    invalidationPredicted: verdict.invalidationPredicted,
    trust: verdict.decidedBy.trust,
  });

/** The words of each headline, as translation keys. */
export const HEADLINE_KEYS: Record<SignatureHeadline, string> = {
  valid: 'demo.verdictValid',
  'valid-untrusted': 'demo.verdictValidUntrusted',
  'valid-unchecked': 'demo.verdictValidUnchecked',
  invalid: 'demo.verdictInvalid',
  'invalid-once-saved': 'demo.verdictWillInvalidate',
  indeterminate: 'demo.verdictIndeterminate',
};

/** The words of each headline for the whole document, as translation keys. */
export const DOCUMENT_HEADLINE_KEYS: Record<SignatureHeadline, string> = {
  valid: 'demo.documentVerdictValid',
  'valid-untrusted': 'demo.documentVerdictValidUntrusted',
  'valid-unchecked': 'demo.documentVerdictValidUnchecked',
  invalid: 'demo.documentVerdictInvalid',
  'invalid-once-saved': 'demo.documentVerdictWillInvalidate',
  indeterminate: 'demo.documentVerdictIndeterminate',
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
