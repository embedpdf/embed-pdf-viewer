import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import {
  anchorsFor,
  certificateAnchorsFor,
  type TrustAnchor,
  type TrustAnchors,
  type TrustProblem,
  type TrustRequest,
  type TrustRestriction,
  type TrustSource,
  type TrustSourceGap,
  type TrustUse,
} from './anchors';
import { bytesEqual, ensureEngine, toHex } from './cms/engine';
import { OID } from './cms/oids';
import { certDer, certificateFromDer, parseCmsInternal, type ParsedCmsInternal } from './cms/parse';
import { derOrder } from './cms/splice';
import {
  IssuerGraph,
  MAX_OFFERED_CERTIFICATES,
  nameOf,
  OfferedCertificates,
  sameName,
  SearchLimitReached,
  SignatureChecks,
  signedItself,
} from './issuers';
import {
  isQualificationTime,
  type QualificationAnswer,
  type QualificationRequest,
} from './qualification';

/**
 * Where trust comes from. The engine has no opinion: an application
 * supplies its anchors (a company root, a national trust list, the AATL).
 */
export interface TrustPort {
  /** DER certificates trusted as anchors. */
  anchors(): Promise<Uint8Array[]>;
  /**
   * DER certificates trusted as anchors for timestamp authorities: who may say what time it
   * was, apart from who may say who signed. A port that has this member judges authorities
   * against it alone, so an authority's root never vouches for a signer. A port without it
   * judges authorities against `anchors()`.
   */
  timestampAnchors?(): Promise<Uint8Array[]>;
  /**
   * The anchors that could end a path, each with what it may vouch for, where it comes from
   * and within which limits, and the sources that couldn't answer. When a port has it, it is
   * asked instead of `anchors()` and `timestampAnchors()`, and those two should return
   * nothing: a bare certificate can't carry a limit, so code that knows only them would read a
   * certificate trusted for one signer as one trusted for every signer under it.
   *
   * It is asked for each signature and each timestamp, and again for the same one when more
   * certificates turn up, such as an issuer fetched since. The anchors are checked against
   * their uses and limits whatever the port filtered. A port that throws or rejects is a
   * source that couldn't answer.
   */
  trustAnchors?(request: TrustRequest): Promise<TrustAnchors>;
  /**
   * What the EU's trusted lists make of a certificate: whether it was qualified, for what, and
   * where its key was, or whether a timestamp authority was a qualified one (ETSI TS 119 615).
   * A source that isn't such a list leaves it out, and a verdict's `qualification` is `null`
   * when no source has it. It is asked for each signature and each timestamp, apart from trust
   * and whatever trust says. A port that throws or rejects is a source that couldn't answer.
   */
  qualification?(request: QualificationRequest): Promise<QualificationAnswer>;
}

/**
 * When a chain is judged. `now` is the honest default; `timestamp` is only
 * legitimate for a verified RFC 3161 token, which is why it carries the
 * proof flag; its `stampedAt` is the token's time as an ISO 8601 string. The
 * signature's own `/M` is a claim and never a validation time.
 *
 * The token's time was named `genTime` before 3.3. That name is still read, and
 * `stampedAt` is the one used when both are given.
 */
export type ValidationTime =
  | { kind: 'now' }
  | {
      kind: 'timestamp';
      stampedAt: string;
      tokenVerified: true;
      /** @deprecated Use `stampedAt`; goes in 4.0. */
      genTime?: string;
    }
  | {
      kind: 'timestamp';
      /** @deprecated Use `stampedAt`; goes in 4.0. */
      genTime: string;
      tokenVerified: true;
      stampedAt?: undefined;
    };

/**
 * The validation time a verdict reports. A timestamp's time is under both of its names, with
 * the same value, so code written for either reads it.
 */
export type AppliedValidationTime =
  | { readonly kind: 'now' }
  | {
      readonly kind: 'timestamp';
      readonly stampedAt: string;
      readonly tokenVerified: true;
      /** @deprecated Use `stampedAt`; goes in 4.0. */
      readonly genTime: string;
    };

export type TrustStatus = 'trusted' | 'untrusted' | 'unknown';

export interface TrustVerdict {
  status: TrustStatus;
  /** Why, when not trusted. */
  reason?: string;
  /** DER certificates of the validated path, anchor last, when trusted. */
  path?: Uint8Array[];
  /**
   * DER of the certificate whose issuer is missing when no path holds. The issuer may still
   * establish a withdrawal even if the signer cannot be trusted for signing.
   */
  withoutIssuer?: Uint8Array;
  /** Why not, as a value to branch on, when not trusted. */
  problem?: TrustProblem;
  /** The source of the anchor `path` ends at, when trusted. */
  trustedThrough?: TrustSource;
  /** The sources that couldn't answer. Empty when every source answered. */
  gaps?: TrustSourceGap[];
}

