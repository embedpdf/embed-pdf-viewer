/**
 * Qualified status: what EU law makes of a signature, a seal or a timestamp, from the EU's trusted
 * lists (ETSI TS 119 615). A source works out the certificate's answers and the device's; the
 * signature's own answer, and a timestamp's, are added here from the verdict's facts. It is a
 * second answer beside trust, and trust never reads it.
 */
import type { TrustRequest, TrustSource, TrustSourceGap } from './anchors';
import type { RevocationVerdict } from './long-term';

/** Each answer of the procedure. */
export type QualifiedStatus = 'qualified' | 'not-qualified' | 'unknown';

/**
 * Why a signature or a timestamp isn't qualified, as a value to branch on. Read a value you don't
 * know as `other`.
 *
 * - `not-listed`: no service of the kind asked for ends the certificate's path.
 * - `not-granted`: the service was withdrawn at the time, or its record isn't for this kind.
 * - `not-a-qualified-certificate`: the certificate and the list make it qualified for neither
 *   signatures nor seals.
 * - `device-not-qualified`: a qualified certificate whose key was not in a qualified device.
 * - `signature-invalid`: the signature, or a timestamp's token, is invalid.
 * - `signature-not-checked`: it is neither invalid nor valid: indeterminate, or not trusted.
 * - `revocation-not-checked`: missing evidence for the signer's path or an authority whose
 *   timestamp established the validation time.
 * - `source-unavailable`: a list it needs couldn't be used.
 * - `source-out-of-date`: the same, and every list that couldn't be used has run out.
 * - `provider-name-differs`: the organization in the certificate's issuer (a timestamp
 *   authority's own) is none of the provider's names.
 * - `list-inconsistent`: the list contradicts itself.
 * - `list-not-understood`: a record or a qualifier this version can't read could decide it.
 * - `certificate-inconsistent`: qualified, but the certificate states no kind, several, or one
 *   this version can't read, and the list doesn't settle it.
 * - `kinds-conflict`: qualified for two kinds at once.
 * - `times-disagree`: the answers at the two times differ.
 * - `sources-disagree`: two sources answer differently.
 * - `other`: anything else.
 */
export type QualificationProblem =
  | 'not-listed'
  | 'not-granted'
  | 'not-a-qualified-certificate'
  | 'device-not-qualified'
  | 'signature-invalid'
  | 'signature-not-checked'
  | 'revocation-not-checked'
  | 'source-unavailable'
  | 'source-out-of-date'
  | 'list-inconsistent'
  | 'provider-name-differs'
  | 'list-not-understood'
  | 'certificate-inconsistent'
  | 'kinds-conflict'
  | 'times-disagree'
  | 'sources-disagree'
  | 'other';

/**
 * What doesn't fit and changes no answer. Read a value you don't know as `other`.
 *
 * - `service-listed-twice`: two listed services with the same status end the path.
 * - `several-types`: the certificate states more than one kind.
 * - `kind-unknown`: qualified for one kind, while the answer for another is `unknown`.
 * - `other`: anything else.
 */
export type QualificationWarning =
  | 'service-listed-twice'
  | 'several-types'
  | 'kind-unknown'
  | 'other';

/** What the lists said about a certificate at one time. */
export interface QualifiedFor {
  /** ISO 8601. */
  readonly at: string;
  readonly forSignatures: QualifiedStatus;
  readonly forSeals: QualifiedStatus;
  readonly forWebsites: QualifiedStatus;
}

/** What the lists make of the certificate that signed. */
export interface CertificateQualification {
  /** Whether it was a qualified certificate for electronic signatures, at both times. */
  readonly forSignatures: QualifiedStatus;
  /** Whether it was a qualified certificate for electronic seals, at both times. */
  readonly forSeals: QualifiedStatus;
  /** Whether it was a qualified certificate for website authentication, at both times. */
  readonly forWebsites: QualifiedStatus;
  /** At the time the signature is judged. */
  readonly whenJudged: QualifiedFor;
  /** On the day the certificate was issued: its `notBefore`. */
  readonly whenIssued: QualifiedFor;
  /** The listed services the certificate's path ends at. Empty when none does. */
  readonly services: readonly TrustSource[];
}

/** What EU law makes of a signature, from the EU's trusted lists (ETSI TS 119 615). */
export interface SignatureQualification {
  /**
   * Whether it is a qualified electronic signature or seal: valid in the loaded file and in what
   * a save would write, its certificate qualified for one kind at both times, and its key in a
   * qualified device.
   */
  readonly signature: QualifiedStatus;
  /** What it is, or would be: a person's signature or an organization's seal. Null when neither can be told. */
  readonly kind: 'signature' | 'seal' | null;
  readonly certificate: CertificateQualification;
  /**
   * Whether the key was in a qualified signature creation device at the time judged. Null when
   * the certificate is qualified for neither signatures nor seals.
   */
  readonly device: QualifiedStatus | null;
  /** Why `signature` isn't `qualified`. Null when it is. */
  readonly problem: QualificationProblem | null;
  readonly warnings: readonly QualificationWarning[];
  /** The lists that couldn't be used. */
  readonly gaps: readonly TrustSourceGap[];
}

