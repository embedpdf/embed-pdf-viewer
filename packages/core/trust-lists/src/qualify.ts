/**
 * Qualified status from an EU trusted list, by the EU's procedure (ETSI TS 119 615, clauses 4.3
 * to 4.7): which listed services a certificate's path ends at, what their records in force say,
 * and what that makes the certificate, its key's device, or a timestamp authority.
 *
 * Tables 1 to 3 of clause 4.4 meet a certificate's statements and a record's qualifiers in one
 * rule, which gives every cell of them: whether it is qualified at all, then for which kinds.
 */
import {
  validateCertificatePath,
  type AuthorityQualificationAnswer,
  type QualificationAnswer,
  type QualificationProblem,
  type QualificationRequest,
  type QualificationWarning,
  type QualifiedFor,
  type QualifiedStatus,
  type SignerQualificationAnswer,
  type TrustSource,
  type TrustSourceGap,
} from '@embedpdf/core-signature';

import { readable, selects, unreadIdentifiers } from './criteria';
import {
  couldVouchFor,
  ENDED,
  FOR_SEALS,
  FOR_SIGNATURES,
  GRANTED,
  QUALIFIED_CERTIFICATES,
  QUALIFIED_TIMESTAMPS,
  REGULATION_APPLIES_FROM,
} from './eu-rules';
import {
  candidatesOf,
  certificatesOf,
  indexOf,
  listSource,
  serviceSource,
  textIn,
  type ListedCertificate,
  type ListFor,
  type ListIndex,
} from './port';
import { qualifiedFactsOf, type QualifiedFacts, type QualifiedKind } from './qualified-facts';
import type { TrustListRecord, TrustServiceRecord, TrustServiceStatusRecord } from './snapshot';

const SERVICE_INFORMATION = 'http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/';
const WITHDRAWN = 'http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/withdrawn';
const FOR: Readonly<Record<QualifiedKind, string>> = {
  signatures: FOR_SIGNATURES,
  seals: FOR_SEALS,
  websites: `${SERVICE_INFORMATION}ForWebSiteAuthentication`,
};

/** The qualifiers of TS 119 612, 5.5.9.2, by their last part. */
const QUALIFIERS = [
  'QCWithSSCD',
  'QCNoSSCD',
  'QCSSCDStatusAsInCert',
  'QCWithQSCD',
  'QCNoQSCD',
  'QCQSCDStatusAsInCert',
  'QCQSCDManagedOnBehalf',
  'QCForLegalPerson',
  'QCForESig',
  'QCForESeal',
  'QCForWSA',
  'NotQualified',
  'QCStatement',
] as const;
type Qualifier = (typeof QUALIFIERS)[number];
const QUALIFIER_BY_URI = new Map<string, Qualifier>(
  QUALIFIERS.map((name) => [`${SERVICE_INFORMATION}${name}`, name]),
);
const TYPE_QUALIFIER: Readonly<Record<QualifiedKind, Qualifier>> = {
  signatures: 'QCForESig',
  seals: 'QCForESeal',
  websites: 'QCForWSA',
};

/** The policies by which a certificate claimed to be qualified under the Directive: QCP+, QCP. */
const QCP_PLUS = '0.4.0.1456.1.1';
const QCP = '0.4.0.1456.1.2';

const KINDS: readonly QualifiedKind[] = ['signatures', 'seals', 'websites'];

/** One kind's answer at one time. */
interface KindAnswer {
  status: QualifiedStatus;
  problem: QualificationProblem | null;
}

/** A listed service whose certificate ends the path, with its record in force. */
interface Match {
  entry: ListedCertificate;
  record: TrustServiceStatusRecord;
}

