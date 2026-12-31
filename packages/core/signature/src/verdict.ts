import type {
  ChangeAnalysis,
  DigestAlgorithm,
  DocumentHandle,
  Signature,
  SignatureSnapshot,
} from '@embedpdf/engine-core/runtime';

import { bytesEqual } from './cms/engine';
import { certDer, type ParsedCms } from './cms/parse';
import type { CryptographyVerdict } from './cms/verify';
import { checkTimestampToken } from './cms/verify-timestamp';
import {
  EARLIEST,
  judge,
  judgeToken,
  longTermInputOf,
  read,
  type Judgement,
  type Reading,
} from './judgement';
import {
  longTermFindings,
  type LongTermFindings,
  type LongTermVerdict,
  type RevocationVerdict,
} from './long-term';
import { shownSummaryOf } from './document-verdict';
import { DEFAULT_MAX_CRL_BYTES, fillPool } from './revocation/fill';
import { readValidationPool, ValidationPool } from './revocation/pool';
import type { RevocationSource } from './revocation/source';
import { holderNameOf } from './signers/self-signed';
import {
  qualificationFor,
  type TrustProblem,
  type TrustSource,
  type TrustSourceGap,
} from './anchors';
import {
  signatureQualificationOf,
  type SignatureQualification,
  type TimestampQualification,
} from './qualification';
import {
  timeOf,
  type AppliedValidationTime,
  type TrustPort,
  type TrustStatus,
  type ValidationTime,
} from './trust';

export type IntegrityVerdict = 'valid' | 'invalid' | 'indeterminate';
export type ModificationsVerdict = 'unchanged' | 'permitted' | 'forbidden' | 'indeterminate';

/** What every timestamp verdict says, whatever its summary. */
export interface TimestampFacts {
  /** The token verifies, binds its authority's certificate, and stamps the bytes it belongs to. */
  readonly cryptography: CryptographyVerdict;
  /** The authority's certificate leads to one of your timestamp anchors and may issue timestamps. */
  readonly trust: TrustStatus;
  readonly trustReason: string | null;
  /** Why the authority isn't trusted, as a value to branch on. `null` when it is. */
  readonly trustProblem: TrustProblem | null;
  /** The source of the anchor `path` ends at. `null` unless trusted. */
  readonly trustedThrough: TrustSource | null;
  /** The sources that couldn't answer. Empty when every source answered. */
  readonly trustGaps: readonly TrustSourceGap[];
  /**
   * The validated certificates (DER), the authority's first, the anchor last. `null` unless
   * trusted. An authority whose certificate is itself a timestamp anchor has a path of that one
   * certificate.
   */
  readonly path: readonly Uint8Array[] | null;
  /** When the authority was judged: now, or at a later document timestamp (`earliest-timestamp`). */
  readonly validationTime: AppliedValidationTime;
  /**
   * Whether a certificate between the authority and your anchor was withdrawn by
   * `validationTime`, from the answers the file holds. `unknown` when the authority isn't
   * trusted, or when some certificate has no answer that speaks for that time.
   */
  readonly revocation: RevocationVerdict;
  /** Whether a revocation answer contributed to this result. False when no answer was needed. */
  readonly revocationAnswered: boolean;
  /** Which certificate, and why, when `revocation` isn't `good`. */
  readonly revocationReason: string | null;
  /**
   * Who vouches for the time: the common name of the authority's certificate. `null` when the
   * certificate has none, or wasn't found.
   */
  readonly authorityName: string | null;
  /**
   * Whether it is a qualified electronic timestamp in EU law, from the EU's trusted lists.
   * `null` when no source of `trust` can answer it.
   */
  readonly qualification: TimestampQualification | null;
}

/**
 * What an RFC 3161 timestamp token is worth: a signature's timestamp, a document timestamp, or
 * a token over any digest. `valid` only when the token verifies and you trust its authority.
 * A token whose trusted authority was withdrawn by the time it is judged is `invalid`.
 */
export type TimestampVerdict = TimestampFacts &
  (
    | {
        readonly summary: 'valid' | 'valid-untrusted';
        /** What the token asserts: the bytes existed by this time (ISO 8601). The token's `genTime`. */
        readonly stampedAt: string;
        /** DER of the authority's certificate. */
        readonly authorityCertificate: Uint8Array;
      }
    | {
        readonly summary: 'invalid' | 'indeterminate';
        /** `null` when the token can't be read far enough to say. */
        readonly stampedAt: string | null;
        readonly authorityCertificate: Uint8Array | null;
      }
  );

