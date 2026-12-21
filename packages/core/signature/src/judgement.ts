/**
 * Reading a document's signatures and judging the certificates behind them: what
 * `validateSignatures()` reports and what collecting validation data works from. A reading is
 * what a signature says before any certificate is judged; a judgement is its trust and its
 * revocation at a time.
 */
import type {
  ChangeAnalysis,
  DocumentHandle,
  Signature,
  SignatureSnapshot,
} from '@embedpdf/engine-core/runtime';
import type * as pkijs from 'pkijs';

import { bytesEqual } from './cms/engine';
import {
  certDer,
  CmsError,
  parseCmsInternal,
  type ParsedCms,
  type ParsedCmsInternal,
} from './cms/parse';
import { verifyCmsSignature, type CryptographyVerdict } from './cms/verify';
import { checkTimestampToken, signatureValueOf, type TimestampCheck } from './cms/verify-timestamp';
import type {
  LongTermInput,
  ProvenDocumentTimestamp,
  ProvenTime,
  RevocationVerdict,
} from './long-term';
import {
  qualificationFor,
  type TrustProblem,
  type TrustSource,
  type TrustSourceGap,
} from './anchors';
import { timestampQualificationOf, type TimestampQualification } from './qualification';
import { pathsRevocation, summarizeRevocation, type ValidationPool } from './revocation/pool';
import { certificateCommonName } from './signers/self-signed';
import {
  appliedValidationTime,
  beyondLimits,
  timeOf,
  validateChainAmong,
  validateTimestampAuthority,
  type AppliedValidationTime,
  type ChainJudgement,
  type HeldPath,
  type TrustPort,
  type TrustStatus,
  type ValidationTime,
} from './trust';
import type { IntegrityVerdict, TimestampFacts, TimestampVerdict } from './verdict';

export const NOW: AppliedValidationTime = { kind: 'now' };

export const EARLIEST = { kind: 'earliest-timestamp' } as const;

/** Every reading judged, and the document timestamps that turned out to prove a time. */
export interface Judged {
  judgements: Map<Reading, Judgement>;
  documentTimestamps: ProvenDocumentTimestamp[];
}

/**
 * Judge the certificates behind every reading at `requested`: each timestamp's authority, then
 * each signer. Under `earliest-timestamp` a certificate is judged at the earliest trusted
 * timestamp that covers what it signed. `trustCheck` is the object every request of this check
 * carries to the port.
 */