/** What one question needs throughout. */
interface Context {
  request: QualificationRequest;
  list: TrustListRecord;
  index: ListIndex;
  publisherChecked: boolean;
  facts: QualifiedFacts;
  selected: Set<ListedCertificate>;
  sameHolder: Set<ListedCertificate>;
  /** What a path may pass through: the certificates that came with the one judged, and the list's. */
  intermediates: readonly Uint8Array[];
  warnings: Set<QualificationWarning>;
  gaps: Map<string, TrustSourceGap>;
  paths: Map<string, Promise<boolean>>;
}

/** The answer to `request`, from the list `found` holds. */
export async function qualify(input: {
  request: QualificationRequest;
  found: ListFor;
  publisherChecked: boolean;
}): Promise<QualificationAnswer> {
  const { found } = input;
  // The times compare as text from here on, each as `toISOString()` writes it, as the lists' are.
  let request: QualificationRequest;
  let facts: QualifiedFacts;
  try {
    request = {
      ...input.request,
      at: new Date(input.request.at).toISOString(),
      stampedAt:
        input.request.stampedAt === null ? null : new Date(input.request.stampedAt).toISOString(),
    };
    facts = qualifiedFactsOf(request.certificate);
  } catch {
    return undecided(input.request, 'other', found.missing, null);
  }
  if (!found.list) {
    if (found.missing.length === 0) return notListed(request, facts);
    const outOfDate = found.missing.every((gap) => gap.reason === 'out-of-date');
    return undecided(
      request,
      outOfDate ? 'source-out-of-date' : 'source-unavailable',
      found.missing,
      facts.notBefore,
    );
  }
  const unread = unreadCriteria(found.list);
  if (unread !== null) {
    const gap: TrustSourceGap = {
      source: listSource(found.list.list),
      reason: 'not-understood',
      detail: unread,
    };
    return undecided(request, 'list-not-understood', [...found.missing, gap], facts.notBefore);
  }
  const index = await indexOf(found.list);
  // A service of the kind asked that holds a certificate this version can't read could have
  // issued any certificate: nothing of that kind from the list is decided.
  const unreadable = index.unreadable.filter((service) => couldVouchFor(service, request.use));
  if (unreadable.length > 0) {
    const gaps = unreadable.map(
      (service): TrustSourceGap => ({
        source: serviceSource(found.list!, service, service.records[0]!, input.publisherChecked),
        reason: 'not-understood',
        detail:
          "the service holds a certificate this version can't read, which could have issued this one",
      }),
    );
    return undecided(request, 'list-not-understood', [...found.missing, ...gaps], facts.notBefore);
  }
  const candidates = await candidatesOf(index, request, found.facts);
  const selected = upThroughList(index, candidates.selected);
  const context: Context = {
    request,
    list: found.list,
    index,
    publisherChecked: input.publisherChecked,
    facts,
    selected,
    sameHolder: candidates.sameHolder,
    intermediates: [...request.candidates, ...[...selected].map((entry) => entry.der)],
    warnings: new Set(),
    gaps: new Map(found.missing.map((gap) => [JSON.stringify(gap), gap])),
    paths: new Map(),
  };
  return request.use === 'signatures'
    ? qualifySigner(context, found.clip)
    : qualifyAuthority(context, found.clip);
}

/**
 * `selected` with every listed certificate that could have issued one of them, and so on up.
 * The certificates that came with the one judged aren't signed: one a file leaves out, the list
 * may still give, and every listed certificate whose key anchors a valid path counts
 * (PRO-4.3.4-03), so leaving one out can't hide the record of the authority above it.
 */
function upThroughList(
  index: ListIndex,
  selected: ReadonlySet<ListedCertificate>,
): Set<ListedCertificate> {
  const reached = new Set(selected);
  const next = [...selected];
  for (let entry = next.pop(); entry; entry = next.pop()) {
    const { issuer, authorityKeyIdentifier } = entry.facts;
    const above = [
      ...(index.bySubject.get(issuer) ?? []),
      ...(authorityKeyIdentifier ? (index.byKeyIdentifier.get(authorityKeyIdentifier) ?? []) : []),
    ];
    for (const issuing of above) {
      if (reached.has(issuing)) continue;
      reached.add(issuing);
      next.push(issuing);
    }
  }
  return reached;
}