/** A path that holds to one anchor, within the anchor's use and limits. */
export interface HeldPath {
  /** The validated certificates (DER): the one judged first, the anchor last. */
  path: Uint8Array[];
  /**
   * The certificates to ask whether one was withdrawn, the one judged first: the path itself,
   * or, for a certificate trusted as it is, that certificate and its issuer. Null when nobody
   * can be asked: a certificate trusted as it is whose issuer isn't at hand.
   */
  asked: Uint8Array[] | null;
  source: TrustSource;
}

/** A certificate judged against every anchor that could end its path. */
export interface ChainJudgement {
  status: TrustStatus;
  reason?: string;
  /** The first path that holds, in the order of the sources. */
  path?: Uint8Array[];
  /**
   * DER of a certificate whose issuer is not at hand: one on the way up whose issuer was not
   * found, or a certificate trusted as it is whose issuer nobody could ask.
   */
  withoutIssuer?: Uint8Array;
  problem: TrustProblem | null;
  trustedThrough: TrustSource | null;
  gaps: TrustSourceGap[];
  /**
   * Every path that holds, in the order of the sources: each anchor that vouches gives one. A
   * certificate refused for itself keeps the paths that would have vouched for it.
   */
  paths: HeldPath[];
}

/**
 * Build and validate the certificate path from the CMS's signer to one
 * of the port's anchors at `at`. No port or only empty bare certificate lists
 * give `unknown`. An explicit empty `trustAnchors()` answer gives `untrusted`, and so does a
 * signer whose certificate isn't made for signing documents, whatever the anchors say. The
 * signer is judged for `signatures`; `validateSignatures()` judges a document's certification
 * for `certification`.
 */
export async function validateChain(
  cms: Uint8Array | ParsedCmsInternal,
  trust: TrustPort | null,
  at: ValidationTime = { kind: 'now' },
): Promise<TrustVerdict> {
  const judged = await validateChainAmong(cms, trust, at, []);
  return {
    status: judged.status,
    ...(judged.reason !== undefined ? { reason: judged.reason } : {}),
    ...(judged.path ? { path: judged.path } : {}),
    ...(judged.withoutIssuer && judged.paths.length === 0
      ? { withoutIssuer: judged.withoutIssuer }
      : {}),
    ...(judged.problem ? { problem: judged.problem } : {}),
    ...(judged.trustedThrough ? { trustedThrough: judged.trustedThrough } : {}),
    gaps: judged.gaps,
  };
}

/**
 * {@link validateChain}, with more certificates a path may pass through: those a document's
 * validation data holds, so a path can be built from the file when the CMS leaves an issuer
 * out. They are candidates and nothing more: a path still has to end at an anchor.
 * `trustCheck` is the object every request of this check carries to the port; without one,
 * the call is a check of its own. `use` is `certification` for a document's certification, and
 * `signatures` for any other signature.
 */
export async function validateChainAmong(
  cms: Uint8Array | ParsedCmsInternal,
  trust: TrustPort | null,
  at: ValidationTime,
  known: readonly pkijs.Certificate[],
  checks: SignatureChecks = new SignatureChecks(),
  trustCheck: object = {},
  use: Exclude<TrustUse, 'timestamps'> = 'signatures',
): Promise<ChainJudgement> {
  if (!trust) return unconfigured('no trust anchors configured');
  ensureEngine();
  let internal: ParsedCmsInternal;
  try {
    internal = cms instanceof Uint8Array ? parseCmsInternal(cms) : cms;
  } catch (error) {
    // No certificate to ask about. A port of the older kind that has no anchors still says so.
    if (!trust.trustAnchors) {
      const answer = await certificateAnchorsFor(trust, use);
      if (answer.unconfigured !== null) return unconfigured(answer.unconfigured);
      if (answer.missing.length) return unavailable(answer.missing);
    }
    return refused('other', (error as Error).message, []);
  }
  const signer = internal.signerCertificate;
  return judgeCertificate({
    target: signer,
    candidates: [...internal.certificates, ...known],
    trust,
    trustCheck,
    at: timeOf(at),
    atKind: at.kind,
    use,
    checks,
    refusal: () => {
      const purpose = signingPurposeProblem(signer);
      return purpose ? { problem: 'not-for-signing', reason: purpose } : null;
    },
  });
}

/**
 * Is a timestamp token's authority one the port trusts to say what time it was? Its certificate
 * must be made for timestamping and nothing else, in a critical extension (RFC 3161 §2.3); the
 * token must be dated inside that certificate's validity; and the certificate must be one of the
 * port's timestamp anchors or lead to one, valid at `at`.
 *
 * A certificate that is itself an anchor is trusted without a path: that is what listing it
 * means, and a self-signed authority has no other way to be trusted, since a certificate made
 * for timestamping can't also be a certificate authority. Whether it was withdrawn is asked of
 * its issuer, when the issuer's certificate is at hand.
 */