export async function judge(
  readings: readonly Reading[],
  trust: TrustPort | null,
  pool: ValidationPool,
  requested: ValidationTime | typeof EARLIEST,
  trustCheck: object,
): Promise<Judged> {
  const earliest = requested.kind === 'earliest-timestamp';
  const proven: ProvenDocumentTimestamp[] = [];
  // A timestamp on a signature covers its value. Only a verified, certificate-bound
  // signature can extend that proof to the revision bytes before its /Contents.
  const proofs: { time: ProvenTime; revision: number; prefix: number }[] = [];
  const judgements = new Map<Reading, Judgement>();
  const newestFirst = [...readings].sort(
    (a, b) => (b.signature.revisionIndex ?? -1) - (a.signature.revisionIndex ?? -1),
  );
  for (const reading of newestFirst) {
    const { revisionIndex, byteRange } = reading.signature;
    let covered: ProvenTime | null = null;
    if (earliest && revisionIndex !== null && byteRange) {
      const end = byteRange[2] + byteRange[3];
      for (const proof of proofs) {
        if (proof.revision <= revisionIndex || proof.prefix < end) continue;
        if (!covered || proof.time.genTime < covered.genTime) covered = proof.time;
      }
    }
    if (reading.kind === 'timestamp') {
      const at = covered ? timestampTime(covered.genTime) : NOW;
      const token = reading.token
        ? await judgeToken(reading.token, trust, covered, pool, trustCheck)
        : null;
      const timestamp = token?.verdict ?? null;
      const time = token && reading.integrity === 'valid' ? provenTimeOf(token) : null;
      if (time && revisionIndex !== null && byteRange && byteRange[0] === 0) {
        proven.push({ ...time, revisionIndex });
        proofs.push({ time, revision: revisionIndex, prefix: byteRange[1] });
      }
      judgements.set(reading, {
        trust: timestamp?.trust ?? 'unknown',
        trustReason: timestamp?.trustReason ?? undefined,
        trustProblem: timestamp ? timestamp.trustProblem : 'other',
        trustedThrough: timestamp?.trustedThrough ?? null,
        trustGaps: timestamp ? [...timestamp.trustGaps] : [],
        validationTime: at,
        path: token?.path ?? null,
        held: token?.held ?? [],
        revocation: timestamp?.revocation ?? 'unknown',
        revocationAnswered: timestamp?.revocationAnswered ?? false,
        revocationReason: timestamp?.revocationReason ?? undefined,
        timestamp,
        reliesOn: time,
        // A sound token over these bytes whose authority isn't trusted proves no time to you.
        withoutTime:
          timestamp && reading.integrity === 'valid' && timestamp.cryptography === 'valid'
            ? 'untrusted'
            : 'no-timestamp',
        timestampPath: null,
        timestampHeld: [],
        withoutIssuer: token?.withoutIssuer ? [token.withoutIssuer] : [],
      });
      continue;
    }

    const tokens: JudgedToken[] = [];
    for (const check of reading.tokens) {
      tokens.push(
        await judgeToken(check, trust, covered, pool, trustCheck, reading.internal?.certificates),
      );
    }
    const own = earliestValid(tokens);
    const timestamp = (own ?? tokens[0])?.verdict ?? null;
    // A signature's own timestamp or the earliest proof covering its entire revision.
    const ownTime = own ? provenTimeOf(own) : null;
    const reliesOn = earliest
      ? ownTime && covered
        ? ownTime.genTime <= covered.genTime
          ? ownTime
          : covered
        : (ownTime ?? covered)
      : null;
    const at = earliest
      ? reliesOn
        ? timestampTime(reliesOn.genTime)
        : NOW
      : appliedValidationTime(requested as ValidationTime);
    let chain: ChainJudgement;
    if (pool.storeLimit !== null) {
      chain = beyondLimits(pool.storeLimit);
    } else if (reading.internal) {
      chain = await validateChainAmong(
        reading.internal,
        trust,
        at,
        pool.certificates,
        pool.checks,
        trustCheck,
        reading.certification ? 'certification' : 'signatures',
      );
    } else {
      // Nothing to judge: the signature's certificates can't be read.
      chain = { status: 'unknown', problem: 'other', trustedThrough: null, gaps: [], paths: [] };
    }
    // Asked along every path that holds, also for a signer refused for its own certificate.
    const revocation =
      chain.paths.length > 0
        ? revocationOf(await pathsRevocation(pool, chain.paths, timeOf(at)), at)
        : { status: 'unknown' as const, answered: false, reason: pool.storeLimit ?? NO_ISSUER };
    const judgement: Judgement = {
      trust: chain.status,
      trustReason: chain.reason,
      trustProblem: chain.problem,
      trustedThrough: chain.trustedThrough,
      trustGaps: chain.gaps,
      validationTime: at,
      path: chain.status === 'trusted' ? (chain.path ?? null) : null,
      held: chain.paths,
      revocation: revocation.status,
      revocationAnswered: revocation.answered,
      revocationReason: revocation.reason ?? undefined,
      timestamp,
      reliesOn,
      withoutTime: 'no-timestamp',
      timestampPath: (own ?? tokens[0])?.path ?? null,
      timestampHeld: (own ?? tokens[0])?.held ?? [],
      withoutIssuer: [
        ...(chain.withoutIssuer ? [chain.withoutIssuer] : []),
        ...tokens.flatMap((token) => (token.withoutIssuer ? [token.withoutIssuer] : [])),
      ],
    };
    judgements.set(reading, judgement);
    if (
      revisionIndex !== null &&
      byteRange &&
      byteRange[0] === 0 &&
      ownTime &&
      ownTime === reliesOn &&
      (await provesRevision(reading, judgement, ownTime, pool))
    ) {
      proofs.push({ time: ownTime, revision: revisionIndex, prefix: byteRange[1] });
    }
  }
  return { judgements, documentTimestamps: proven };
}

