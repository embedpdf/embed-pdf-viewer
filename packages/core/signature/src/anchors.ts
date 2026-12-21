/**
 * Whom an application trusts, and for what. An anchor is one statement: a certificate, what it
 * may vouch for, where the statement comes from, and within which limits. A port answers with
 * anchors; a port that knows only bare certificates is read as anchors here, and the code that
 * judges a path checks every anchor's use and limits itself, whatever the port filtered.
 */
import { EngineError, EngineErrorCode } from '@embedpdf/engine-core/runtime';

import { ensureEngine } from './cms/engine';
import { certificateFromDer } from './cms/parse';
import {
  agreedQualification,
  failedQualification,
  isQualificationAnswer,
  type QualificationAnswer,
  type QualificationRequest,
} from './qualification';
import { holderNameOf } from './signers/self-signed';
import type { TrustPort } from './trust';

/**
 * What an anchor may vouch for: who signed, who certified a document, or what time it was. A
 * document's certification is judged with `certification` and nothing else: a certifier vouches
 * for every change the document allows after it, which is more than a signature says.
 */
export type TrustUse = 'signatures' | 'certification' | 'timestamps';

/** What a source that is a list says about the list it came from. */
export interface FromAList {
  /** Whether this code checked the publisher's signature on the list itself. */
  publisherChecked: boolean;
  /** When the list was issued (ISO 8601). */
  issuedAt: string;
  /** When it was last fetched and found current (ISO 8601). */
  refreshedAt: string;
}

/**
 * Where an anchor comes from, for a verdict and for a viewer. The code that judges a path never
 * reads it. Every kind has a `name` that can be shown without knowing the kind, and a kind this
 * version doesn't know reads as `other`.
 *
 * - `app`: the application's own certificates.
 * - `eu-trusted-list`: a service on the trusted list of a member state of the European Union:
 *   the `country` (two letters), the `provider`, the `service` and its `serviceType` (a URI).
 * - `adobe-approved`: Adobe's Approved Trust List.
 * - `adobe-eu`: Adobe's copy of the European Union's lists, with the `country` when the entry
 *   names one.
 * - `trust-list`: a whole list, when what is said is about the list rather than an entry on it,
 *   such as a list that didn't load or has run out: the `list` is its name, as the package that
 *   reads it names it (`eu/DE`, `eu/list-of-lists`).
 * - `other`: any other source.
 */
export type TrustSource =
  | { kind: 'app'; name: string }
  | ({
      kind: 'eu-trusted-list';
      name: string;
      country: string;
      provider: string;
      service: string;
      serviceType: string;
    } & FromAList)
  | ({ kind: 'adobe-approved'; name: string } & FromAList)
  | ({ kind: 'adobe-eu'; name: string; country: string | null } & FromAList)
  | { kind: 'trust-list'; name: string; list: string }
  | { kind: 'other'; name: string };

/** A certificate trusted to end a path: for what, from where, and within which limits. */
export interface TrustAnchor {
  /** The certificate (DER). */
  certificate: Uint8Array;
  /** What it may vouch for. */
  uses: readonly TrustUse[];
  /** Where it comes from, for the verdict and for a viewer. */
  source: TrustSource;
  /** Only these certificates may have signed under it (DER, byte for byte). Absent: any. */
  signers?: readonly Uint8Array[];
  /** Only certificates issued under one of these policies (OIDs) count. Absent: any. */
  policies?: readonly string[];
  /**
   * Which certificates must name one of `policies`: `'signer'`, the certificate that signed;
   * `'path'` (the default), that one and every certificate between it and the anchor, where
   * "any policy" (`2.5.29.32.0`) also counts. Policy mappings are not followed.
   */
  policiesOn?: 'path' | 'signer';
  /**
   * When it counted (ISO 8601): the time a certificate is judged at must be at or after a
   * `from` and before its `until`. `until: null` has no end. Absent: always.
   */
  periods?: readonly { from: string; until: string | null }[];
}