export async function validateTimestampAuthority(input: {
  /** The token with its authority's certificate. */
  token: ParsedCmsInternal;
  /** Certificates of the signature the token sits in: an issuer may be among them. */
  certificates?: pkijs.Certificate[];
  trust: TrustPort | null;
  /** The object every request of this check carries to the port. Absent: a check of its own. */
  trustCheck?: object;
  at?: ValidationTime;
  /** The time the token asserts. */
  genTime: Date;
  /** Checks already made in the same validation, and how many more may be. */
  checks?: SignatureChecks;
}): Promise<ChainJudgement> {
  const { token, trust, genTime } = input;
  if (!trust) return unconfigured('no trust anchors configured');
  ensureEngine();
  const authority = token.signerCertificate;
  const at = input.at ?? { kind: 'now' };
  return judgeCertificate({
    target: authority,
    candidates: [...token.certificates, ...(input.certificates ?? [])],
    trust,
    trustCheck: input.trustCheck ?? {},
    at: timeOf(at),
    atKind: at.kind,
    use: 'timestamps',
    stampedAt: genTime,
    checks: input.checks ?? new SignatureChecks(),
    refusal: () => {
      if (at.kind === 'timestamp' && genTime > timeOf(at)) {
        return {
          problem: 'outside-dates',
          reason: 'the token is dated after the proof that covers it',
        };
      }
      const purpose = timestampingPurposeProblem(authority);
      if (purpose) return { problem: 'not-for-timestamping', reason: purpose };
      if (!validAt(authority, genTime)) {
        return {
          problem: 'outside-dates',
          reason: "the token is dated outside its authority certificate's validity",
        };
      }
      return null;
    },
  });
}

/** The moment a validation time names: now, or the timestamp's time. */
export function timeOf(at: ValidationTime): Date {
  return at.kind === 'now' ? new Date() : new Date(stampedAtOf(at));
}

/** A validation time as a verdict reports it: a timestamp's time under both of its names. */
export function appliedValidationTime(at: ValidationTime): AppliedValidationTime {
  if (at.kind === 'now') return { kind: 'now' };
  const stampedAt = stampedAtOf(at);
  return { kind: 'timestamp', stampedAt, genTime: stampedAt, tokenVerified: true };
}

/** A timestamp's time, under whichever name it was given. */
function stampedAtOf(at: Exclude<ValidationTime, { kind: 'now' }>): string {
  return at.stampedAt === undefined ? at.genTime : at.stampedAt;
}

function validAt(certificate: pkijs.Certificate, at: Date): boolean {
  return certificate.notBefore.value <= at && at <= certificate.notAfter.value;
}

/**
 * Why a certificate may not issue timestamps, or null when it may: it must carry the
 * timestamping purpose and no other, in an extended key usage marked critical (RFC 3161 §2.3).
 */
function timestampingPurposeProblem(certificate: pkijs.Certificate): string | null {
  const extension = certificate.extensions?.find(
    (candidate) => candidate.extnID === OID.extendedKeyUsage,
  );
  if (!extension) {
    return "the authority's certificate has no extended key usage, so it is not made for timestamping";
  }
  const purposes = (extension.parsedValue as pkijs.ExtKeyUsage | undefined)?.keyPurposes ?? [];
  if (!purposes.includes(OID.timeStamping)) {
    return "the authority's certificate does not allow timestamping";
  }
  if (purposes.length > 1) {
    return "the authority's certificate allows other uses besides timestamping";
  }
  if (!extension.critical) {
    return "the authority's certificate does not mark its timestamping purpose as critical";
  }
  return null;
}

/** The extended key usage purposes that fit signing a document. */
const SIGNING_PURPOSES: readonly string[] = [
  OID.documentSigning,
  OID.adobeAuthenticDocuments,
  OID.microsoftDocumentSigning,
  OID.emailProtection,
  OID.anyExtendedKeyUsage,
];

/**
 * Why a certificate may not sign documents, or null when it may. Its key usage, when it has one,
 * must allow `digitalSignature` or `nonRepudiation` (RFC 5280 §4.2.1.3). Its extended key usage,
 * when it has one, must name a purpose that fits signing a document, among any others. A
 * certificate without one of the two isn't limited by it.
 */
function signingPurposeProblem(certificate: pkijs.Certificate): string | null {
  const usage = certificate.extensions?.find((extension) => extension.extnID === OID.keyUsage);
  if (usage) {
    const bits = (usage.parsedValue as asn1js.BitString | undefined)?.valueBlock.valueHexView;
    // digitalSignature is the first bit and nonRepudiation the second.
    if (bits === undefined || bits.length === 0 || (bits[0]! & 0xc0) === 0) {
      return "the signer's certificate has a key usage that doesn't allow signing";
    }
  }
  const extended = certificate.extensions?.find(
    (extension) => extension.extnID === OID.extendedKeyUsage,
  );
  if (extended) {
    const purposes = (extended.parsedValue as pkijs.ExtKeyUsage | undefined)?.keyPurposes ?? [];
    if (!purposes.some((purpose) => SIGNING_PURPOSES.includes(purpose))) {
      return "the signer's certificate has an extended key usage that doesn't include signing documents";
    }
  }
  return null;
}