/**
 * Four independent facts and a summary, never one boolean — the shape
 * Acrobat reports ("signature valid", "signer unknown", "document changed,
 * changes allowed") and the shape a UI can explain.
 *
 * `persistedSummary`, `invalidationPredicted` and `shownSummary` add no fact. The first is the
 * summary again, for the loaded file alone. The other two are derived from the two summaries:
 * whether a save would invalidate the signature, which is not the verdict as a boolean, and the
 * answer to show.
 */
export interface SignatureVerdict {
  signature: Signature;
  /** The sealed bytes are intact: whole-revision coverage and the CMS message digest matches them. */
  integrity: IntegrityVerdict;
  /** The CMS verifies with its own certificate. */
  cryptography: CryptographyVerdict;
  /** The certificate chains to one of the caller's anchors. */
  trust: TrustStatus;
  trustReason?: string;
  /**
   * Why the signer isn't trusted, as a value to branch on; `trustReason` says it in words.
   * `null` when it is trusted.
   */
  trustProblem: TrustProblem | null;
  /**
   * The source of the anchor `path` ends at: the first source, in the order you gave them,
   * whose path holds. `null` unless trusted.
   */
  trustedThrough: TrustSource | null;
  /**
   * The sources that couldn't answer, also when another one vouched. Empty when every source
   * answered.
   */
  trustGaps: TrustSourceGap[];
  /** The validated certificates (DER), the signer's first, the anchor last. `null` unless trusted. */
  path: Uint8Array[] | null;
  /**
   * Who the certificate that signed belongs to: its common name, or its organization when it
   * has no common name. `null` when it has neither, or when no certificate can be read. For a
   * document timestamp it is the timestamp authority's.
   *
   * It is not `signature.signer.name`, which is what the file states and nobody checks.
   * `trust` vouches for this name only, and it names who signed only when `summary` is
   * `valid`. Until then it is a claim too: a certificate anybody made can carry any name, and
   * a file changed after signing still holds the certificate it was signed with.
   */
  signerName: string | null;
  /** When the signer's certificate was judged: now, or at the time a timestamp proves (`stampedAt`). */
  validationTime: AppliedValidationTime;
  /**
   * Whether a certificate between the signer and your anchor was withdrawn by
   * `validationTime`, from the answers the file holds: its validation data, and what its
   * signatures carry. `revoked` only on proof, and then `summary` is `invalid`, also for a
   * signer not trusted because its certificate isn't made for signing. `unknown` when the
   * signer doesn't lead to a certificate you trust for it, or when some certificate has no
   * answer that speaks for that time; it never changes `summary`.
   */
  revocation: RevocationVerdict;
  /** Whether a revocation answer contributed to this result. False when no answer was needed. */
  revocationAnswered: boolean;
  /** Which certificate, and why, when `revocation` isn't `good`. */
  revocationReason?: string;
  /**
   * What changed after the signature, and which bytes were judged: the loaded
   * file (`persisted`), or the session's unsaved edits snapshotted as one
   * more revision (`working-copy` — only when such edits existed).
   *
   * `unchanged` speaks of the document, not of the file. The file may have grown since:
   * `laterRevisions` counts that. Data to check signatures with, and the file's own
   * information, are no change of the document.
   */
  modifications: {
    verdict: ModificationsVerdict;
    detail?: string;
    basis: 'persisted' | 'working-copy';
    /** Revisions appended after the one this signature sealed (present when there are any). */
    laterRevisions?: number;
    /** With `unchanged`: the document was changed after the signature, and a later revision restored it. */
    undone?: boolean;
  };
  /** `invalid` only on positive evidence; `indeterminate` whenever a fact could not be established. */
  summary: 'valid' | 'valid-untrusted' | 'invalid' | 'indeterminate';
  /**
   * `summary` for the loaded file alone, whatever `until` asked for. The two differ only when
   * unsaved edits were judged (`modifications.basis` is `working-copy`) and they change the
   * answer: a signature that holds in the file and that a save would break is `invalid` in
   * `summary` and not here. One that is `invalid` in both was invalid before the edits, so
   * the edits are not why.
   */
  persistedSummary: SignatureVerdict['summary'];
  /**
   * A save would invalidate this signature: unsaved edits are the only reason it reads
   * invalid. Derived from the two summaries and nothing else: `true` when `summary` is
   * `invalid` and `persistedSummary` isn't. So it is `false` for a signature that is invalid
   * in the loaded file, whatever is unsaved, and whenever only the loaded file was judged.
   */
  invalidationPredicted: boolean;
  /**
   * The answer to show: the worse of `summary` and `persistedSummary`, so it never reads better
   * than the loaded file. A signature that holds in the loaded file and that a save would
   * invalidate keeps the loaded file's answer, `valid` or `valid-untrusted`, and
   * `invalidationPredicted` says the rest. Derived from the two summaries and nothing else, and
   * equal to `summary` whenever only the loaded file was judged.
   */
  shownSummary: SignatureVerdict['summary'];
  cms: ParsedCms | null;
  /**
   * The signature's timestamp: for a signature, the token it carries (the earliest one that is
   * `valid` when it carries several), or `null` when it carries none; for a document timestamp,
   * the token it is. It never changes `summary`: a valid signature with a broken timestamp is
   * still valid.
   */
  timestamp: TimestampVerdict | null;
  /**
   * Whether the file holds everything to check this signature with no network. It always
   * speaks for the time a timestamp proves, whatever `validationTime` is.
   */
  longTerm: LongTermVerdict;
  /**
   * Whether it is a qualified electronic signature or seal in EU law, from the EU's trusted
   * lists, with its certificate, its device and the signature kept apart. Worked out whatever
   * source vouches for the signer, and never read by `trust` or `summary`. `null` when no source
   * of `trust` can answer it, and for a document timestamp, whose token's is in `timestamp`.
   */
  qualification: SignatureQualification | null;
}