const unreadCriteriaByList = new WeakMap<TrustListRecord, string | null>();

/**
 * Where `list` holds criteria this version can't read, in any record of any service, marked
 * critical or not: a criterion of a kind it doesn't know, or a key usage bit by a name it doesn't
 * know. Null when it holds none. Such a list answers nothing about qualified status: the EU's
 * reference implementation can't load it at all, so no answer from it here may be more qualified
 * than `unknown`.
 */
function unreadCriteria(list: TrustListRecord): string | null {
  if (unreadCriteriaByList.has(list)) return unreadCriteriaByList.get(list)!;
  let found: string | null = null;
  search: for (const service of list.services) {
    for (const record of service.records) {
      if (record.qualifications.some((qualification) => !readable(qualification.criteria))) {
        found = `the record of ${textIn(record.names)} from ${record.from} holds criteria this version can't read`;
        break search;
      }
    }
  }
  unreadCriteriaByList.set(list, found);
  return found;
}

// ---------------------------------------------------------------------------------------------
// A signer's certificate (clauses 4.4 and 4.5)

async function qualifySigner(
  context: Context,
  clip: string | null,
): Promise<SignerQualificationAnswer> {
  const { request, facts } = context;
  const judgedAt = request.at;
  const issuedAt = facts.notBefore;
  const judged = await certificateAt(context, judgedAt, clip);
  const issued = await certificateAt(context, issuedAt, clip);

  // The procedure runs again at the certificate's start, and the two must agree.
  const combined = {} as Record<QualifiedKind, KindAnswer>;
  for (const kind of KINDS) {
    const [a, b] = [judged.kinds[kind], issued.kinds[kind]];
    combined[kind] = a.status === b.status ? a : { status: 'unknown', problem: 'times-disagree' };
  }

  const kind: QualifiedKind | null =
    combined.signatures.status === 'qualified'
      ? 'signatures'
      : combined.seals.status === 'qualified'
        ? 'seals'
        : null;
  let problem: QualificationProblem | null = null;
  let device: QualifiedStatus | null = null;
  if (kind) {
    const decided = deviceAt(context, judged.matches, judgedAt, kind);
    device = decided.status;
    problem = decided.problem;
  } else {
    problem =
      combined.signatures.status === 'unknown'
        ? combined.signatures.problem
        : combined.seals.status === 'unknown'
          ? combined.seals.problem
          : combined.signatures.problem;
  }
  const services = sourcesOf(context, [...judged.matches, ...issued.matches]);
  if (services.length > 0) checkProviderName(context, judged.matches, facts.issuerOrganization);
  // A certificate states one kind (EN 319 412-5, 4.2.3).
  if (facts.typeCount > 1) context.warnings.add('several-types');

  const forAt = (at: string, kinds: Record<QualifiedKind, KindAnswer>): QualifiedFor => ({
    at,
    forSignatures: kinds.signatures.status,
    forSeals: kinds.seals.status,
    forWebsites: kinds.websites.status,
  });
  return {
    use: 'signatures',
    certificate: {
      forSignatures: combined.signatures.status,
      forSeals: combined.seals.status,
      forWebsites: combined.websites.status,
      whenJudged: forAt(judgedAt, judged.kinds),
      whenIssued: forAt(issuedAt, issued.kinds),
      services,
    },
    device,
    problem,
    warnings: [...context.warnings],
    gaps: [...context.gaps.values()],
  };
}