/** A signature timestamp proves earlier bytes only through the signed digest and certificate. */
async function provesRevision(
  reading: Reading,
  judgement: Judgement,
  time: ProvenTime,
  pool: ValidationPool,
): Promise<boolean> {
  const { internal, integrity, cryptography } = reading;
  if (!internal || integrity !== 'valid' || cryptography !== 'valid') return false;
  if (
    internal.digestAlgorithm === 'sha1' ||
    !internal.bindings.some((b) => b.version === 2 && b.algorithm && b.algorithm !== 'sha1')
  )
    return false;
  if (
    !judgement.timestamp ||
    !time.revocationChecked ||
    Date.parse(time.genTime) > Date.now() ||
    judgement.trust !== 'trusted' ||
    judgement.revocation !== 'good'
  )
    return false;

  // Only extend the proof to other revisions if the file itself supplies the answers.
  const signer = await pathsRevocation(
    pool,
    judgement.held,
    timeOf(judgement.validationTime),
    'file',
  );
  const clock = await pathsRevocation(
    pool,
    time.held,
    timeOf(judgement.timestamp.validationTime),
    'file',
  );
  return (
    !!signer.rows?.every((row) => row.status === 'good') &&
    !!clock.rows?.every((row) => row.status === 'good')
  );
}

const NO_ISSUER = 'the signer is not trusted, so there is no issuer to check an answer against';

/**
 * One answer about withdrawal for the paths that hold. A path nobody can be asked about is a
 * certificate trusted as it is whose issuer isn't at hand: its answer is `unknown`, never
 * `good`.
 */
function revocationOf(
  result: Awaited<ReturnType<typeof pathsRevocation<HeldPath>>>,
  at: AppliedValidationTime,
): { status: RevocationVerdict; reason: string | null; answered: boolean } {
  if (result.rows) {
    return {
      ...summarizeRevocation(result.rows, nameOf(at)),
      answered: result.rows.some((row) => row.evidence !== null),
    };
  }
  const name = result.path
    ? (certificateCommonName(result.path.path[0]!) ?? 'a certificate without a name')
    : 'a certificate without a name';
  return {
    status: 'unknown',
    answered: false,
    reason: `"${name}" is trusted as it is, and the certificate that issued it isn't at hand, so nobody was asked whether it was withdrawn`,
  };
}

/**
 * What long-term validation is worked out from, for one reading: its judgement at the
 * timestamps (`earliest-timestamp`), and the document timestamps that judgement found trusted.
 */
export function longTermInputOf(
  reading: Reading,
  atTimestamps: Judgement,
  documentTimestamps: readonly ProvenDocumentTimestamp[],
  pool: ValidationPool,
  answersFrom: LongTermInput['answersFrom'],
): LongTermInput {
  return {
    kind: reading.kind,
    revisionIndex: reading.signature.revisionIndex,
    subject: reading.cms ? certificateCommonName(reading.cms.signerCertificate) : null,
    reliesOn: atTimestamps.reliesOn,
    withoutTime: atTimestamps.withoutTime,
    signer: {
      trusted: atTimestamps.trust === 'trusted',
      path: atTimestamps.path,
      held: atTimestamps.held,
    },
    documentTimestamps,
    pool,
    answersFrom,
  };
}

/** A validation time in words, for a reason: "now", or the time a timestamp proves. */
function nameOf(at: AppliedValidationTime): string {
  return at.kind === 'now' ? 'now' : at.stampedAt;
}

/** What one signature says before any certificate is judged: the facts time doesn't change. */
export interface Reading {
  signature: Signature;
  kind: Signature['kind'];
  integrity: IntegrityVerdict;
  cryptography: CryptographyVerdict;
  /** A signature's CMS; null for a document timestamp and for a CMS that can't be read. */
  internal: ParsedCmsInternal | null;
  cms: ParsedCms | null;
  /** A signature's timestamp tokens, each checked against its signature value. */
  tokens: TimestampCheck[];
  /** A document timestamp's own token, checked against the bytes it seals; null when its bytes couldn't be had. */
  token: TimestampCheck | null;
  /** Whether the signature is its document's certification, as the revision it seals says. */
  certification: boolean;
}