export interface ValidateSignaturesOptions {
  trust?: TrustPort | null;
  /**
   * When certificates are judged. By default, and with `{ kind: 'earliest-timestamp' }`, each
   * certificate is judged at the earliest trusted timestamp covering what it signed.
   * A later document timestamp or a verified timestamped signature can cover an earlier
   * revision. A timestamp cannot establish its own age. Without proof, or with
   * `{ kind: 'now' }`, certificates are judged as of now.
   */
  validationTime?: ValidationTime | { kind: 'earliest-timestamp' };
  /**
   * Where to ask for the answers the file lacks: whether a certificate was withdrawn, and the
   * certificate of an issuer a path is missing. They are used for this check and nothing is
   * stored. An address that does not answer leaves `revocation` as `unknown`. It is the only
   * way a certificate judged as of now gets an answer, and it tells each authority asked that
   * someone is checking that certificate. Needs `trust`.
   */
  revocation?: RevocationSource | null;
  /**
   * `persisted` (default): the loaded bytes — what a file on disk says.
   * `working-copy`: unsaved edits are judged too, as the revision a save would
   * write — what the file a save produces will say. A viewer shows this one.
   * Either way, each verdict's `persistedSummary` says what the loaded bytes say.
   */
  until?: 'persisted' | 'working-copy';
}

/**
 * Validate every signature of a document: integrity from the engine's
 * bytes, cryptography from the CMS, trust from the caller's anchors, and
 * revocation from the answers the document holds.
 */
export async function validateSignatures(
  doc: DocumentHandle,
  options: ValidateSignaturesOptions = {},
): Promise<SignatureVerdict[]> {
  return validateWithPool(doc, options);
}