/** Why a path doesn't hold, from the worst-fitting answer to the most specific one. */
const FAILURE_RANK: Record<TrustProblem, number> = {
  'none-configured': 0,
  'source-unavailable': 0,
  'source-out-of-date': 0,
  'no-path': 1,
  other: 2,
  'not-for-signing': 2,
  'not-for-timestamping': 2,
  'outside-dates': 3,
  'outside-limits': 4,
};

type Attempt =
  | {
      held: true;
      path: Uint8Array[];
      /** The same certificates, parsed. */
      chain: pkijs.Certificate[];
      asked: Uint8Array[] | null;
    }
  | { held: false; problem: TrustProblem; reason: string };

/**
 * Judge each endpoint in source order. A path must meet the endpoint's limits and those
 * of every listed key along the way. The first valid path supplies the displayed source.
 * Without a valid path, a missing source gives `unknown`, otherwise `untrusted`.
 *
 * A `refusal` makes it `untrusted` whatever the anchors say. The paths are still searched, so the
 * judgement keeps the paths that hold, for whether a certificate on them was withdrawn, and the
 * gaps of sources that couldn't be read.
 */
async function judgeCertificate(input: {
  target: pkijs.Certificate;
  candidates: readonly pkijs.Certificate[];
  trust: TrustPort;
  trustCheck: object;
  at: Date;
  atKind: TrustRequest['atKind'];
  use: TrustUse;
  /** A timestamp service must also have counted when it issued the token. */
  stampedAt?: Date;
  /** Checks already made in the same validation, and how many more may be. */
  checks: SignatureChecks;
  /** Why the certificate can't be trusted whatever the anchors say, or null. */
  refusal?: () => { problem: TrustProblem; reason: string } | null;
}): Promise<ChainJudgement> {
  const { target, at, use, checks } = input;
  const targetDer = certDer(target);
  const others = othersThan(targetDer, input.candidates);
  if (others.length > MAX_OFFERED_CERTIFICATES) {
    return beyondLimits(
      `more than ${MAX_OFFERED_CERTIFICATES} certificates are offered for its path: too many to check`,
      [],
    );
  }
  const answer = await anchorsFor(input.trust, {
    use,
    at: at.toISOString(),
    atKind: input.atKind,
    check: input.trustCheck,
    certificate: targetDer,
    candidates: others.map(certDer),
  });
  if (answer.unconfigured !== null) return unconfigured(answer.unconfigured);
  const gaps = [...answer.missing];
  const passable = answer.candidates?.length
    ? othersThan(targetDer, [...others, ...readable(answer.candidates)])
    : others;
  if (passable.length > MAX_OFFERED_CERTIFICATES) {
    return beyondLimits(
      `more than ${MAX_OFFERED_CERTIFICATES} certificates are offered for its path: too many to check`,
      gaps,
    );
  }

  const anchors: { anchor: TrustAnchor; certificate: pkijs.Certificate }[] = [];
  for (const anchor of answer.anchors) {
    try {
      anchors.push({ anchor, certificate: certificateFromDer(anchor.certificate) });
    } catch (error) {
      gaps.push({
        source: anchor.source,
        reason: 'not-understood',
        detail: `an anchor is not a certificate that can be read: ${(error as Error).message}`,
      });
    }
  }
  const restrictions: { anchor: TrustRestriction; certificate: pkijs.Certificate }[] = [];
  for (const restriction of answer.restrictions ?? []) {
    try {
      restrictions.push({
        anchor: restriction,
        certificate: certificateFromDer(restriction.certificate),
      });
    } catch (error) {
      gaps.push({
        source: restriction.source,
        reason: 'not-understood',
        detail: `a certificate it limits paths through can't be read: ${(error as Error).message}`,
      });
    }
  }

  // An issuing anchor can also be an intermediate. Its limits follow its key.
  const anchorsByKey = byPublicKey(anchors);
  const listedByKey = restrictions.length
    ? byPublicKey([...anchors, ...restrictions])
    : anchorsByKey;
  const supplied = anchors.map(({ certificate }) => certificate);
  const lookup = new OfferedCertificates([...supplied, ...passable]);
  const reached = lookup.reachedFrom(target);
  const issuers = supplied
    .filter((certificate) => reached.has(certificate))
    .sort((a, b) => derOrder(certDer(a), certDer(b)));
  const offered = new OfferedCertificates(
    othersThan(targetDer, [...passable, ...issuers]),
    new Set(issuers),
  );
  // Who issued whom is the same whichever anchor a path ends at: it is found once.
  let graph: Promise<IssuerGraph> | undefined;
  const attempts = new Map<string, Attempt>();
  const paths: HeldPath[] = [];
  const failures: Extract<Attempt, { held: false }>[] = [];
  try {
    for (const { anchor, certificate } of anchors) {
      const isTarget = bytesEqual(anchor.certificate, targetDer);
      if (!isTarget && !reached.has(certificate)) continue;
      const key = toHex(anchor.certificate);
      let attempt = attempts.get(key);
      if (!attempt) {
        attempt = await attemptPath({
          target,
          targetDer,
          offered,
          anchor: certificate,
          at,
          use,
          checks,
          graph: () => (graph ??= IssuerGraph.of(target, offered, checks)),
        });
        attempts.set(key, attempt);
      }
      if (!attempt.held) {
        failures.push(attempt);
        continue;
      }
      let outside =
        limitProblem(anchor, attempt.chain, use, at) ??
        passedLimitProblem(listedByKey, attempt.chain, use, at);
      const issued = input.stampedAt;
      if (!outside && issued) {
        // A list can have separate records at issuance and validation. The same DER
        // anchor must vouch for this path under all the limits of a record at each date.
        const records = anchorsByKey.get(publicKeyOf(certificate))!;
        if (
          !records.some(
            (record) =>
              bytesEqual(record.certificate, anchor.certificate) &&
              !limitProblem(record, attempt.chain, use, issued),
          )
        ) {
          outside = limitProblem(anchor, attempt.chain, use, issued);
        }
        outside ??= passedLimitProblem(listedByKey, attempt.chain, use, issued);
      }
      if (outside) {
        failures.push({ held: false, problem: 'outside-limits', reason: outside });
        continue;
      }
      paths.push({ path: attempt.path, asked: attempt.asked, source: anchor.source });
    }
  } catch (error) {
    if (error instanceof SearchLimitReached) return beyondLimits(error.message, distinctGaps(gaps));
    throw error;
  }

  const missing = distinctGaps(gaps);
  const refusal = input.refusal?.();
  if (paths.length > 0) {
    if (refusal) return refused(refusal.problem, refusal.reason, missing, paths);
    const unasked = paths.some((held) => held.asked === null);
    return {
      status: 'trusted',
      path: paths[0]!.path,
      problem: null,
      trustedThrough: paths[0]!.source,
      gaps: missing,
      paths,
      ...(unasked ? { withoutIssuer: targetDer } : {}),
    };
  }

  const worst = failures.reduce<(typeof failures)[number] | null>(
    (best, failure) =>
      !best || FAILURE_RANK[failure.problem] > FAILURE_RANK[best.problem] ? failure : best,
    null,
  );
  // An issuer that isn't at hand may be fetched, and then a path may hold.
  const orphan =
    !worst || worst.problem === 'no-path'
      ? firstWithoutIssuer(target, new Set(supplied), lookup)
      : null;
  const withoutIssuer = orphan ? { withoutIssuer: certDer(orphan) } : {};
  if (refusal) {
    // A missing issuer can still prove a signer's withdrawal. A refused timestamp authority
    // cannot establish a time, so there is no reason to fetch its issuer.
    return {
      ...refused(refusal.problem, refusal.reason, missing),
      ...(use !== 'timestamps' ? withoutIssuer : {}),
    };
  }
  if (missing.length > 0) return { ...unavailable(missing), ...withoutIssuer };
  const direct = attempts.get(toHex(targetDer));
  const reason =
    orphan && direct && !direct.held
      ? direct.reason
      : orphan
        ? `no certificate was found that issued "${nameOf(orphan)}"`
        : (worst?.reason ?? 'the certificate does not lead to one you trust');
  return {
    status: 'untrusted',
    reason,
    problem: worst?.problem ?? 'no-path',
    trustedThrough: null,
    gaps: [],
    paths: [],
    ...withoutIssuer,
  };
}