/** An authority's answer at one time. */
export interface AuthorityAt {
  /** ISO 8601. */
  readonly at: string;
  readonly authority: QualifiedStatus;
}

/** What EU law makes of a timestamp, from the EU's trusted lists (ETSI TS 119 615). */
export interface TimestampQualification {
  /** Whether it is a qualified electronic timestamp: the token is valid and its authority qualified. */
  readonly timestamp: QualifiedStatus;
  /** Whether the authority was a granted qualified timestamp service, at both times. */
  readonly authority: QualifiedStatus;
  /** At the time the authority is judged. */
  readonly whenJudged: AuthorityAt;
  /** At the time the token states, its `stampedAt`. */
  readonly whenStamped: AuthorityAt;
  /** The listed services the authority's certificate matches. */
  readonly services: readonly TrustSource[];
  /** Why `timestamp` isn't `qualified`. Null when it is. */
  readonly problem: QualificationProblem | null;
  readonly warnings: readonly QualificationWarning[];
  readonly gaps: readonly TrustSourceGap[];
}

/** What a source is asked about one certificate: the trust request, and a second time. */
export interface QualificationRequest extends TrustRequest {
  /** A document certification is a signature for qualification purposes. */
  use: 'signatures' | 'timestamps';
  /**
   * For a timestamp, the time the token states (ISO 8601). Null for a signer, whose second time
   * is its certificate's `notBefore`.
   */
  stampedAt: string | null;
}

/** A source's answer about a signer's certificate. */
export interface SignerQualificationAnswer {
  use: 'signatures';
  certificate: CertificateQualification;
  device: QualifiedStatus | null;
  /** Why the certificate isn't qualified for signatures or seals, or why that can't be told. */
  problem: QualificationProblem | null;
  warnings: QualificationWarning[];
  gaps: TrustSourceGap[];
}

/** A source's answer about a timestamp authority's certificate. */
export interface AuthorityQualificationAnswer {
  use: 'timestamps';
  authority: QualifiedStatus;
  whenJudged: AuthorityAt;
  whenStamped: AuthorityAt;
  services: TrustSource[];
  problem: QualificationProblem | null;
  warnings: QualificationWarning[];
  gaps: TrustSourceGap[];
}

export type QualificationAnswer = SignerQualificationAnswer | AuthorityQualificationAnswer;

/** What a signature's summary says, from worst to best. */
type Summary = 'valid' | 'valid-untrusted' | 'invalid' | 'indeterminate';
const SUMMARY_RANK: Record<Summary, number> = {
  invalid: 0,
  indeterminate: 1,
  'valid-untrusted': 2,
  valid: 3,
};

/**
 * The signature's answer, from its certificate's and device's and from its summaries: the worse
 * of `summary` and `persistedSummary` counts, as a signature's headline never reads better than
 * the file that was opened. Qualified needs `revocation` to be `good`: a certificate nobody
 * vouched for at the time may have been withdrawn.
 */
export function signatureQualificationOf(
  answer: SignerQualificationAnswer,
  summaries: readonly [Summary, Summary],
  revocation: RevocationVerdict,
): SignatureQualification {
  const { certificate, device } = answer;
  const worst =
    SUMMARY_RANK[summaries[0]] <= SUMMARY_RANK[summaries[1]] ? summaries[0] : summaries[1];
  const kind: SignatureQualification['kind'] =
    certificate.forSignatures === 'qualified'
      ? 'signature'
      : certificate.forSeals === 'qualified'
        ? 'seal'
        : null;
  const result = (
    signature: QualifiedStatus,
    problem: QualificationProblem | null,
  ): SignatureQualification => ({
    signature,
    kind,
    certificate,
    device,
    problem,
    warnings: answer.warnings,
    gaps: answer.gaps,
  });
  if (worst === 'invalid') return result('not-qualified', 'signature-invalid');
  if (kind === null) {
    const undecided = certificate.forSignatures === 'unknown' || certificate.forSeals === 'unknown';
    return undecided
      ? result('unknown', answer.problem ?? 'other')
      : result('not-qualified', answer.problem ?? 'not-a-qualified-certificate');
  }
  if (device === 'not-qualified') return result('not-qualified', 'device-not-qualified');
  if (device !== 'qualified') return result('unknown', answer.problem ?? 'other');
  if (worst !== 'valid') return result('unknown', 'signature-not-checked');
  return revocation === 'good'
    ? result('qualified', null)
    : result('unknown', 'revocation-not-checked');
}