/** What judging a signature's certificates adds to its reading. */
export interface Judgement {
  trust: TrustStatus;
  trustReason: string | undefined;
  trustProblem: TrustProblem | null;
  trustedThrough: TrustSource | null;
  trustGaps: TrustSourceGap[];
  validationTime: AppliedValidationTime;
  /** The validated path, anchor last, when trusted: a signer's, or a document timestamp's authority's. */
  path: Uint8Array[] | null;
  /** Every path that holds, `path` first: one for each anchor that vouches. */
  held: HeldPath[];
  revocation: RevocationVerdict;
  revocationAnswered: boolean;
  revocationReason: string | undefined;
  timestamp: TimestampVerdict | null;
  /** The timestamp that proves the time the signature is judged at; null when none does. */
  reliesOn: ProvenTime | null;
  /** Why no timestamp proves a time, when none does. */
  withoutTime: 'no-timestamp' | 'untrusted';
  /** The path of the authority of a signature's own `timestamp`, when that authority is trusted. */
  timestampPath: Uint8Array[] | null;
  /** Every path of that authority that holds. */
  timestampHeld: HeldPath[];
  /**
   * DER of each certificate whose issuer was not found, which is why a path is not trusted:
   * the signer's, or a timestamp authority's.
   */
  withoutIssuer: Uint8Array[];
}

/** A timestamp token judged, with its authority's validated path when the authority is trusted. */
export interface JudgedToken {
  verdict: TimestampVerdict;
  /** Includes the evidence for the timestamp that established the validation time. */
  revocationChecked: boolean;
  path: Uint8Array[] | null;
  /** Every path of the authority that holds, `path` first. */
  held: HeldPath[];
  /** DER of the certificate whose issuer was not found, when that is why the authority isn't trusted. */
  withoutIssuer: Uint8Array | null;
}

/** The time a judged token proves, when it is `valid`: it verifies and its authority is trusted. */
function provenTimeOf(token: JudgedToken): ProvenTime | null {
  const { verdict, path, held } = token;
  if (verdict.summary !== 'valid' || !path) return null;
  return {
    genTime: verdict.stampedAt,
    revocationChecked: token.revocationChecked,
    path,
    held,
    authorityCertificate: verdict.authorityCertificate,
  };
}

/** The engine's analysis of what changed after the revision a signature seals. */
export type SealedAnalysis = (signature: Signature) => Promise<ChangeAnalysis>;

/**
 * Read one signature, and offer what its CMS carries to `pool`. `analysis` gives the engine's
 * analysis from the revision it seals, for a caller that asks for that analysis anyway.
 */
export async function read(
  doc: DocumentHandle,
  snapshot: SignatureSnapshot,
  signature: Signature,
  pool: ValidationPool,
  analysis: SealedAnalysis = async (signed) =>
    doc.signatures.analyze({ since: { signatureIndex: signed.index } }),
): Promise<Reading> {
  const reading: Reading = {
    signature,
    kind: signature.kind,
    integrity: 'indeterminate',
    cryptography: 'unsupported',
    internal: null,
    cms: null,
    tokens: [],
    token: null,
    certification: false,
  };
  if (!snapshot.chainValid || signature.coverage === 'malformed') {
    reading.integrity = snapshot.chainValid ? 'invalid' : 'indeterminate';
    return reading;
  }
  if (signature.kind === 'signature') {
    reading.certification = await certifiesAsSealed(snapshot, signature, analysis);
  }
  const read =
    signature.kind === 'timestamp'
      ? await readDocumentTimestamp(doc, signature, reading)
      : await readSignature(doc, signature, reading);
  if (read.internal) pool.addCarried(read.internal.certificates, read.internal.revocation);
  for (const check of [...read.tokens, ...(read.token ? [read.token] : [])]) {
    if (check.token) pool.addCarried(check.token.certificates, check.token.revocation);
  }
  return read;
}

/**
 * Whether `signature` is its document's certification, as the revision it seals says: that
 * revision's catalog names it, and its dictionary carries a DocMDP reference. A later revision
 * can neither take that away nor give it. When the engine can't say what that revision says, the
 * signature's own DocMDP reference decides.
 */
async function certifiesAsSealed(
  snapshot: SignatureSnapshot,
  signature: Signature,
  analysis: SealedAnalysis,
): Promise<boolean> {
  if (signature.revisionIndex === snapshot.revisions.length - 1) {
    return signature.catalogCertification && signature.docMdp !== null;
  }
  if (signature.revisionIndex !== null) {
    try {
      const { restrictions } = await analysis(signature);
      return restrictions.some((anchor) => anchor.source === 'docmdp' && anchor.own);
    } catch {
      // The sealed revision couldn't be read: its signature's dictionary is what is left.
    }
  }
  return signature.docMdp !== null;
}