function unavailable(missing: TrustSourceGap[]): ChainJudgement {
  const outOfDate = missing.every((gap) => gap.reason === 'out-of-date');
  return {
    status: 'unknown',
    reason: `nothing that answered vouches for it, and ${missing.map(gapInWords).join('; ')}`,
    problem: outOfDate ? 'source-out-of-date' : 'source-unavailable',
    trustedThrough: null,
    gaps: missing,
    paths: [],
  };
}

/**
 * The search stopped at one of its limits, set by what a file offers: nothing is known about
 * the certificate, and the reason says which limit.
 */
export function beyondLimits(reason: string, gaps: TrustSourceGap[] = []): ChainJudgement {
  return { status: 'unknown', reason, problem: 'other', trustedThrough: null, gaps, paths: [] };
}

/** Nothing to judge against: no port, or one of the older kind with no anchors for this. */
function unconfigured(reason: string): ChainJudgement {
  return {
    status: 'unknown',
    reason,
    problem: 'none-configured',
    trustedThrough: null,
    gaps: [],
    paths: [],
  };
}

/**
 * Not trusted, whatever the anchors: the certificate itself is why. `paths` are those that would
 * have vouched for it.
 */
function refused(
  problem: TrustProblem,
  reason: string,
  gaps: TrustSourceGap[],
  paths: HeldPath[] = [],
): ChainJudgement {
  return {
    status: 'untrusted',
    reason,
    problem,
    trustedThrough: null,
    gaps,
    paths,
  };
}