/** The three answers at one time (clause 4.4), with the services they came from. */
async function certificateAt(
  context: Context,
  at: string,
  clip: string | null,
): Promise<{ kinds: Record<QualifiedKind, KindAnswer>; matches: Match[] }> {
  const all = (status: QualifiedStatus, problem: QualificationProblem) => {
    const answer: KindAnswer = { status, problem };
    return { signatures: answer, seals: answer, websites: answer };
  };
  // A list kept past its next update says nothing from then on.
  if (clip !== null && at >= clip)
    return { kinds: all('unknown', 'source-out-of-date'), matches: [] };
  const found = await matchesAt(context, at, QUALIFIED_CERTIFICATES);
  if (found.problem) return { kinds: all('unknown', found.problem), matches: found.matches };
  const { matches } = found;
  if (matches.length === 0) return { kinds: all('not-qualified', 'not-listed'), matches };

  const kinds = {} as Record<QualifiedKind, KindAnswer>;
  const directive =
    at < REGULATION_APPLIES_FROM || context.facts.notBefore < REGULATION_APPLIES_FROM;
  for (const kind of KINDS) {
    kinds[kind] = directive
      ? underDirective(context, matches, at, kind)
      : underRegulation(context, matches, kind);
  }
  // Table 4: one kind at most, and a kind that can't be told beside one that can is a warning.
  const qualified = KINDS.filter((kind) => kinds[kind].status === 'qualified');
  if (qualified.length > 1) {
    for (const kind of qualified) kinds[kind] = { status: 'unknown', problem: 'kinds-conflict' };
  } else if (qualified.length === 1 && KINDS.some((kind) => kinds[kind].status === 'unknown')) {
    context.warnings.add('kind-unknown');
  }
  return { kinds, matches };
}

/** One kind under the Regulation (clause 4.4.4, its three checks and Tables 1 to 3). */
function underRegulation(context: Context, matches: Match[], kind: QualifiedKind): KindAnswer {
  const records = matches.filter((match) => match.record.additionalInformation.includes(FOR[kind]));
  if (records.length === 0) return { status: 'not-qualified', problem: 'not-granted' };
  const status = oneStatus(context, records);
  if (status === null) return { status: 'unknown', problem: 'list-inconsistent' };
  if (status === WITHDRAWN) return { status: 'not-qualified', problem: 'not-granted' };
  if (status !== GRANTED) return { status: 'unknown', problem: 'list-inconsistent' };
  const qualifiers = applying(context, records);
  if (qualifiers === null) return { status: 'unknown', problem: 'list-not-understood' };
  if (contradicts(kind, qualifiers)) return { status: 'unknown', problem: 'list-inconsistent' };
  return tablesOneToThree(context.facts, kind, qualifiers);
}

/**
 * The qualifiers no record may give together with a check of `kind`: a type of another kind,
 * `NotQualified` with `QCStatement`, and, for signatures, `QCForLegalPerson`.
 */
function contradicts(kind: QualifiedKind, qualifiers: ReadonlySet<Qualifier>): boolean {
  if (qualifiers.has('NotQualified') && qualifiers.has('QCStatement')) return true;
  if (kind === 'signatures' && qualifiers.has('QCForLegalPerson')) return true;
  return KINDS.some((other) => other !== kind && qualifiers.has(TYPE_QUALIFIER[other]));
}

/**
 * Tables 1 to 3 as one rule. Qualified at all: `NotQualified` says no, then `QCStatement` says
 * yes, then the certificate's `QcCompliance` decides. Its kinds: the record's type qualifier for
 * this kind, then the certificate's `QcType`, which is signatures when it states `QcCompliance`
 * and no type. A certificate qualified for this kind and no other is qualified for it; with no
 * kind, several, or one this version can't read, it can't be told.
 */