/**
 * A certificate a source lists without trusting it to end a path, such as an authority a list
 * names below a root it trusts. Every path through a certificate with the same public key is
 * held to its uses and limits, as it is to every anchor it passes. Its fields are an anchor's,
 * read the same way.
 */
export type TrustRestriction = TrustAnchor;

/** What a port is asked, for one signature or one timestamp. */
export interface TrustRequest {
  /** What is being judged. */
  use: TrustUse;
  /** The time it is judged at (ISO 8601). */
  at: string;
  /**
   * How `at` was set. `timestamp`: the time of a timestamp token whose signature checks and
   * whose authority is trusted, or a validation time of the kind `timestamp` that the app
   * passed, which says it checked such a token. `now`: the present, also when a check that
   * judges at the earliest timestamp finds none. The time a document claims is never `at`.
   */
  atKind: 'now' | 'timestamp';
  /**
   * The same object for every request of one check: one `validateSignatures()` call, the
   * answers it asks for included. A port may use it to answer every request of a check from
   * the same version of its sources. It carries nothing to read.
   */
  check: object;
  /** The certificate that signed (DER). */
  certificate: Uint8Array;
  /**
   * Every other certificate at hand (DER): the signature's, the document's own, and any
   * fetched since. A later request for the same signature can hold more.
   */
  candidates: readonly Uint8Array[];
}

/** A port's answer: the anchors that could end the path, and the sources that couldn't answer. */
export interface TrustAnchors {
  anchors: TrustAnchor[];
  missing: TrustSourceGap[];
  /**
   * More certificates a path may pass through (DER), which end none: an authority a source names
   * without trusting it on its own. One that can't be read is left out.
   */
  candidates?: Uint8Array[];
  /**
   * Certificates the source lists with limits, which end no path: a path through any
   * certificate with the same public key is held to them. One that can't be read is a gap. A
   * restriction is no candidate: a certificate a path may also pass through goes in both.
   */
  restrictions?: TrustRestriction[];
}

/**
 * A source that couldn't answer: one that didn't load, has run out, fails the check of who
 * published it, or holds an entry with a restriction this version doesn't know. Read a reason
 * you don't know as `other`.
 */
export interface TrustSourceGap {
  source: TrustSource;
  reason: 'not-loaded' | 'out-of-date' | 'not-authentic' | 'not-understood' | 'other';
  /** What went wrong, in words, for a log. */
  detail: string | null;
}

/**
 * Why a certificate isn't trusted, as a value to branch on. Read a value you don't know as
 * `other`.
 *
 * - `none-configured`: there is no port, or one written with `anchors` (and
 *   `timestampAnchors`) gives no certificate for this. Trust is `unknown`.
 * - `source-unavailable`: nothing vouches, and a source that might have couldn't answer.
 *   Trust is `unknown`.
 * - `source-out-of-date`: the same, and every source that couldn't answer has run out.
 * - `no-path`: the certificate doesn't lead to an anchor.
 * - `outside-dates`: a certificate on the way was outside its dates at the time it is judged.
 * - `outside-limits`: the path falls outside the `uses`, `signers`, `policies` or `periods`
 *   of its anchor or a listed key on the way.
 * - `not-for-signing`: the signer's certificate isn't made for signing documents: its key
 *   usage doesn't allow `digitalSignature` or `nonRepudiation`, or its extended key usage
 *   names no purpose that fits signing a document. Whatever the anchors say.
 * - `not-for-timestamping`: a timestamp authority's certificate isn't made for timestamping
 *   and nothing else.
 * - `other`: anything else, such as a certificate that can't be read.
 */
export type TrustProblem =
  | 'none-configured'
  | 'source-unavailable'
  | 'source-out-of-date'
  | 'no-path'
  | 'outside-dates'
  | 'outside-limits'
  | 'not-for-signing'
  | 'not-for-timestamping'
  | 'other';