/**
 * Does a path lead from `target` to `anchor`, valid at `at`? A certificate that is the anchor
 * itself is trusted as it is, with no path to check: that is what listing it means, so it
 * needn't be a certificate authority. A signer's must have signed itself, since a certificate
 * somebody issued, trusted with no issuer, has nobody to say whether it was withdrawn.
 */
async function attemptPath(input: {
  target: pkijs.Certificate;
  targetDer: Uint8Array;
  /** Certificates a path may pass through, the target left out. */
  offered: OfferedCertificates;
  anchor: pkijs.Certificate;
  at: Date;
  use: TrustUse;
  checks: SignatureChecks;
  graph: () => Promise<IssuerGraph>;
}): Promise<Attempt> {
  const { target, targetDer, anchor, at, checks } = input;
  if (!bytesEqual(certDer(anchor), targetDer)) {
    const graph = await input.graph();
    return validatePath({ target, anchor, next: graph.pathTo(target, anchor), at });
  }
  const signer = input.use !== 'timestamps';
  if (signer && !(await signedItself(target, checks))) {
    return {
      held: false,
      problem: 'no-path',
      reason:
        `"${nameOf(target)}" is trusted without the certificate that issued it, so nobody ` +
        'could say whether it was withdrawn: trust its issuer, with this certificate as its signer',
    };
  }
  if (!validAt(target, at)) {
    return {
      held: false,
      problem: 'outside-dates',
      reason: `the ${signer ? "signer's" : "authority's"} certificate is not valid at the time it is judged`,
    };
  }
  if (!signer) {
    return {
      held: true,
      path: [targetDer],
      chain: [target],
      asked: await askedAsItIs(target, targetDer, input.offered, checks),
    };
  }
  // A signer that signed itself is in its path twice: as the signer's and as the one trusted.
  // Nobody issued it, so there is nobody to ask.
  return {
    held: true,
    path: [targetDer, targetDer],
    chain: [target, target],
    asked: [targetDer, targetDer],
  };
}

/**
 * What to ask about a certificate trusted as it is: nothing, when it signed itself; it and its
 * issuer, when the issuer's certificate is at hand and its key signed this one; null when
 * nobody can be asked.
 */
async function askedAsItIs(
  target: pkijs.Certificate,
  targetDer: Uint8Array,
  offered: OfferedCertificates,
  checks: SignatureChecks,
): Promise<Uint8Array[] | null> {
  if (await signedItself(target, checks)) return [targetDer];
  for (const candidate of offered.namedAsIssuerOf(target)) {
    if (await checks.signedBy(target, candidate)) return [targetDer, certDer(candidate)];
  }
  return null;
}

/**
 * Why `anchor` doesn't vouch for the path `chain` (the one judged first, the anchor last) at
 * `at`, or null when it does: its use, its signers, its policies, its periods.
 */
function limitProblem(
  anchor: TrustAnchor,
  chain: pkijs.Certificate[],
  use: TrustUse,
  at: Date,
): string | null {
  const source = `"${anchor.source.name}"`;
  const signer = chain[0]!;
  if (!anchor.uses.includes(use)) return `${source} is not trusted for ${use}`;
  if (anchor.signers) {
    const signerDer = certDer(signer);
    if (!anchor.signers.some((pinned) => bytesEqual(pinned, signerDer))) {
      return `${source} vouches only for the certificates it names, and "${nameOf(signer)}" is not one of them`;
    }
  }
  if (anchor.policies && !policyHolds(anchor.policies, anchor.policiesOn ?? 'path', chain)) {
    return `"${nameOf(signer)}" was not issued under a policy ${source} accepts`;
  }
  if (anchor.periods && !anchor.periods.some((period) => within(period, at))) {
    return `${source} did not count at ${at.toISOString()}`;
  }
  return null;
}

/**
 * Why a path that holds within its anchor's limits is still outside those of a certificate it
 * passes, or null. Each certificate on the way is held to every listed one with the same public
 * key, whatever its name or source, as if the path ended there. The anchor's own key is left
 * out: a statement that ends the path vouches on its own, and so does each other statement
 * about the same key.
 */
function passedLimitProblem(
  listedByKey: ReadonlyMap<string, readonly TrustAnchor[]>,
  chain: pkijs.Certificate[],
  use: TrustUse,
  at: Date,
): string | null {
  const end = publicKeyOf(chain[chain.length - 1]!);
  for (let index = 0; index < chain.length - 1; index++) {
    const key = publicKeyOf(chain[index]!);
    if (key === end) continue;
    const entries = listedByKey.get(key);
    if (!entries) continue;
    const prefix = chain.slice(0, index + 1);
    for (const listed of entries) {
      const problem = limitProblem(listed, prefix, use, at);
      if (problem) return problem;
    }
  }
  return null;
}

/** The listed certificates by their public key, as {@link publicKeyOf} gives it. */
function byPublicKey(
  listed: readonly { anchor: TrustAnchor; certificate: pkijs.Certificate }[],
): Map<string, TrustAnchor[]> {
  const byKey = new Map<string, TrustAnchor[]>();
  for (const { anchor, certificate } of listed) {
    const key = publicKeyOf(certificate);
    const entries = byKey.get(key);
    if (entries) entries.push(anchor);
    else byKey.set(key, [anchor]);
  }
  return byKey;
}