function tablesOneToThree(
  facts: QualifiedFacts,
  kind: QualifiedKind,
  qualifiers: ReadonlySet<Qualifier>,
): KindAnswer {
  const qualified = qualifiers.has('NotQualified')
    ? false
    : qualifiers.has('QCStatement') || facts.compliance;
  if (!qualified) return { status: 'not-qualified', problem: 'not-a-qualified-certificate' };
  const typed = qualifiers.has(TYPE_QUALIFIER[kind]);
  // A type this version can't read could be any kind, unless the record names this one.
  if (!typed && facts.typeCount > facts.types.length) {
    return { status: 'unknown', problem: 'certificate-inconsistent' };
  }
  const types: readonly QualifiedKind[] = typed
    ? [kind]
    : facts.typeCount > 0
      ? facts.types
      : facts.compliance
        ? ['signatures']
        : [];
  if (types.length === 0) return { status: 'unknown', problem: 'certificate-inconsistent' };
  if (!types.includes(kind)) {
    return { status: 'not-qualified', problem: 'not-a-qualified-certificate' };
  }
  return types.length === 1
    ? { status: 'qualified', problem: null }
    : { status: 'unknown', problem: 'certificate-inconsistent' };
}

/**
 * One kind under the Directive (clause 4.4.4, PRO-4.4.4-33 and Table 5): only signatures, for a
 * certificate issued or judged before the Regulation applied.
 */
function underDirective(
  context: Context,
  matches: Match[],
  at: string,
  kind: QualifiedKind,
): KindAnswer {
  if (kind !== 'signatures') {
    return { status: 'not-qualified', problem: 'not-a-qualified-certificate' };
  }
  const status = oneStatus(context, matches);
  if (status === null) return { status: 'unknown', problem: 'list-inconsistent' };
  if (at < REGULATION_APPLIES_FROM) {
    if (ENDED.has(status)) return { status: 'not-qualified', problem: 'not-granted' };
  } else {
    // Judged under the Regulation, a certificate issued before it needs a record for signatures.
    const forSignatures = matches.some((match) =>
      match.record.additionalInformation.includes(FOR_SIGNATURES),
    );
    if (!forSignatures || status === WITHDRAWN) {
      return { status: 'not-qualified', problem: 'not-granted' };
    }
  }
  const qualifiers = applying(context, matches);
  if (qualifiers === null) return { status: 'unknown', problem: 'list-not-understood' };
  if (
    qualifiers.has('QCForESeal') ||
    qualifiers.has('QCForWSA') ||
    (qualifiers.has('NotQualified') && qualifiers.has('QCStatement'))
  ) {
    return { status: 'unknown', problem: 'list-inconsistent' };
  }
  const { facts } = context;
  const qualified = qualifiers.has('NotQualified')
    ? false
    : qualifiers.has('QCStatement') ||
      facts.compliance ||
      facts.policies.includes(QCP) ||
      facts.policies.includes(QCP_PLUS);
  return qualified
    ? { status: 'qualified', problem: null }
    : { status: 'not-qualified', problem: 'not-a-qualified-certificate' };
}

/**
 * Whether the key was in a qualified device at `at` (clause 4.5): before the Regulation, by the
 * Directive's qualifiers and Table 6; after, by the Regulation's and Table 7. The certificate's
 * `QcSSCD` decides where the record says nothing, and before the Regulation its policy QCP+ too.
 */
