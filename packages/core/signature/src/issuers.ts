/**
 * Who issued whom among the certificates a file offers, found through an index and checked
 * once each, within limits. A file decides how many certificates it carries and how they name
 * each other, so every search here has a bound, and reaching one is said, never passed over.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import { toHex } from './cms/engine';
import { OID } from './cms/oids';
import { certDer } from './cms/parse';
import { certificateCommonName } from './signers/self-signed';

/**
 * The most certificates a file may offer for one certificate's path: what its signature
 * carries, what the document's validation data holds, and any fetched since. Real signed files
 * offer a handful. Past it, no path is searched and the trust is unknown.
 */
export const MAX_OFFERED_CERTIFICATES = 1000;

/**
 * The most certificates a file may offer as one certificate's issuer, by the issuer's name or
 * its key identifier: a certificate authority renewed or cross-signed a few times gives a few.
 * Anchors the trust port gives don't count. Past it, no path is searched and the trust is
 * unknown.
 */
export const MAX_ISSUER_CANDIDATES = 50;

/**
 * The most checks, in one validation, of whether a certificate's signature holds under another
 * certificate's key. Each check is made once, however often it is asked, and real signed files
 * need a few. Past it, no path is searched any further and the trust is unknown.
 */
export const MAX_SIGNATURE_CHECKS = 1000;

/** A limit above was reached: nothing more is searched, and the reason says which. */
export class SearchLimitReached extends Error {}

/**
 * Whether one certificate's signature holds under another's key, each pair checked once for a
 * whole validation, within {@link MAX_SIGNATURE_CHECKS}. A check depends only on the certificate
 * and the issuer's key, so certificates that share a key share their checks.
 */
export class SignatureChecks {
  private readonly results = new Map<string, Promise<boolean>>();
  private made = 0;

  /**
   * Does `issuer`'s key verify `certificate`'s signature? Throws {@link SearchLimitReached} when
   * this is a new check and the limit is spent.
   */
  signedBy(certificate: pkijs.Certificate, issuer: pkijs.Certificate): Promise<boolean> {
    const key = `${derKey(certificate)}:${keyOf(issuer)}`;
    let result = this.results.get(key);
    if (!result) {
      if (this.made >= MAX_SIGNATURE_CHECKS) {
        throw new SearchLimitReached(
          `more than ${MAX_SIGNATURE_CHECKS} certificate signatures would have to be checked: too many to check`,
        );
      }
      this.made++;
      result = certificate.verify(issuer).catch(() => false);
      this.results.set(key, result);
    }
    return result;
  }
}

/**
 * The certificates a search may look through, in the order offered, found by name and by key
 * identifier.
 */
export class OfferedCertificates {
  private readonly position = new Map<pkijs.Certificate, number>();
  private readonly bySubject = new Map<string, pkijs.Certificate[]>();
  private readonly byKeyIdentifier = new Map<string, pkijs.Certificate[]>();

  constructor(
    readonly certificates: readonly pkijs.Certificate[],
    /** Those the trust port gave rather than the file. */
    private readonly anchors: ReadonlySet<pkijs.Certificate> = new Set(),
  ) {
    certificates.forEach((certificate, index) => {
      if (this.position.has(certificate)) return;
      this.position.set(certificate, index);
      push(this.bySubject, nameKey(certificate.subject), certificate);
      const identifier = keyIdentifierOf(certificate);
      if (identifier !== null) push(this.byKeyIdentifier, identifier, certificate);
    });
  }

  /** The certificates whose subject is `name`, in the order offered. */
  named(name: pkijs.RelativeDistinguishedNames): readonly pkijs.Certificate[] {
    return this.bySubject.get(nameKey(name)) ?? [];
  }

  /** `certificate`, and every offered certificate reached up from it by issuer name. */
  reachedFrom(certificate: pkijs.Certificate): Set<pkijs.Certificate> {
    const reached = new Set([certificate]);
    const looked = new Set<string>();
    for (const current of reached) {
      const name = nameKey(current.issuer);
      if (looked.has(name)) continue;
      looked.add(name);
      for (const other of this.bySubject.get(name) ?? []) reached.add(other);
    }
    return reached;
  }

  /**
   * The certificates that could have issued `certificate`, in the order offered, before any
   * signature is checked. When it names its issuer's key identifier, a certificate that states
   * its own is one when the two agree, whatever its name, and one that states none is one when
   * its subject is the issuer's name. When it names its issuer only by that issuer's own issuer
   * and serial number, none is. Otherwise, one is when its subject is the issuer's name. Throws
   * {@link SearchLimitReached} when the file offers more than {@link MAX_ISSUER_CANDIDATES}.
   */
  couldHaveIssued(certificate: pkijs.Certificate): readonly pkijs.Certificate[] {
    const authority = authorityOf(certificate);
    if (authority === 'issuer-and-serial') return [];
    const byName = this.named(certificate.issuer).filter(
      (candidate) => authority === null || keyIdentifierOf(candidate) === null,
    );
    if (authority === null) return this.withinLimit(certificate, byName);
    const byKey = this.byKeyIdentifier.get(authority) ?? [];
    const candidates = [...new Set([...byName, ...byKey])].sort(
      (a, b) => this.position.get(a)! - this.position.get(b)!,
    );
    return this.withinLimit(certificate, candidates);
  }