/**
 * A certificate's public key, as hex: the key itself, without the algorithm around it, so two
 * encodings of the same key are one.
 */
function publicKeyOf(certificate: pkijs.Certificate): string {
  return toHex(
    new Uint8Array(certificate.subjectPublicKeyInfo.subjectPublicKey.valueBlock.valueHexView),
  );
}

const ANY_POLICY = '2.5.29.32.0';

/**
 * Does one of `policies` hold for `chain`? The certificate that signed must name it; with
 * `'path'`, so must every certificate between it and the anchor, where "any policy" counts too.
 */
function policyHolds(
  policies: readonly string[],
  on: 'path' | 'signer',
  chain: pkijs.Certificate[],
): boolean {
  const between = on === 'path' ? chain.slice(1, -1) : [];
  return policies.some(
    (policy) =>
      policiesOf(chain[0]!).includes(policy) &&
      between.every((certificate) => {
        const named = policiesOf(certificate);
        return named.includes(policy) || named.includes(ANY_POLICY);
      }),
  );
}

/** The policies (OIDs) a certificate is issued under. */
function policiesOf(certificate: pkijs.Certificate): string[] {
  const extension = certificate.extensions?.find(
    (candidate) => candidate.extnID === OID.certificatePolicies,
  );
  const parsed = extension?.parsedValue as pkijs.CertificatePolicies | undefined;
  return parsed?.certificatePolicies.map((policy) => policy.policyIdentifier) ?? [];
}

function within(period: { from: string; until: string | null }, at: Date): boolean {
  const from = Date.parse(period.from);
  const until = period.until === null ? Infinity : Date.parse(period.until);
  return from <= at.getTime() && at.getTime() < until;
}

/** The certificates among `ders` that can be read. */
function readable(ders: readonly Uint8Array[]): pkijs.Certificate[] {
  const certificates: pkijs.Certificate[] = [];
  for (const der of ders) {
    try {
      certificates.push(certificateFromDer(der));
    } catch {
      // A certificate that can't be read can't be on a path.
    }
  }
  return certificates;
}

/** The candidates, each once, without `target`: a certificate may be offered twice. */
function othersThan(
  targetDer: Uint8Array,
  candidates: readonly pkijs.Certificate[],
): pkijs.Certificate[] {
  const offered = new Map<string, pkijs.Certificate>();
  for (const candidate of candidates) {
    const der = certDer(candidate);
    const key = toHex(der);
    if (!bytesEqual(der, targetDer) && !offered.has(key)) offered.set(key, candidate);
  }
  return [...offered.values()];
}