function deviceAt(context: Context, matches: Match[], at: string, kind: QualifiedKind): KindAnswer {
  const { facts } = context;
  if (at < REGULATION_APPLIES_FROM) {
    const qualifiers = applying(context, matches);
    if (qualifiers === null) return { status: 'unknown', problem: 'list-not-understood' };
    const withDevice = qualifiers.has('QCWithSSCD');
    const without = qualifiers.has('QCNoSSCD');
    const asInCertificate = qualifiers.has('QCSSCDStatusAsInCert');
    if ((withDevice && without) || (asInCertificate && (withDevice || without))) {
      return { status: 'unknown', problem: 'list-inconsistent' };
    }
    if (withDevice) return { status: 'qualified', problem: null };
    if (without) return { status: 'not-qualified', problem: 'device-not-qualified' };
    return facts.qscd || facts.policies.includes(QCP_PLUS)
      ? { status: 'qualified', problem: null }
      : { status: 'not-qualified', problem: 'device-not-qualified' };
  }
  // A certificate the Directive's rules judged counts every record's qualifiers, as there.
  const records =
    facts.notBefore < REGULATION_APPLIES_FROM
      ? matches
      : matches.filter((match) => match.record.additionalInformation.includes(FOR[kind]));
  const qualifiers = applying(context, records);
  if (qualifiers === null) return { status: 'unknown', problem: 'list-not-understood' };
  const has = (qualifier: Qualifier) => qualifiers.has(qualifier);
  const withDevice = has('QCWithQSCD');
  const without = has('QCNoQSCD');
  const onBehalf = has('QCQSCDManagedOnBehalf');
  const asInCertificate = has('QCQSCDStatusAsInCert');
  if (
    (has('QCWithSSCD') && !withDevice) ||
    (has('QCNoSSCD') && !without) ||
    (withDevice && without) ||
    (onBehalf && without) ||
    (asInCertificate && (withDevice || without || onBehalf))
  ) {
    return { status: 'unknown', problem: 'list-inconsistent' };
  }
  if (withDevice || onBehalf) return { status: 'qualified', problem: null };
  if (without) return { status: 'not-qualified', problem: 'device-not-qualified' };
  return facts.qscd
    ? { status: 'qualified', problem: null }
    : { status: 'not-qualified', problem: 'device-not-qualified' };
}

// ---------------------------------------------------------------------------------------------
// A timestamp authority (clauses 4.6 and 4.7)

async function qualifyAuthority(
  context: Context,
  clip: string | null,
): Promise<AuthorityQualificationAnswer> {
  const { request, facts } = context;
  const stampedAt = request.stampedAt ?? request.at;
  const judged = await authorityAt(context, request.at, clip);
  const stamped = await authorityAt(context, stampedAt, clip);
  const agree = judged.answer.status === stamped.answer.status;
  const authority = agree ? judged.answer.status : 'unknown';
  const problem =
    authority === 'qualified' ? null : agree ? judged.answer.problem : 'times-disagree';
  const services = sourcesOf(context, [...judged.matches, ...stamped.matches]);
  if (services.length > 0) checkProviderName(context, judged.matches, facts.subjectOrganization);
  return {
    use: 'timestamps',
    authority,
    whenJudged: { at: request.at, authority: judged.answer.status },
    whenStamped: { at: stampedAt, authority: stamped.answer.status },
    services,
    problem,
    warnings: [...context.warnings],
    gaps: [...context.gaps.values()],
  };
}

/** Whether the authority was a granted qualified timestamp service at `at`. */
async function authorityAt(
  context: Context,
  at: string,
  clip: string | null,
): Promise<{ answer: KindAnswer; matches: Match[] }> {
  // The Directive knew no qualified timestamps.
  if (at < REGULATION_APPLIES_FROM) {
    return { answer: { status: 'not-qualified', problem: 'not-granted' }, matches: [] };
  }
  if (clip !== null && at >= clip) {
    return { answer: { status: 'unknown', problem: 'source-out-of-date' }, matches: [] };
  }
  const found = await matchesAt(context, at, QUALIFIED_TIMESTAMPS);
  const { matches } = found;
  if (found.problem) return { answer: { status: 'unknown', problem: found.problem }, matches };
  if (matches.length === 0) {
    return { answer: { status: 'not-qualified', problem: 'not-listed' }, matches };
  }
  const status = oneStatus(context, matches);
  if (status === null)
    return { answer: { status: 'unknown', problem: 'list-inconsistent' }, matches };
  return status === GRANTED
    ? { answer: { status: 'qualified', problem: null }, matches }
    : { answer: { status: 'not-qualified', problem: 'not-granted' }, matches };
}

// ---------------------------------------------------------------------------------------------
// The listed services a certificate matches (clause 4.3)

/**
 * The services of `type` whose record in force at `at` lists a certificate that ends a valid
 * path to the one judged at `at`, or that has its name and key. A list that names them from two
 * providers, or whose history is out of order, can't be read for this; a record this version
 * can't read, or whose criteria name an identifier that is no OID, makes the services undecided,
 * with a gap that names it.
 */