/** One entry of {@link trustedCertificates}. */
export interface TrustedCertificate {
  /** The certificate you trust (DER): a root, or a certificate a root issued. */
  certificate: Uint8Array;
  /** What it may vouch for. Absent: all three. */
  uses?: readonly TrustUse[];
  /** Only these certificates may have signed under it (DER, byte for byte). Absent: any. */
  signers?: readonly Uint8Array[];
  /** What a verdict calls this source. Absent: the name in the certificate. */
  name?: string;
}

const EVERY_USE: readonly TrustUse[] = ['signatures', 'certification', 'timestamps'];

/** The name a source of the app's own goes by when nothing names it. */
const UNNAMED = 'a certificate without a name';

/**
 * A port of your own certificates, each with what it may vouch for and for which signers. An
 * entry without `uses` vouches for every use; one without `name` is called by
 * the name in its certificate. Throws `InvalidArg` for an entry whose `certificate` can't be
 * read.
 *
 * Its `anchors()` and `timestampAnchors()` return nothing: code that knows only those would
 * read a certificate trusted for one signer as one trusted for every signer under it.
 */
export function trustedCertificates(entries: readonly TrustedCertificate[]): TrustPort {
  ensureEngine();
  const anchors = entries.map((entry, index): TrustAnchor => {
    let name: string | null;
    try {
      certificateFromDer(entry.certificate);
      name = entry.name ?? holderNameOf(entry.certificate);
    } catch (error) {
      throw new EngineError(
        EngineErrorCode.InvalidArg,
        `trustedCertificates(): entry ${index} holds no certificate that can be read: ${messageOf(error)}`,
        { details: { field: 'certificate', index }, cause: error },
      );
    }
    return {
      certificate: entry.certificate,
      uses: entry.uses ?? EVERY_USE,
      source: { kind: 'app', name: name ?? UNNAMED },
      ...(entry.signers ? { signers: entry.signers } : {}),
    };
  });
  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    trustAnchors: async () => ({ anchors: [...anchors], missing: [] }),
  };
}

/** Only a combination of sources that each lack configuration can pass that fact through. */
const unconfigured = Symbol('unconfigured');
type CombinedAnswer = TrustAnchors & { [unconfigured]?: string };

/**
 * One port for several. With no ports or only unconfigured ports, trust is unknown.
 * Every anchor keeps its own source, uses and limits. The same certificate from two ports
 * is two anchors, and a limit on one never loosens the other. The order decides only which
 * source a verdict names when several vouch. A port that fails is a gap, and the others still
 * answer.
 *
 * It has `qualification` when one of the ports has it. The answers of those ports that agree
 * count once; two that differ decide nothing, so there too the order decides nothing.
 *
 * Its `anchors()` and `timestampAnchors()` return nothing, as {@link trustedCertificates}'s do.
 */
export function combineTrust(...ports: readonly TrustPort[]): TrustPort {
  const qualifying = ports.filter((port) => port.qualification !== undefined);
  return {
    anchors: async () => [],
    timestampAnchors: async () => [],
    ...(qualifying.length > 0
      ? {
          qualification: async (request: QualificationRequest) => {
            const answers = await Promise.all(
              qualifying.map((port) => qualificationFor(port, request)),
            );
            return agreedQualification(
              request,
              answers.filter((answer): answer is QualificationAnswer => answer !== null),
            );
          },
        }
      : {}),
    trustAnchors: async (request): Promise<CombinedAnswer> => {
      const answers = await Promise.all(ports.map((port) => anchorsFor(port, request)));
      if (answers.every((answer) => answer.unconfigured !== null)) {
        return {
          anchors: [],
          missing: [],
          [unconfigured]: answers[0]?.unconfigured ?? 'no trust anchors configured',
        };
      }
      const candidates = answers.flatMap((answer) => answer.candidates ?? []);
      const restrictions = answers.flatMap((answer) => answer.restrictions ?? []);
      return {
        anchors: answers.flatMap((answer) => answer.anchors),
        missing: answers.flatMap((answer) => answer.missing),
        ...(candidates.length > 0 ? { candidates } : {}),
        ...(restrictions.length > 0 ? { restrictions } : {}),
      };
    },
  };
}

