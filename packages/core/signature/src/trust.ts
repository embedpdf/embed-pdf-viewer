import * as pkijs from 'pkijs';

import { bytesEqual, ensureEngine, toHex } from './cms/engine';
import { OID } from './cms/oids';
import { certDer, certificateFromDer, parseCmsInternal, type ParsedCmsInternal } from './cms/parse';
import { certificateCommonName } from './signers/self-signed';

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
   * DER of the certificate whose issuer was not found among the certificates offered, when
   * that is why the path is not trusted.
   */
  withoutIssuer?: Uint8Array;
}

/**
 * Build and validate the certificate path from the CMS's signer to one
 * of the port's anchors at `at`. No port, or a port with no anchors, is
 * `unknown`: nothing was checked, and nothing was refused.
 */
export async function validateChain(
  cms: Uint8Array | ParsedCmsInternal,
  trust: TrustPort | null,
  at: ValidationTime = { kind: 'now' },
): Promise<TrustVerdict> {
  return validateChainAmong(cms, trust, at, []);
}

/**
 * {@link validateChain}, with more certificates a path may pass through: those a document's
 * validation data holds, so a path can be built from the file when the CMS leaves an issuer
 * out. They are candidates and nothing more: a path still has to end at an anchor.
 */
export async function validateChainAmong(
  cms: Uint8Array | ParsedCmsInternal,
  trust: TrustPort | null,
  at: ValidationTime,
  known: readonly pkijs.Certificate[],
): Promise<TrustVerdict> {
  if (!trust) return { status: 'unknown', reason: 'no trust anchors configured' };
  const anchors = await trust.anchors();
  if (anchors.length === 0) return { status: 'unknown', reason: 'no trust anchors configured' };
  ensureEngine();
  let internal: ParsedCmsInternal;
  try {
    internal = cms instanceof Uint8Array ? parseCmsInternal(cms) : cms;
  } catch (error) {
    return { status: 'untrusted', reason: (error as Error).message };
  }
  return validatePath({
    target: internal.signerCertificate,
    candidates: [...internal.certificates, ...known],
    anchors,
    at: timeOf(at),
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
 * for timestamping can't also be a certificate authority.
 */
export async function validateTimestampAuthority(input: {
  /** The token with its authority's certificate. */
  token: ParsedCmsInternal;
  /** Certificates of the signature the token sits in: an issuer may be among them. */
  certificates?: pkijs.Certificate[];
  trust: TrustPort | null;
  at?: ValidationTime;
  /** The time the token asserts. */
  genTime: Date;
}): Promise<TrustVerdict> {
  const { token, trust, genTime } = input;
  if (!trust) return { status: 'unknown', reason: 'no trust anchors configured' };
  const anchors = trust.timestampAnchors ? await trust.timestampAnchors() : await trust.anchors();
  if (anchors.length === 0) {
    return {
      status: 'unknown',
      reason: trust.timestampAnchors
        ? 'no timestamp anchors configured'
        : 'no trust anchors configured',
    };
  }
  ensureEngine();
  const authority = token.signerCertificate;
  const purpose = timestampingPurposeProblem(authority);
  if (purpose) return { status: 'untrusted', reason: purpose };
  if (!validAt(authority, genTime)) {
    return {
      status: 'untrusted',
      reason: "the token is dated outside its authority certificate's validity",
    };
  }
  const at = timeOf(input.at ?? { kind: 'now' });
  const authorityDer = certDer(authority);
  if (anchors.some((anchor) => bytesEqual(anchor, authorityDer))) {
    return validAt(authority, at)
      ? { status: 'trusted', path: [authorityDer] }
      : {
          status: 'untrusted',
          reason: "the authority's certificate is not valid at the time it is judged",
        };
  }
  return validatePath({
    target: authority,
    candidates: [...token.certificates, ...(input.certificates ?? [])],
    anchors,
    at,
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

/**
 * Does a path lead from `target` to one of `anchors`, valid at `at`? The path validated is the
 * target's own. PKI.js validates the last certificate it is handed, and drops a certificate it
 * is handed twice, so the target goes last and alone, and the path that comes back must begin
 * with it: another certificate in the same CMS reaching an anchor proves nothing about the one
 * that signed.
 */
async function validatePath(input: {
  target: pkijs.Certificate;
  /** Certificates a path may pass through; the target itself may be among them. */
  candidates: pkijs.Certificate[];
  anchors: Uint8Array[];
  at: Date;
}): Promise<TrustVerdict> {
  const { target, at } = input;
  const targetDer = certDer(target);
  const isTarget = (der: Uint8Array) => bytesEqual(der, targetDer);
  // A certificate may be offered twice, by the CMS and by the document's validation data.
  const offered = new Map<string, pkijs.Certificate>();
  for (const candidate of input.candidates) {
    const der = certDer(candidate);
    const key = toHex(der);
    if (!isTarget(der) && !offered.has(key)) offered.set(key, candidate);
  }
  const others = [...offered.values()];
  const targetIsAnchor = input.anchors.some(isTarget);
  try {
    const otherAnchors = input.anchors
      .filter((anchor) => !isTarget(anchor))
      .map(certificateFromDer);
    // A target that is itself an anchor is handed over as the last trusted certificate too: its
    // second copy is the one dropped, which leaves the first one last.
    const trustedCerts = targetIsAnchor ? [...otherAnchors, target] : otherAnchors;
    const chainEngine = new pkijs.CertificateChainValidationEngine({
      certs: targetIsAnchor ? [target] : [...others, target],
      trustedCerts,
      checkDate: at,
      findIssuer: issuersTowardAnchors(target),
    });
    const result = await chainEngine.verify();
    if (!result.result) {
      const orphan = firstWithoutIssuer(target, trustedCerts, others);
      return {
        status: 'untrusted',
        reason: orphan
          ? `no certificate was found that issued "${nameOf(orphan)}"`
          : result.resultMessage || `chain validation code ${result.resultCode}`,
        ...(orphan ? { withoutIssuer: certDer(orphan) } : {}),
      };
    }
    const path = result.certificatePath ?? [];
    if (path.length === 0 || !isTarget(certDer(path[0]!))) {
      return {
        status: 'untrusted',
        reason: 'the validated path does not begin with the certificate that signed',
      };
    }
    return { status: 'trusted', path: path.map(certDer) };
  } catch (error) {
    return { status: 'untrusted', reason: (error as Error).message };
  }
}

/**
 * A PKI.js `findIssuer` that answers, for each certificate, only with the issuers one step closer
 * to an anchor. PKI.js gives up on the whole search when any issuer it tries has no issuer of its
 * own, so a cross-signed copy of an anchor, whose other issuer is not offered, would hide the path
 * through the anchor itself. Each step getting closer also keeps the search out of loops between
 * certificates that issued each other.
 */
function issuersTowardAnchors(target: pkijs.Certificate): pkijs.FindIssuerCallback {
  let graph: Promise<IssuerGraph> | undefined;
  return async (certificate, engine, crypto) => {
    graph ??= issuerGraph(target, engine, crypto);
    const { issuers, steps } = await graph;
    const own = steps.get(certificate);
    if (own === undefined) return [];
    return (issuers.get(certificate) ?? []).filter((issuer) => steps.get(issuer) === own - 1);
  };
}

interface IssuerGraph {
  /** The verified issuers of each certificate reached from the target, itself left out. */
  issuers: Map<pkijs.Certificate, pkijs.Certificate[]>;
  /** How many issuers up the closest anchor is, for each certificate that leads to one. */
  steps: Map<pkijs.Certificate, number>;
}

/**
 * Every certificate reachable up from `target` among those `engine` holds, with how far each is
 * from an anchor. PKI.js's own lookup verifies each issuer's signature, so it runs once per
 * certificate.
 */
async function issuerGraph(
  target: pkijs.Certificate,
  engine: pkijs.CertificateChainValidationEngine,
  crypto: pkijs.ICryptoEngine | undefined,
): Promise<IssuerGraph> {
  const isAnchor = (certificate: pkijs.Certificate) =>
    engine.trustedCerts.some((anchor) => bytesEqual(anchor.tbsView, certificate.tbsView));
  const issuers = new Map<pkijs.Certificate, pkijs.Certificate[]>();
  const pending = [target];
  while (pending.length > 0) {
    const certificate = pending.pop()!;
    if (issuers.has(certificate)) continue;
    const found = isAnchor(certificate)
      ? []
      : await engine.defaultFindIssuer(certificate, engine, crypto);
    const up = found.filter((issuer) => !bytesEqual(issuer.tbsView, certificate.tbsView));
    issuers.set(certificate, up);
    pending.push(...up);
  }
  const steps = new Map<pkijs.Certificate, number>();
  let reached = [...issuers.keys()].filter(isAnchor);
  for (let step = 0; reached.length > 0; step++) {
    for (const certificate of reached) steps.set(certificate, step);
    reached = [...issuers]
      .filter(
        ([certificate, up]) => !steps.has(certificate) && up.some((issuer) => steps.has(issuer)),
      )
      .map(([certificate]) => certificate);
  }
  return { issuers, steps };
}

/**
 * The first certificate on the way up from `target` whose issuer is not offered, or null when the
 * way ends at an anchor or at a certificate that issued itself. Anchors are looked in first: a
 * cross-signed copy of an anchor has the anchor's name, and its own issuer is often not offered.
 */
function firstWithoutIssuer(
  target: pkijs.Certificate,
  anchors: pkijs.Certificate[],
  others: pkijs.Certificate[],
): pkijs.Certificate | null {
  const pool = [...anchors, ...others];
  const visited = new Set<pkijs.Certificate>();
  let current = target;
  while (!visited.has(current)) {
    visited.add(current);
    if (anchors.includes(current) || current.issuer.isEqual(current.subject)) return null;
    const issuer = pool.find((candidate) => candidate.subject.isEqual(current.issuer));
    if (!issuer) return current;
    current = issuer;
  }
  return null;
}

function nameOf(certificate: pkijs.Certificate): string {
  return certificateCommonName(certDer(certificate)) ?? 'a certificate without a common name';
}