async function matchesAt(
  context: Context,
  at: string,
  type: string,
): Promise<{ matches: Match[]; problem: QualificationProblem | null }> {
  const matches: Match[] = [];
  const seen = new Set<TrustServiceRecord>();
  let disordered = false;
  for (const entry of context.selected) {
    if (seen.has(entry.service)) continue;
    // A history out of order can't say which record was in force (PRO-4.3.4-03A): checked
    // before any record is picked, for every service whose certificate ends the path.
    if (!inOrder(entry.service)) {
      if (context.sameHolder.has(entry) || (await pathHolds(context, entry, at))) {
        disordered = true;
      }
      continue;
    }
    const position = inForce(entry.service, at);
    if (position === null) continue;
    const record = entry.service.records[position]!;
    if (record.type !== type) continue;
    if (!certificatesOf(entry.service, position, context.index).has(entry.base64)) continue;
    if (!context.sameHolder.has(entry) && !(await pathHolds(context, entry, at))) continue;
    seen.add(entry.service);
    matches.push({ entry, record });
  }
  if (disordered) return { matches, problem: 'list-inconsistent' };
  const providers = new Set(matches.map((match) => JSON.stringify(match.entry.service.provider)));
  if (providers.size > 1) return { matches, problem: 'list-inconsistent' };
  let unread = false;
  for (const match of matches) {
    const { record } = match;
    if (record.notUnderstood.length > 0) {
      unread = true;
      addGap(
        context,
        match,
        `the record from ${record.from} carries ${record.notUnderstood.join(', ')}, which this version doesn't read`,
      );
    }
    const identifiers = new Set(
      record.qualifications.flatMap((each) =>
        readable(each.criteria) ? unreadIdentifiers(each.criteria) : [],
      ),
    );
    if (identifiers.size > 0) {
      unread = true;
      const named = [...identifiers].map((identifier) => `"${identifier}"`).join(', ');
      addGap(
        context,
        match,
        `the record from ${record.from} picks certificates by ${named}, which is no identifier this version can read`,
      );
    }
  }
  return { matches, problem: unread ? 'list-not-understood' : null };
}

/**
 * The record of `service` in force at `at`: the current entry from its start, before that the
 * newest history record that had started. Null when none had.
 */
function inForce(service: TrustServiceRecord, at: string): number | null {
  const position = service.records.findIndex((record) => record.from <= at);
  return position === -1 ? null : position;
}

/** Whether a service's records are newest first, each starting before the one after it. */
function inOrder(service: TrustServiceRecord): boolean {
  return service.records.every(
    (record, position) => position === 0 || record.from < service.records[position - 1]!.from,
  );
}

/** Whether a path leads from `entry`'s certificate to the one judged, valid at `at`. */
function pathHolds(context: Context, entry: ListedCertificate, at: string): Promise<boolean> {
  const key = `${entry.base64} ${at}`;
  let holds = context.paths.get(key);
  if (!holds) {
    holds = validateCertificatePath({
      certificate: context.request.certificate,
      anchor: entry.der,
      intermediates: context.intermediates,
      at,
    }).then((path) => path !== null);
    context.paths.set(key, holds);
  }
  return holds;
}

/**
 * The one status `matches` give, or null when they give two. Two services with the same status
 * are a warning: a root and the authority it certified, both listed.
 */
function oneStatus(context: Context, matches: readonly Match[]): string | null {
  const statuses = new Set(matches.map((match) => match.record.status));
  if (statuses.size > 1) return null;
  if (matches.length > 1) context.warnings.add('service-listed-twice');
  return matches[0]!.record.status;
}

/**
 * The qualifiers of `matches` that pick the certificate. Null when one of them is a qualifier
 * this version doesn't know, whatever its extension's mark: it could mean anything, so it leaves
 * the answer undecided, with a gap that names it.
 */