/** What a port answered for one request, read the same way whatever kind of port it is. */
export interface PortAnswer extends TrustAnchors {
  /**
   * Why nothing is configured, in words, when the port is of the older kind and gave no
   * certificate for this: such a port has said nothing. Null otherwise.
   */
  unconfigured: string | null;
}

/**
 * Ask `trust` for the anchors that could end a path. `trustAnchors()` when the port has it;
 * otherwise `anchors()`, or `timestampAnchors()` for a timestamp when the port has it, each
 * certificate an anchor of the app's own. A port that throws or rejects is a gap, named after
 * the member that failed. It never rejects.
 */
export async function anchorsFor(trust: TrustPort, request: TrustRequest): Promise<PortAnswer> {
  if (trust.trustAnchors) {
    try {
      const answer: CombinedAnswer = await trust.trustAnchors(request);
      return {
        anchors: answer?.anchors ?? [],
        missing: answer?.missing ?? [],
        ...(answer?.candidates?.length ? { candidates: answer.candidates } : {}),
        ...(answer?.restrictions?.length ? { restrictions: answer.restrictions } : {}),
        unconfigured: answer?.[unconfigured] ?? null,
      };
    } catch (error) {
      return failed('trustAnchors()', error);
    }
  }
  return certificateAnchorsFor(trust, request.use);
}

/**
 * Ask `trust` what the EU's lists make of a certificate. Null when the port has no
 * `qualification`. A port that throws or rejects, answers for the other use, or answers with
 * something that isn't an answer, decides nothing and is a gap. It never rejects.
 */
export async function qualificationFor(
  trust: TrustPort,
  request: QualificationRequest,
): Promise<QualificationAnswer | null> {
  if (!trust.qualification) return null;
  try {
    const answer = await trust.qualification(request);
    if (answer?.use !== request.use) {
      return failedQualification(request, `qualification() answered for ${String(answer?.use)}`);
    }
    if (!isQualificationAnswer(answer, request.use)) {
      return failedQualification(
        request,
        'qualification() returned a malformed or inconsistent answer',
      );
    }
    return answer;
  } catch (error) {
    return failedQualification(request, messageOf(error));
  }
}

/** A bare list can be requested even when there is no readable signer certificate. */
export async function certificateAnchorsFor(trust: TrustPort, use: TrustUse): Promise<PortAnswer> {
  const separate = use === 'timestamps' && trust.timestampAnchors !== undefined;
  const member = separate ? 'timestampAnchors()' : 'anchors()';
  // A port with timestamp anchors of their own keeps its two lists apart.
  const uses: readonly TrustUse[] = trust.timestampAnchors ? [use] : EVERY_USE;
  let certificates: Uint8Array[];
  try {
    certificates = separate ? await trust.timestampAnchors!() : await trust.anchors();
  } catch (error) {
    return failed(member, error);
  }
  if (certificates.length === 0) {
    return {
      anchors: [],
      missing: [],
      unconfigured: separate ? 'no timestamp anchors configured' : 'no trust anchors configured',
    };
  }
  return {
    anchors: certificates.map((certificate) => ({
      certificate,
      uses,
      source: { kind: 'app', name: nameOrUnnamed(certificate) },
    })),
    missing: [],
    unconfigured: null,
  };
}

/** A port member that threw: a gap of the app's own source, named after the member. */
function failed(member: string, error: unknown): PortAnswer {
  return {
    anchors: [],
    missing: [
      { source: { kind: 'app', name: member }, reason: 'not-loaded', detail: messageOf(error) },
    ],
    unconfigured: null,
  };
}

/** The name in a certificate, or words that say it has none or can't be read. */
function nameOrUnnamed(certificate: Uint8Array): string {
  try {
    return holderNameOf(certificate) ?? UNNAMED;
  } catch {
    return UNNAMED;
  }
}

function messageOf(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}