/** Each gap once: combined ports can repeat one. */
function distinctGaps(gaps: readonly TrustSourceGap[]): TrustSourceGap[] {
  const seen = new Set<string>();
  return gaps.filter((gap) => {
    const key = JSON.stringify([gap.source.kind, gap.source.name, gap.reason, gap.detail]);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}

function gapInWords(gap: TrustSourceGap): string {
  return `"${gap.source.name}" could not answer (${gap.reason}${gap.detail ? `: ${gap.detail}` : ''})`;
}

/** Why a path didn't hold, from PKI.js's result code. */
function problemOfCode(code: number, message: string): TrustProblem {
  if (code === 8) return 'outside-dates';
  if (code === 9 || code === 10 || code === 60 || code === 97) return 'no-path';
  if (message.includes('No valid certificate paths')) return 'no-path';
  return 'other';
}

/**
 * Does the path `next` lays out lead from `target` to `anchor`, valid at `at`? PKI.js lists every
 * path its `findIssuer` allows and validates only the first of the shortest, so it is handed that
 * one path and nothing else: each certificate's issuer is the next one, and the target goes last,
 * since PKI.js validates the last certificate it is handed. The path that comes back must begin
 * with the target: another certificate in the same CMS reaching an anchor proves nothing about
 * the one that signed.
 */
async function validatePath(input: {
  target: pkijs.Certificate;
  anchor: pkijs.Certificate;
  /** Each certificate's issuer on the way to the anchor. Empty when no path leads there. */
  next: ReadonlyMap<pkijs.Certificate, pkijs.Certificate>;
  at: Date;
}): Promise<Attempt> {
  const { target, anchor, next, at } = input;
  const targetDer = certDer(target);
  try {
    const between = [...next.values()].filter((certificate) => certificate !== anchor);
    const chainEngine = new pkijs.CertificateChainValidationEngine({
      certs: [...between, target],
      trustedCerts: [anchor],
      checkDate: at,
      findIssuer: async (certificate) => {
        const issuer = next.get(certificate);
        return issuer ? [issuer] : [];
      },
    });
    const result = await chainEngine.verify();
    if (!result.result) {
      const message = result.resultMessage || `chain validation code ${result.resultCode}`;
      return { held: false, problem: problemOfCode(result.resultCode, message), reason: message };
    }
    const chain = result.certificatePath ?? [];
    if (chain.length === 0 || !bytesEqual(certDer(chain[0]!), targetDer)) {
      return {
        held: false,
        problem: 'other',
        reason: 'the validated path does not begin with the certificate that signed',
      };
    }
    const path = chain.map(certDer);
    return { held: true, path, chain, asked: path };
  } catch (error) {
    return { held: false, problem: 'other', reason: (error as Error).message };
  }
}

/**
 * Does a path lead from `certificate` to `anchor`, valid at `at` (RFC 5280)? Signatures, names,
 * dates and constraints are checked; whether a certificate was withdrawn is not asked. `anchor`
 * counts by its name and its key, as a trust anchor does (RFC 5280, 6.1.1 (d)): its own dates,
 * and whether it says it is an authority, aren't checked. `intermediates` are the certificates the
 * path may pass through. All are DER. Resolves to the path, `certificate` first and `anchor` last,
 * or `null` for an invalid time, an unreadable certificate or no path. A readable certificate
 * identical to the anchor is a path of one. Exceeding the path search limits rejects the request.
 */
export async function validateCertificatePath(input: {
  certificate: Uint8Array;
  anchor: Uint8Array;
  intermediates?: readonly Uint8Array[];
  /** ISO 8601. */
  at: string;
}): Promise<Uint8Array[] | null> {
  ensureEngine();
  if (!isQualificationTime(input.at)) return null;
  let target: pkijs.Certificate;
  let anchor: pkijs.Certificate;
  const others: pkijs.Certificate[] = [];
  try {
    target = certificateFromDer(input.certificate);
    if (bytesEqual(input.certificate, input.anchor)) return [input.certificate];
    anchor = nameAndKeyOf(certificateFromDer(input.anchor));
    for (const der of input.intermediates ?? []) {
      if (bytesEqual(der, input.certificate) || bytesEqual(der, input.anchor)) continue;
      others.push(certificateFromDer(der));
    }
  } catch {
    return null;
  }
  if (others.length > MAX_OFFERED_CERTIFICATES) {
    throw new SearchLimitReached(`more than ${MAX_OFFERED_CERTIFICATES} intermediate certificates`);
  }
  const offered = new OfferedCertificates([...others, anchor], new Set([anchor]));
  const graph = await IssuerGraph.of(target, offered, new SignatureChecks());
  const attempt = await validatePath({
    target,
    anchor,
    next: graph.pathTo(target, anchor),
    at: new Date(input.at),
  });
  return attempt.held ? [...attempt.path.slice(0, -1), input.anchor] : null;
}

/**
 * A trust anchor made of `certificate`'s name, key and key identifier alone: an authority that
 * issued itself, valid at any time, for a path validator that only takes certificates as anchors.
 * It is never written anywhere, and its signature is never checked.
 */
function nameAndKeyOf(certificate: pkijs.Certificate): pkijs.Certificate {
  const keyIdentifier = certificate.extensions?.find(
    (extension) => extension.extnID === OID.subjectKeyIdentifier,
  );
  const anchor = new pkijs.Certificate({
    version: 2,
    serialNumber: certificate.serialNumber,
    signature: certificate.signature,
    issuer: certificate.subject,
    subject: certificate.subject,
    notBefore: new pkijs.Time({ type: 1, value: new Date(Date.UTC(1950, 0, 1)) }),
    notAfter: new pkijs.Time({ type: 1, value: new Date(Date.UTC(9999, 11, 31, 23, 59, 59)) }),
    subjectPublicKeyInfo: certificate.subjectPublicKeyInfo,
    extensions: [
      new pkijs.Extension({
        extnID: OID.basicConstraints,
        critical: true,
        extnValue: new pkijs.BasicConstraints({ cA: true }).toSchema().toBER(false),
        parsedValue: new pkijs.BasicConstraints({ cA: true }),
      }),
      ...(keyIdentifier ? [keyIdentifier] : []),
    ],
    signatureAlgorithm: certificate.signatureAlgorithm,
    signatureValue: certificate.signatureValue,
  });
  anchor.tbsView = new Uint8Array(anchor.encodeTBS().toBER(false));
  return anchor;
}

/**
 * The first certificate on the way up from `target` whose issuer is not offered, or null when the
 * way ends at an anchor or at a certificate that issued itself. Anchors are looked in first: a
 * cross-signed copy of an anchor has the anchor's name, and its own issuer is often not offered.
 */
function firstWithoutIssuer(
  target: pkijs.Certificate,
  anchors: ReadonlySet<pkijs.Certificate>,
  offered: OfferedCertificates,
): pkijs.Certificate | null {
  const visited = new Set<pkijs.Certificate>();
  let current = target;
  while (!visited.has(current)) {
    visited.add(current);
    if (anchors.has(current) || sameName(current.issuer, current.subject)) return null;
    const issuer = offered.named(current.issuer)[0];
    if (!issuer) return current;
    current = issuer;
  }
  return null;
}