  /**
   * The certificates named as `certificate`'s issuer, in the order offered. Throws
   * {@link SearchLimitReached} when the file offers more than {@link MAX_ISSUER_CANDIDATES}.
   */
  namedAsIssuerOf(certificate: pkijs.Certificate): readonly pkijs.Certificate[] {
    return this.withinLimit(certificate, this.named(certificate.issuer));
  }

  private withinLimit(
    certificate: pkijs.Certificate,
    candidates: readonly pkijs.Certificate[],
  ): readonly pkijs.Certificate[] {
    const fromFile = candidates.filter((candidate) => !this.anchors.has(candidate));
    if (fromFile.length > MAX_ISSUER_CANDIDATES) {
      throw new SearchLimitReached(
        `more than ${MAX_ISSUER_CANDIDATES} certificates could have issued "${nameOf(certificate)}": too many to check`,
      );
    }
    return candidates;
  }
}

/**
 * The verified issuers of every certificate reached up from a target, each in the order
 * offered. A certificate that signed itself has none. Built once per target, whatever anchors
 * its paths may end at.
 */
export class IssuerGraph {
  /** The certificates each one issued, the inverse of `issuers`. */
  private readonly issued = new Map<pkijs.Certificate, pkijs.Certificate[]>();

  private constructor(
    readonly issuers: ReadonlyMap<pkijs.Certificate, readonly pkijs.Certificate[]>,
  ) {
    for (const [certificate, up] of issuers) {
      for (const issuer of up) push(this.issued, issuer, certificate);
    }
  }

  /**
   * Every certificate reachable up from `target` among `offered`. Throws
   * {@link SearchLimitReached} when a certificate has more than {@link MAX_ISSUER_CANDIDATES}
   * that could have issued it, or when the checks' limit is spent.
   */
  static async of(
    target: pkijs.Certificate,
    offered: OfferedCertificates,
    checks: SignatureChecks,
  ): Promise<IssuerGraph> {
    const issuers = new Map<pkijs.Certificate, pkijs.Certificate[]>();
    const pending = [target];
    while (pending.length > 0) {
      const certificate = pending.pop()!;
      if (issuers.has(certificate)) continue;
      if (await signedItself(certificate, checks)) {
        issuers.set(certificate, []);
        continue;
      }
      const up: pkijs.Certificate[] = [];
      for (const candidate of offered.couldHaveIssued(certificate)) {
        if (sameTbs(candidate, certificate)) continue;
        if (await checks.signedBy(certificate, candidate)) up.push(candidate);
      }
      issuers.set(certificate, up);
      pending.push(...up);
    }
    return new IssuerGraph(issuers);
  }

  /**
   * The path from `target` to `anchor`, as each certificate's next one: at every step the first
   * issuer, in the order offered, that is one step closer to the anchor, and the anchor itself
   * for the last step. Empty when no path leads there.
   */
  pathTo(
    target: pkijs.Certificate,
    anchor: pkijs.Certificate,
  ): Map<pkijs.Certificate, pkijs.Certificate> {
    const steps = this.stepsTo(anchor);
    const next = new Map<pkijs.Certificate, pkijs.Certificate>();
    let current = target;
    let step = steps.get(current);
    while (step !== undefined && step > 0) {
      const own = step;
      const up =
        own === 1
          ? anchor
          : this.issuers.get(current)!.find((issuer) => steps.get(issuer) === own - 1)!;
      next.set(current, up);
      current = up;
      step = own - 1;
    }
    return next;
  }

  /** How many issuers up `anchor` is, for each certificate of the graph that leads to it. */
  private stepsTo(anchor: pkijs.Certificate): Map<pkijs.Certificate, number> {
    const steps = new Map<pkijs.Certificate, number>();
    const queue = [...this.issuers.keys()].filter((certificate) => sameTbs(certificate, anchor));
    for (const certificate of queue) steps.set(certificate, 0);
    for (let index = 0; index < queue.length; index++) {
      const issuer = queue[index]!;
      for (const certificate of this.issued.get(issuer) ?? []) {
        if (steps.has(certificate)) continue;
        steps.set(certificate, steps.get(issuer)! + 1);
        queue.push(certificate);
      }
    }
    return steps;
  }
}

/** Did `certificate` sign itself: its issuer is its subject, and its own key verifies it? */
export async function signedItself(
  certificate: pkijs.Certificate,
  checks: SignatureChecks,
): Promise<boolean> {
  return (
    sameName(certificate.issuer, certificate.subject) && checks.signedBy(certificate, certificate)
  );
}