/**
 * A timestamp's answer, from its authority's and from the token's summary. Qualified needs
 * `revocation`, the authority's path's, to be `good`, as a signature's does.
 */
export function timestampQualificationOf(
  answer: AuthorityQualificationAnswer,
  summary: Summary,
  revocation: RevocationVerdict,
): TimestampQualification {
  const { authority } = answer;
  const [timestamp, problem]: [QualifiedStatus, QualificationProblem | null] =
    summary === 'invalid'
      ? ['not-qualified', 'signature-invalid']
      : authority === 'not-qualified'
        ? ['not-qualified', answer.problem ?? 'not-granted']
        : authority === 'unknown'
          ? ['unknown', answer.problem ?? 'other']
          : summary !== 'valid'
            ? ['unknown', 'signature-not-checked']
            : revocation === 'good'
              ? ['qualified', null]
              : ['unknown', 'revocation-not-checked'];
  return {
    timestamp,
    authority,
    whenJudged: answer.whenJudged,
    whenStamped: answer.whenStamped,
    services: answer.services,
    problem,
    warnings: answer.warnings,
    gaps: answer.gaps,
  };
}

const STATUSES: ReadonlySet<unknown> = new Set(['qualified', 'not-qualified', 'unknown']);

const isObject = (value: unknown): value is Record<string, unknown> =>
  typeof value === 'object' && value !== null;
const isStatus = (value: unknown) => STATUSES.has(value);

/** A calendar date or a timestamp with a time zone. Date.parse alone normalizes February 30. */
export function isQualificationTime(value: unknown): value is string {
  if (typeof value !== 'string') return false;
  const date =
    /^(\d{4}-\d{2}-\d{2})(?:T\d{2}:\d{2}(?::\d{2}(?:\.\d+)?)?(?:Z|[+-]\d{2}:?\d{2}))?$/.exec(
      value,
    )?.[1];
  if (!date || !Number.isFinite(Date.parse(value))) return false;
  return new Date(date).toISOString().slice(0, 10) === date;
}

const isListOf = (value: unknown, each: (item: unknown) => boolean) =>
  Array.isArray(value) && value.every(each);
const isSource = (value: unknown) =>
  isObject(value) && typeof value.kind === 'string' && typeof value.name === 'string';
const isGap = (value: unknown) =>
  isObject(value) &&
  isSource(value.source) &&
  typeof value.reason === 'string' &&
  (value.detail === null || typeof value.detail === 'string');
const isQualifiedFor = (value: unknown) =>
  isObject(value) &&
  isQualificationTime(value.at) &&
  isStatus(value.forSignatures) &&
  isStatus(value.forSeals) &&
  isStatus(value.forWebsites);
const isAuthorityAt = (value: unknown) =>
  isObject(value) && isQualificationTime(value.at) && isStatus(value.authority);

const CERTIFICATE_USES = ['forSignatures', 'forSeals', 'forWebsites'] as const;
type Kinds = Pick<QualifiedFor, (typeof CERTIFICATE_USES)[number]>;

function consistent(status: QualifiedStatus, first: QualifiedStatus, second: QualifiedStatus) {
  return status === 'unknown' || (status === first && status === second);
}

/** A source may decline to decide, but a definite answer must hold at both times. */
export function isQualificationAnswer(answer: unknown, use: QualificationRequest['use']): boolean {
  if (!hasQualificationShape(answer, use)) return false;
  if (answer.use === 'timestamps') {
    return consistent(answer.authority, answer.whenJudged.authority, answer.whenStamped.authority);
  }
  const { certificate } = answer;
  const { whenJudged, whenIssued } = certificate;
  const singleKind = (kinds: Kinds) =>
    CERTIFICATE_USES.filter((key) => kinds[key] === 'qualified').length <= 1;
  return (
    [certificate, whenJudged, whenIssued].every(singleKind) &&
    CERTIFICATE_USES.every((key) => consistent(certificate[key], whenJudged[key], whenIssued[key]))
  );
}

/** Unknown problem and warning codes are allowed for forward compatibility. */
function hasQualificationShape(
  answer: unknown,
  use: QualificationRequest['use'],
): answer is QualificationAnswer {
  if (!isObject(answer) || answer.use !== use) return false;
  const common =
    (answer.problem === null || typeof answer.problem === 'string') &&
    isListOf(answer.warnings, (warning) => typeof warning === 'string') &&
    isListOf(answer.gaps, isGap);
  if (!common) return false;
  if (use === 'timestamps') {
    return (
      isStatus(answer.authority) &&
      isAuthorityAt(answer.whenJudged) &&
      isAuthorityAt(answer.whenStamped) &&
      isListOf(answer.services, isSource)
    );
  }
  const { certificate } = answer;
  return (
    isObject(certificate) &&
    isStatus(certificate.forSignatures) &&
    isStatus(certificate.forSeals) &&
    isStatus(certificate.forWebsites) &&
    isQualifiedFor(certificate.whenJudged) &&
    isQualifiedFor(certificate.whenIssued) &&
    isListOf(certificate.services, isSource) &&
    (answer.device === null || isStatus(answer.device))
  );
}