async function readSignature(
  doc: DocumentHandle,
  signature: Signature,
  reading: Reading,
): Promise<Reading> {
  let internal: ParsedCmsInternal;
  try {
    const contents = await doc.signatures.getContents(signature.field);
    internal = parseCmsInternal(contents);
    reading.cms = internal.parsed;
    const digest = await doc.signatures.getDigest(signature.field, internal.digestAlgorithm);
    const digestMatches = bytesEqual(digest, internal.messageDigest);
    reading.integrity =
      signature.coverage === 'whole-revision' && digestMatches ? 'valid' : 'invalid';
  } catch (error) {
    // A CMS this engine cannot read is not evidence of tampering.
    reading.integrity =
      error instanceof CmsError && error.reason === 'unsupported' ? 'indeterminate' : 'invalid';
    if (!(error instanceof CmsError)) reading.integrity = 'indeterminate';
    return reading;
  }
  reading.internal = internal;
  reading.cryptography = await verifyCmsSignature(internal);
  const signatureValue = signatureValueOf(internal.signerInfo);
  for (const token of internal.timestampTokens) {
    reading.tokens.push(
      await checkTimestampToken({
        token,
        stamped: { kind: 'bytes', bytes: signatureValue },
        certificates: internal.certificates,
      }),
    );
  }
  return reading;
}

/**
 * A document timestamp is its token: `integrity` is whether the token stamps the bytes it
 * seals, `cryptography` whether the token itself is sound.
 */
async function readDocumentTimestamp(
  doc: DocumentHandle,
  signature: Signature,
  reading: Reading,
): Promise<Reading> {
  let contents: Uint8Array;
  try {
    contents = await doc.signatures.getContents(signature.field);
  } catch {
    return reading;
  }
  const check = await checkTimestampToken({
    token: contents,
    stamped: {
      kind: 'digest-with',
      digest: (algorithm) => doc.signatures.getDigest(signature.field, algorithm),
    },
  }).catch((): TimestampCheck | null => null);
  // The engine couldn't hash the sealed bytes: nothing is known about the token either way.
  if (!check) return reading;
  reading.token = check;
  reading.cms = check.token?.parsed ?? null;
  if (check.problem === 'unreadable') return reading;
  const stampsTheseBytes = check.problem !== 'imprint';
  reading.integrity =
    signature.coverage === 'whole-revision' && stampsTheseBytes ? 'valid' : 'invalid';
  // A token over other bytes may be sound in itself: judge it against the digest it does stamp.
  reading.cryptography = stampsTheseBytes
    ? check.verdict
    : (
        await checkTimestampToken({
          token: contents,
          stamped: {
            kind: 'digest',
            digest: check.info!.imprint,
            algorithm: check.info!.imprintAlgorithm,
          },
        })
      ).verdict;
  return reading;
}

