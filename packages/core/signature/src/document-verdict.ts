/**
 * The verdict of a whole document: the line a PDF app leads with, such as Acrobat's bar above
 * the page. It is made from the signatures' verdicts and adds no fact of its own: each answer is
 * the worst of the same answer of every signature and document timestamp, and the coverage and
 * the certification are verdicts the list already holds.
 */
import type { SignatureVerdict } from './verdict';

type Summary = SignatureVerdict['summary'];

/** The summaries from the worst to the best. */
const WORST_FIRST: readonly Summary[] = ['invalid', 'indeterminate', 'valid-untrusted', 'valid'];

const rank = (summary: Summary): number => WORST_FIRST.indexOf(summary);

/** The worst of `summaries`, in the order {@link WORST_FIRST} gives. */
function worstOf(summaries: readonly Summary[]): Summary {
  return summaries.reduce((worst, each) => (rank(each) < rank(worst) ? each : worst));
}

/** The answer a signature still holds in the loaded file: valid, its signer trusted or not. */
const holds = (summary: Summary): boolean => summary === 'valid' || summary === 'valid-untrusted';

/**
 * The answer to show for a verdict's two summaries: the worse of the two, so it never reads
 * better than the loaded file, but for a signature that holds in the loaded file and that a save
 * would invalidate, which keeps the loaded file's answer. Its `invalidationPredicted` then says
 * the rest. The same rule makes the document's answer from its signatures', so the worst of
 * these is what the worst signature shows.
 */
export function shownSummaryOf(summary: Summary, persistedSummary: Summary): Summary {
  const invalidationPredicted = summary === 'invalid' && persistedSummary !== 'invalid';
  if (invalidationPredicted && holds(persistedSummary)) return persistedSummary;
  return worstOf([summary, persistedSummary]);
}

/** What follows the signature or document timestamp signed last. */
export interface DocumentCoverage {
  /**
   * The verdict of the signature or document timestamp signed last: the one that seals the
   * latest revision. When none seals a whole revision, the last in the list.
   */
  readonly last: SignatureVerdict;
  /**
   * True only when the check confirms that nothing follows the last signature or timestamp.
   * Includes unsaved edits when checking the working copy. False if analysis failed.
   *
   * It speaks of the file's bytes, and data to check the last signature with can only follow it.
   * Whether the document changed is `last.modifications.verdict`.
   */
  readonly complete: boolean;
}

/**
 * The verdict of a whole document, in a signature's four words: each answer is the worst of the
 * same answer of every signature and document timestamp, from the worst: `invalid`,
 * `indeterminate`, `valid-untrusted`, `valid`. It is read the way a signature's verdict is:
 * lead with `shownSummary`, and say that a save would invalidate it when
 * `invalidationPredicted` is `true` and `shownSummary` is `valid` or `valid-untrusted`.
 */
export interface DocumentVerdict {
  /** The worst `summary`: what the file a save would write says. */
  readonly summary: SignatureVerdict['summary'];
  /** The worst `persistedSummary`: what the loaded file says. */
  readonly persistedSummary: SignatureVerdict['summary'];
  /**
   * The worst `shownSummary`: the answer to show. It says what the answer to show of the worst
   * signature says, so it never reads better than the loaded file, and is `invalid` only when
   * some signature's is.
   */
  readonly shownSummary: SignatureVerdict['summary'];
  /**
   * A save would invalidate the document: `summary` is `invalid` and `persistedSummary` isn't.
   * Derived from the two summaries, as a signature's is.
   */
  readonly invalidationPredicted: boolean;
  /**
   * The verdict whose line the document's line repeats: the worst by the line it shows, where
   * one a save would invalidate reads worse than any that holds; among equal ones, the one
   * signed first.
   */
  readonly decidedBy: SignatureVerdict;
  /** Whether the signature or document timestamp signed last covers the whole file. */
  readonly coverage: DocumentCoverage;
  /** The verdict of the certification (`signature.catalogCertification`), or `null` without one. */
  readonly certification: SignatureVerdict | null;
}

/** The lines a verdict reads, from the worst: one that holds and a save would invalidate is worse than any that holds. */
const LINES_WORST_FIRST = [
  'invalid',
  'indeterminate',
  'invalid-once-saved',
  'valid-untrusted',
  'valid',
] as const;

/** Where a verdict's line ranks in {@link LINES_WORST_FIRST}. */
function lineRank(verdict: SignatureVerdict): number {
  const shown = verdict.shownSummary;
  const line = verdict.invalidationPredicted && holds(shown) ? 'invalid-once-saved' : shown;
  return LINES_WORST_FIRST.indexOf(line);
}

/**
 * The signing order is the order of the revisions the signatures seal. One that seals no whole
 * revision has no place in it: it is never signed first or last before one that has a place, and
 * among such ones the list's order decides.
 */
const placeOf = (verdict: SignatureVerdict): number | null => verdict.signature.revisionIndex;

function signedEarlier(left: SignatureVerdict, right: SignatureVerdict): boolean {
  const [a, b] = [placeOf(left), placeOf(right)];
  return a !== null && (b === null || a < b);
}

function signedLater(left: SignatureVerdict, right: SignatureVerdict): boolean {
  const [a, b] = [placeOf(left), placeOf(right)];
  return a === null ? b === null : b === null || a > b;
}

/**
 * The verdict of a whole document, from the verdicts `validateSignatures()` gave for it. A
 * document timestamp counts like a signature. `null` for a document with no signature and no
 * document timestamp.
 */
export function documentVerdict(verdicts: readonly SignatureVerdict[]): DocumentVerdict | null {
  const first = verdicts[0];
  if (!first) return null;
  let decidedBy = first;
  let last = first;
  for (const verdict of verdicts.slice(1)) {
    const shown = lineRank(verdict);
    const decided = lineRank(decidedBy);
    if (shown < decided || (shown === decided && signedEarlier(verdict, decidedBy))) {
      decidedBy = verdict;
    }
    if (signedLater(verdict, last)) last = verdict;
  }
  const summary = worstOf(verdicts.map((verdict) => verdict.summary));
  const persistedSummary = worstOf(verdicts.map((verdict) => verdict.persistedSummary));
  return {
    summary,
    persistedSummary,
    shownSummary: worstOf(verdicts.map((verdict) => verdict.shownSummary)),
    invalidationPredicted: summary === 'invalid' && persistedSummary !== 'invalid',
    decidedBy,
    coverage: {
      last,
      complete:
        last.signature.revisionIndex !== null &&
        last.modifications.verdict === 'unchanged' &&
        !last.modifications.laterRevisions,
    },
    certification: verdicts.find((verdict) => verdict.signature.catalogCertification) ?? null,
  };
}