/** What a source that failed answers: nothing known, and a gap named after the member. */
export function failedQualification(
  request: QualificationRequest,
  detail: string,
): QualificationAnswer {
  const gap: TrustSourceGap = {
    source: { kind: 'app', name: 'qualification()' },
    reason: 'not-loaded',
    detail,
  };
  return unknownQualification(request, 'source-unavailable', [gap]);
}

/** An answer that decides nothing, for `problem`. */
export function unknownQualification(
  request: QualificationRequest,
  problem: QualificationProblem,
  gaps: TrustSourceGap[],
  issuedAt: string | null = null,
): QualificationAnswer {
  if (request.use === 'timestamps') {
    return {
      use: 'timestamps',
      authority: 'unknown',
      whenJudged: { at: request.at, authority: 'unknown' },
      whenStamped: { at: request.stampedAt ?? request.at, authority: 'unknown' },
      services: [],
      problem,
      warnings: [],
      gaps,
    };
  }
  const undecided = (at: string): QualifiedFor => ({
    at,
    forSignatures: 'unknown',
    forSeals: 'unknown',
    forWebsites: 'unknown',
  });
  return {
    use: 'signatures',
    certificate: {
      forSignatures: 'unknown',
      forSeals: 'unknown',
      forWebsites: 'unknown',
      whenJudged: undecided(request.at),
      whenIssued: undecided(issuedAt ?? request.at),
      services: [],
    },
    device: null,
    problem,
    warnings: [],
    gaps,
  };
}

/**
 * One answer for several sources' answers: those that agree count once, with every service,
 * warning and gap; two that differ decide nothing (`sources-disagree`), so the order of the
 * sources decides nothing.
 */
export function agreedQualification(
  request: QualificationRequest,
  answers: readonly QualificationAnswer[],
): QualificationAnswer {
  const gaps = answers.flatMap((answer) => answer.gaps);
  // A source that couldn't decide anything for want of a list leaves the deciding to the others.
  const deciding = answers.filter(
    (answer) =>
      answer.use === request.use &&
      answer.problem !== 'source-unavailable' &&
      answer.problem !== 'source-out-of-date',
  );
  if (deciding.length === 0) {
    const outOfDate = gaps.length > 0 && gaps.every((gap) => gap.reason === 'out-of-date');
    return answers.length === 1
      ? answers[0]!
      : unknownQualification(
          request,
          outOfDate ? 'source-out-of-date' : 'source-unavailable',
          gaps,
        );
  }
  const first = deciding[0]!;
  const decision = decisionOf(first);
  if (deciding.some((answer) => decisionOf(answer) !== decision)) {
    return { ...unknownQualification(request, 'sources-disagree', gaps) };
  }
  const warnings = [...new Set(deciding.flatMap((answer) => answer.warnings))];
  if (first.use === 'signatures') {
    const services = distinctSources(
      deciding.flatMap((answer) =>
        answer.use === 'signatures' ? answer.certificate.services : [],
      ),
    );
    return { ...first, certificate: { ...first.certificate, services }, warnings, gaps };
  }
  const services = distinctSources(
    deciding.flatMap((answer) => (answer.use === 'timestamps' ? answer.services : [])),
  );
  return { ...first, services, warnings, gaps };
}

// Compare only the decision fields, in a fixed order and at the same instants.
function decisionOf(answer: QualificationAnswer): string {
  if (answer.use === 'timestamps') {
    const at = (time: AuthorityAt) => [Date.parse(time.at), time.authority];
    return JSON.stringify([answer.authority, at(answer.whenJudged), at(answer.whenStamped)]);
  }
  const { certificate } = answer;
  const kinds = (value: Kinds) => CERTIFICATE_USES.map((key) => value[key]);
  const at = (time: QualifiedFor) => [Date.parse(time.at), ...kinds(time)];
  return JSON.stringify([
    kinds(certificate),
    at(certificate.whenJudged),
    at(certificate.whenIssued),
    answer.device,
  ]);
}

function distinctSources(sources: readonly TrustSource[]): TrustSource[] {
  const seen = new Set<string>();
  return sources.filter((source) => {
    const key = JSON.stringify(source);
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
}