/** Judge the authority at the earliest independent proof of the token, or now. */
export async function judgeToken(
  check: TimestampCheck,
  trust: TrustPort | null,
  covered: ProvenTime | null,
  pool: ValidationPool,
  trustCheck: object,
  certificates: pkijs.Certificate[] = [],
): Promise<JudgedToken> {
  const at = covered ? timestampTime(covered.genTime) : NOW;
  const genTime = check.info ? check.info.genTime.toISOString() : null;
  const authorityCertificate = check.token ? check.token.parsed.signerCertificate : null;
  // A token that can't be read far enough has no authority to judge.
  let authority: ChainJudgement = {
    status: 'unknown',
    reason: check.detail ?? undefined,
    problem: 'other',
    trustedThrough: null,
    gaps: [],
    paths: [],
  };
  if (pool.storeLimit !== null) {
    authority = beyondLimits(pool.storeLimit);
  } else if (check.token && check.info) {
    authority = await validateTimestampAuthority({
      token: check.token,
      certificates: [...certificates, ...pool.certificates],
      trust,
      trustCheck,
      at,
      genTime: check.info.genTime,
      checks: pool.checks,
    });
  }
  const status = authority.status;
  const path = status === 'trusted' ? (authority.path ?? null) : null;
  const held = status === 'trusted' ? authority.paths : [];
  const withoutIssuer = authority.withoutIssuer ?? null;
  const revocation = path
    ? revocationOf(await pathsRevocation(pool, held, timeOf(at)), at)
    : {
        status: 'unknown' as const,
        answered: false,
        reason:
          pool.storeLimit ??
          'the authority is not trusted, so there is no issuer to check an answer against',
      };
  // Proof that the authority's certificate was withdrawn by the time it is judged at.
  const revoked = status === 'trusted' && revocation.status === 'revoked';
  const sound =
    check.verdict === 'valid' && !revoked && genTime !== null && authorityCertificate !== null;
  const summary: TimestampVerdict['summary'] = sound
    ? status === 'trusted'
      ? 'valid'
      : 'valid-untrusted'
    : check.verdict === 'invalid' || revoked
      ? 'invalid'
      : 'indeterminate';
  // A valid token can establish a time for trust even when its authority's revocation is unknown.
  // Qualification needs evidence for every timestamp that establishes that time.
  const revocationChecked = revocation.status === 'good' && (covered?.revocationChecked ?? true);
  const facts: TimestampFacts = {
    cryptography: check.verdict,
    trust: status,
    trustReason: authority.reason ?? null,
    trustProblem: authority.problem,
    trustedThrough: authority.trustedThrough,
    trustGaps: authority.gaps,
    path,
    validationTime: at,
    revocation: revocation.status,
    revocationAnswered: revocation.answered,
    revocationReason: revocation.reason,
    authorityName: authorityCertificate ? certificateCommonName(authorityCertificate) : null,
    qualification: await authorityQualification(
      trust,
      trustCheck,
      check,
      at,
      certificates,
      pool,
      summary,
      revocationChecked ? 'good' : 'unknown',
    ),
  };
  if (sound) {
    return {
      verdict: {
        ...facts,
        summary: summary as 'valid' | 'valid-untrusted',
        stampedAt: genTime,
        authorityCertificate,
      },
      revocationChecked,
      path,
      held,
      withoutIssuer,
    };
  }
  return {
    verdict: {
      ...facts,
      summary: summary as 'invalid' | 'indeterminate',
      stampedAt: genTime,
      authorityCertificate,
    },
    revocationChecked,
    path,
    held,
    withoutIssuer,
  };
}

/**
 * What the EU's lists make of a token's authority, asked at the time the authority is judged and
 * at the token's own time, with the certificates trust had. Null without a source that answers,
 * and for a token without an authority's certificate or a time.
 */
async function authorityQualification(
  trust: TrustPort | null,
  trustCheck: object,
  check: TimestampCheck,
  at: AppliedValidationTime,
  certificates: pkijs.Certificate[],
  pool: ValidationPool,
  summary: TimestampVerdict['summary'],
  revocation: RevocationVerdict,
): Promise<TimestampQualification | null> {
  if (!trust?.qualification || !check.token || !check.info) return null;
  const authority = check.token.parsed.signerCertificate;
  const candidates = [...check.token.certificates, ...certificates, ...pool.certificates]
    .map(certDer)
    .filter((der) => !bytesEqual(der, authority));
  const answer = await qualificationFor(trust, {
    use: 'timestamps',
    at: timeOf(at).toISOString(),
    atKind: at.kind,
    check: trustCheck,
    certificate: authority,
    candidates,
    stampedAt: check.info.genTime.toISOString(),
  });
  return answer?.use === 'timestamps'
    ? timestampQualificationOf(answer, summary, revocation)
    : null;
}

function timestampTime(stampedAt: string): AppliedValidationTime {
  return { kind: 'timestamp', stampedAt, genTime: stampedAt, tokenVerified: true };
}

/** The earliest of the tokens whose verdict is `valid`, or null when none is. */
function earliestValid(tokens: readonly JudgedToken[]): JudgedToken | null {
  let earliest: JudgedToken | null = null;
  for (const token of tokens) {
    if (token.verdict.summary !== 'valid') continue;
    if (!earliest || token.verdict.stampedAt < earliest.verdict.stampedAt!) earliest = token;
  }
  return earliest;
}