/**
 * Are two names the same? Attribute by attribute, in order: the same type, and the same text
 * after PKI.js's string preparation and Unicode normalization, or, for a value that isn't text,
 * the same bytes.
 */
export function sameName(
  left: pkijs.RelativeDistinguishedNames,
  right: pkijs.RelativeDistinguishedNames,
): boolean {
  return nameKey(left) === nameKey(right);
}

export function nameOf(certificate: pkijs.Certificate): string {
  return certificateCommonName(certDer(certificate)) ?? 'a certificate without a common name';
}

const TEXT_KINDS = new Set(
  [
    asn1js.Utf8String,
    asn1js.BmpString,
    asn1js.UniversalString,
    asn1js.NumericString,
    asn1js.PrintableString,
    asn1js.TeletexString,
    asn1js.VideotexString,
    asn1js.IA5String,
    asn1js.GraphicString,
    asn1js.VisibleString,
    asn1js.GeneralString,
    asn1js.CharacterString,
  ].map((kind) => kind.blockName()),
);

const NAME_KEYS = new WeakMap<pkijs.RelativeDistinguishedNames, string>();

/** A name as one string, the same for two names exactly when {@link sameName} says so. */
function nameKey(name: pkijs.RelativeDistinguishedNames): string {
  let key = NAME_KEYS.get(name);
  if (key === undefined) {
    // PKI.js compares prepared text by collation. Normalize equivalent spellings of an
    // accented name so that composed and decomposed forms also share an index entry.
    key = JSON.stringify(
      name.typesAndValues.map(({ type, value }) =>
        TEXT_KINDS.has((value.constructor as typeof asn1js.BaseBlock).blockName())
          ? [type, 'text', pkijs.stringPrep(String(value.valueBlock.value)).normalize('NFC')]
          : [type, 'bytes', toHex(new Uint8Array(value.valueBeforeDecodeView))],
      ),
    );
    NAME_KEYS.set(name, key);
  }
  return key;
}

const KEYS = new WeakMap<pkijs.Certificate, string>();

/** The certificate's key, as the bytes of its subject public key info. */
function keyOf(certificate: pkijs.Certificate): string {
  let key = KEYS.get(certificate);
  if (key === undefined) {
    key = toHex(new Uint8Array(certificate.subjectPublicKeyInfo.toSchema().toBER(false)));
    KEYS.set(certificate, key);
  }
  return key;
}

const DER_KEYS = new WeakMap<pkijs.Certificate, string>();

function derKey(certificate: pkijs.Certificate): string {
  let key = DER_KEYS.get(certificate);
  if (key === undefined) {
    key = toHex(certDer(certificate));
    DER_KEYS.set(certificate, key);
  }
  return key;
}

/** The key identifier a certificate states for itself, or null when it states none. */
function keyIdentifierOf(certificate: pkijs.Certificate): string | null {
  const extension = certificate.extensions?.find(
    (candidate) => candidate.extnID === OID.subjectKeyIdentifier && candidate.parsedValue,
  );
  const value = extension?.parsedValue as asn1js.OctetString | undefined;
  return value ? toHex(new Uint8Array(value.valueBlock.valueHexView)) : null;
}

/**
 * How a certificate names its issuer beyond the issuer's name: by the issuer's key identifier,
 * by the issuer's own issuer and serial number, or not at all (null).
 */
function authorityOf(certificate: pkijs.Certificate): string | 'issuer-and-serial' | null {
  const extension = certificate.extensions?.find(
    (candidate) =>
      candidate.extnID === OID.authorityKeyIdentifier &&
      candidate.parsedValue instanceof pkijs.AuthorityKeyIdentifier,
  );
  const authority = extension?.parsedValue as pkijs.AuthorityKeyIdentifier | undefined;
  if (!authority) return null;
  if (authority.keyIdentifier)
    return toHex(new Uint8Array(authority.keyIdentifier.valueBlock.valueHexView));
  return authority.authorityCertIssuer ? 'issuer-and-serial' : null;
}

function sameTbs(left: pkijs.Certificate, right: pkijs.Certificate): boolean {
  const a = tbsOf(left);
  const b = tbsOf(right);
  if (a.byteLength !== b.byteLength) return false;
  for (let i = 0; i < a.byteLength; i++) if (a[i] !== b[i]) return false;
  return true;
}

function tbsOf(certificate: pkijs.Certificate): Uint8Array {
  if (certificate.tbsView.byteLength === 0) {
    certificate.tbsView = new Uint8Array(certificate.encodeTBS().toBER());
  }
  return certificate.tbsView;
}

function push<K, V>(map: Map<K, V[]>, key: K, value: V): void {
  const list = map.get(key);
  if (list) list.push(value);
  else map.set(key, [value]);
}