/** Read the persisted signatures against the file's validation data or a proposed addition to it. */
export async function validateWithPool(
  doc: DocumentHandle,
  options: ValidateSignaturesOptions,
  proposed?: ValidationPool,
  check?: (reading: Reading, findings: LongTermFindings) => void,
): Promise<SignatureVerdict[]> {
  if (!doc.signatures) throw new Error('this engine does not implement signatures');
  const snapshot = await doc.signatures.list();
  const trust = options.trust ?? null;
  const pool = proposed ?? (await readValidationPool(doc, 'validate'));
  const until = options.until ?? 'persisted';
  // One analysis of each signature for each `until`: what it says of the revision a signature
  // seals is the same either way, and reading the signature asks for it too.
  const analyses = new Map<string, Promise<ChangeAnalysis>>();
  const analysisOf = (signature: Signature, basis: 'persisted' | 'working-copy') => {
    const key = `${signature.index} ${basis}`;
    let analysis = analyses.get(key);
    if (!analysis) {
      analysis = Promise.resolve(
        doc.signatures.analyze({ since: { signatureIndex: signature.index }, until: basis }),
      );
      // Each reader handles a failure itself.
      analysis.catch(() => undefined);
      analyses.set(key, analysis);
    }
    return analysis;
  };
  const readings: Reading[] = [];
  for (const signature of snapshot.signatures) {
    if (signature.signed) {
      readings.push(
        await read(doc, snapshot, signature, pool, (signed) => analysisOf(signed, until)),
      );
    }
  }

  // Long-term validation always speaks for the times the timestamps prove, so that judgement
  // is made whatever was asked for. It is the answer too unless another time was asked for.
  const requested = options.validationTime ?? EARLIEST;
  // Every request this call makes to the port carries this one object.
  const trustCheck = {};
  if (options.revocation && trust && pool.storeLimit === null) {
    await fillPool({
      readings,
      trust,
      trustCheck,
      pool,
      source: options.revocation,
      maxCrlBytes: DEFAULT_MAX_CRL_BYTES,
      times: requested.kind === 'earliest-timestamp' ? [EARLIEST] : [EARLIEST, requested],
    });
  }
  const atTimestamps = await judge(readings, trust, pool, EARLIEST, trustCheck);
  const judged =
    requested.kind === 'earliest-timestamp'
      ? atTimestamps
      : await judge(readings, trust, pool, requested, trustCheck);

  const verdicts: SignatureVerdict[] = [];
  for (const reading of readings) {
    const judgement = judged.judgements.get(reading)!;
    const proof = atTimestamps.judgements.get(reading)!;
    const modifications = await modificationsOf(snapshot, reading.signature, until, analysisOf);
    // Unsaved edits reach a verdict through `modifications` only: the sealed bytes, the
    // certificate, the trust in it and its revocation are the loaded file's either way. So the
    // loaded file's own summary takes one more analysis, and only when such edits were judged.
    const persisted =
      modifications.basis === 'working-copy'
        ? await modificationsOf(snapshot, reading.signature, 'persisted', analysisOf)
        : modifications;
    const summaryWith = (changes: ModificationsVerdict): SignatureVerdict['summary'] => {
      if (
        reading.integrity === 'invalid' ||
        reading.cryptography === 'invalid' ||
        changes === 'forbidden'
      ) {
        return 'invalid';
      }
      if (
        reading.integrity === 'indeterminate' ||
        reading.cryptography === 'unsupported' ||
        changes === 'indeterminate'
      ) {
        return 'indeterminate';
      }
      // Proof that the certificate was withdrawn by the time it is judged at: an answer along a
      // path that holds, whether or not that path vouches for the signer.
      if (judgement.revocation === 'revoked') return 'invalid';
      return judgement.trust === 'trusted' ? 'valid' : 'valid-untrusted';
    };
    const summary = summaryWith(modifications.verdict);
    const persistedSummary = summaryWith(persisted.verdict);
    // What the file holds: an answer that was only asked for is not in it.
    const findings = await longTermFindings(
      longTermInputOf(reading, proof, atTimestamps.documentTimestamps, pool, 'file'),
    );
    check?.(reading, findings);
    verdicts.push({
      signature: reading.signature,
      integrity: reading.integrity,
      cryptography: reading.cryptography,
      trust: judgement.trust,
      trustReason: judgement.trustReason,
      trustProblem: judgement.trustProblem,
      trustedThrough: judgement.trustedThrough,
      trustGaps: judgement.trustGaps,
      path: judgement.path,
      signerName: reading.cms ? holderNameOf(reading.cms.signerCertificate) : null,
      validationTime: judgement.validationTime,
      revocation: judgement.revocation,
      revocationAnswered: judgement.revocationAnswered,
      ...(judgement.revocationReason ? { revocationReason: judgement.revocationReason } : {}),
      modifications,
      summary,
      persistedSummary,
      invalidationPredicted: summary === 'invalid' && persistedSummary !== 'invalid',
      shownSummary: shownSummaryOf(summary, persistedSummary),
      cms: reading.cms,
      timestamp: judgement.timestamp,
      longTerm: findings.verdict,
      qualification: await signerQualification(trust, trustCheck, reading, judgement, pool, [
        summary,
        persistedSummary,
      ]),
    });
  }
  return verdicts;
}