function applying(context: Context, matches: readonly Match[]): Set<Qualifier> | null {
  const qualifiers = new Set<Qualifier>();
  let unknown = false;
  for (const match of matches) {
    for (const qualification of match.record.qualifications) {
      // A list with criteria this version can't read is undecided before it gets here.
      const { criteria } = qualification;
      if (!readable(criteria) || !selects(criteria, context.facts)) continue;
      for (const uri of qualification.qualifiers) {
        const qualifier = QUALIFIER_BY_URI.get(uri);
        if (qualifier) {
          qualifiers.add(qualifier);
          continue;
        }
        unknown = true;
        addGap(
          context,
          match,
          `the record from ${match.record.from} says ${uri} about this certificate, which this version doesn't know; its extension is ${qualification.critical ? '' : 'not '}marked critical`,
        );
      }
    }
  }
  return unknown ? null : qualifiers;
}

function addGap(context: Context, match: Match, detail: string): void {
  const gap: TrustSourceGap = {
    source: serviceSource(
      context.list,
      match.entry.service,
      match.record,
      context.publisherChecked,
    ),
    reason: 'not-understood',
    detail,
  };
  context.gaps.set(JSON.stringify(gap), gap);
}

/**
 * The provider's names against the organization in the certificate's issuer, or in a timestamp
 * authority's own name (PRO-4.4.4-06, PRO-4.6.4-08). A name that differs is a warning and
 * changes no answer: the path from the listed key already ties the certificate to the service.
 */
function checkProviderName(
  context: Context,
  matches: readonly Match[],
  organization: string | null,
): void {
  if (organization === null || matches.length === 0) return;
  const { provider } = matches[0]!.entry.service;
  const names = [...provider.names, ...provider.tradeNames].map((name) => folded(name.value));
  if (!names.includes(folded(organization))) context.warnings.add('provider-name-differs');
}

/** A name with its case and runs of white space folded. */
function folded(name: string): string {
  return name.trim().replace(/\s+/g, ' ').toLowerCase();
}

/** The sources of the services `matches` name, each once. */
function sourcesOf(context: Context, matches: readonly Match[]): TrustSource[] {
  const seen = new Set<TrustServiceRecord>();
  const sources: TrustSource[] = [];
  for (const match of matches) {
    if (seen.has(match.entry.service)) continue;
    seen.add(match.entry.service);
    sources.push(
      serviceSource(context.list, match.entry.service, match.record, context.publisherChecked),
    );
  }
  return sources;
}

// ---------------------------------------------------------------------------------------------
// Answers that need no list

function notListed(request: QualificationRequest, facts: QualifiedFacts): QualificationAnswer {
  if (request.use === 'timestamps') {
    const stampedAt = request.stampedAt ?? request.at;
    return {
      use: 'timestamps',
      authority: 'not-qualified',
      whenJudged: { at: request.at, authority: 'not-qualified' },
      whenStamped: { at: stampedAt, authority: 'not-qualified' },
      services: [],
      problem: 'not-listed',
      warnings: [],
      gaps: [],
    };
  }
  const none = (at: string): QualifiedFor => ({
    at,
    forSignatures: 'not-qualified',
    forSeals: 'not-qualified',
    forWebsites: 'not-qualified',
  });
  return {
    use: 'signatures',
    certificate: {
      forSignatures: 'not-qualified',
      forSeals: 'not-qualified',
      forWebsites: 'not-qualified',
      whenJudged: none(request.at),
      whenIssued: none(facts.notBefore),
      services: [],
    },
    device: null,
    problem: 'not-listed',
    warnings: [],
    gaps: [],
  };
}

function undecided(
  request: QualificationRequest,
  problem: QualificationProblem,
  gaps: TrustSourceGap[],
  issuedAt: string | null,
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
  const none = (at: string): QualifiedFor => ({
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
      whenJudged: none(request.at),
      whenIssued: none(issuedAt ?? request.at),
      services: [],
    },
    device: null,
    problem,
    warnings: [],
    gaps,
  };
}