/**
 * What the EU's lists make of a signature, asked at the time its certificate was judged with the
 * same certificates trust had. Null without a source that answers, and for a document timestamp.
 */
async function signerQualification(
  trust: TrustPort | null,
  trustCheck: object,
  reading: Reading,
  judgement: Judgement,
  pool: ValidationPool,
  summaries: readonly [SignatureVerdict['summary'], SignatureVerdict['summary']],
): Promise<SignatureQualification | null> {
  if (!trust?.qualification || reading.kind === 'timestamp' || !reading.internal) return null;
  const signer = certDer(reading.internal.signerCertificate);
  const candidates = [...reading.internal.certificates, ...pool.certificates]
    .map(certDer)
    .filter((der) => !bytesEqual(der, signer));
  const answer = await qualificationFor(trust, {
    use: 'signatures',
    at: timeOf(judgement.validationTime).toISOString(),
    atKind: judgement.validationTime.kind,
    check: trustCheck,
    certificate: signer,
    candidates,
    stampedAt: null,
  });
  if (answer?.use !== 'signatures') return null;
  const { reliesOn, revocation } = judgement;
  return signatureQualificationOf(
    answer,
    summaries,
    reliesOn && !reliesOn.revocationChecked ? 'unknown' : revocation,
  );
}

/**
 * Check an RFC 3161 timestamp token over any digest: the daily hash of an audit log as much as
 * a document's. A digest is its bytes and its algorithm: a token that stamps the same bytes
 * under another algorithm is `invalid`. Without `trust` the authority is `unknown`. The
 * authority is judged now: a token on its own has nothing after it to vouch for it.
 */
export async function verifyTimestampToken(input: {
  token: Uint8Array;
  digest: Uint8Array;
  algorithm: DigestAlgorithm;
  trust?: TrustPort | null;
}): Promise<TimestampVerdict> {
  const check = await checkTimestampToken({
    token: input.token,
    stamped: { kind: 'digest', digest: input.digest, algorithm: input.algorithm },
  });
  // A token on its own has no document: the only answers are the ones it carries itself.
  const pool = new ValidationPool();
  if (check.token) pool.addCarried(check.token.certificates, check.token.revocation);
  return (await judgeToken(check, input.trust ?? null, null, pool, {})).verdict;
}

/**
 * What changed after the signature, from the engine's revision analysis:
 * the current document judged against the revision the signature sealed
 * (net state; a certification also replays every intervening revision).
 * A signature that seals the last revision is `unchanged` without analysis.
 */
async function modificationsOf(
  snapshot: SignatureSnapshot,
  signature: Signature,
  until: 'persisted' | 'working-copy',
  analysisOf: (
    signature: Signature,
    until: 'persisted' | 'working-copy',
  ) => Promise<ChangeAnalysis>,
): Promise<SignatureVerdict['modifications']> {
  if (signature.revisionIndex === null) {
    return {
      verdict: 'indeterminate',
      detail: 'the signature seals no whole revision',
      basis: 'persisted',
    };
  }
  // "Nothing after it" is only knowable from the loaded bytes when unsaved
  // edits are not part of the question.
  if (until === 'persisted' && signature.revisionIndex === snapshot.revisions.length - 1) {
    return { verdict: 'unchanged', basis: 'persisted' };
  }
  try {
    // The analysis reports its own basis: `persisted` when there were no
    // unsaved edits to include, even when the working copy was asked for.
    const analysis = await analysisOf(signature, until);
    // The explanation comes from the verdict that counts, never from a step
    // the final state has since undone.
    const primary = analysis.current.primary;
    const detail =
      primary && primary.verdict === 'forbidden'
        ? `object ${primary.objectNumber}, ${primary.rule}${primary.detail ? `: ${primary.detail}` : ''}`
        : primary && primary.verdict === 'incomplete'
          ? `object ${primary.objectNumber}: ${primary.detail ?? 'incomplete evidence'}`
          : undefined;
    return {
      verdict: analysis.current.verdict,
      detail,
      basis: analysis.basis.source,
      ...(analysis.later.revisionCount > 0 ? { laterRevisions: analysis.later.revisionCount } : {}),
      ...(analysis.later.undoneObjectNumbers.length > 0 ? { undone: true } : {}),
    };
  } catch (error) {
    return {
      verdict: 'indeterminate',
      detail: `analysis failed: ${(error as Error).message}`,
      basis: 'persisted',
    };
  }
}
