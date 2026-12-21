/**
 * What a trusted list says, as plain data: one record for each file that was read. The anchors a
 * signature check uses are worked out from these records when it asks, so a snapshot keeps what
 * qualified status needs later too, and a stored one never has to be read again from the XML.
 */
import type { TrustSource, TrustSourceGap } from '@embedpdf/core-signature';

export interface TrustListSnapshot {
  /** The shape's version. A reader refuses one it doesn't know. */
  version: 1;
  /**
   * One record for each list that was read: the list of lists, each national list, and each of
   * Adobe's files.
   */
  lists: readonly TrustListRecord[];
  /** The lists that were asked for and couldn't be read, with why. */
  failed: readonly TrustListFailure[];
}

/** A list that couldn't be read: a signature check reads it as a gap with the same reason. */
export interface TrustListFailure {
  /** The list's name, such as `'eu/DE'`. */
  list: string;
  reason: TrustSourceGap['reason'];
  /** What went wrong, in words, for a log. */
  detail: string | null;
}

export interface TrustListRecord {
  /** The list's name: `'eu/list-of-lists'`, a country's, such as `'eu/DE'`, or `'adobe/approved'`. */
  list: string;
  source: { kind: TrustSource['kind']; name: string; country: string | null };
  /**
   * Who signed it: the certificate's name, the SHA-256 of the certificate (hex), and when the
   * certificate is valid, from `notBefore` to `notAfter` (ISO 8601).
   */
  publisher: { name: string; sha256: string; notBefore: string; notAfter: string };
  /**
   * From the list itself (ISO 8601): for one of Adobe's files, the time in Adobe's signature.
   * `nextUpdate` is null when the list gives none, and at most six months after `issuedAt`, as
   * the format allows: a later one is read as that.
   */
  issuedAt: string;
  nextUpdate: string | null;
  /** The list's own counter, which never goes down. Null when the list has none. */
  sequence: number | null;
  /** SHA-256 of the bytes it was read from (hex). */
  sha256: string;
  /** When those bytes were last fetched and found current (ISO 8601). */
  refreshedAt: string;
  /** What the list of lists says about other lists: where each is, and who may sign it. */
  pointers: readonly TrustListPointer[];
  /** Where the scheme is described: the list of lists names its publishers' sets here. */
  schemeInformationUris: readonly string[];
  /** What the list says, service by service. Empty for Adobe's files. */
  services: readonly TrustServiceRecord[];
  /** What one of Adobe's files says, entry by entry. Empty for the EU's lists. */
  identities: readonly TrustedIdentityRecord[];
}

/**
 * An entry of one of Adobe's files that adds a certificate (`TrustedIdentities/Identity`). An
 * entry that takes one away is left out, and so is every entry for the certificate it takes.
 */
export interface TrustedIdentityRecord {
  /** DER, base64. */
  certificate: string;
  /** A path may end at it (`Root`). */
  root: boolean;
  /** It may vouch for a certified document's certifier (`CertifiedDocuments`). */
  certifiedDocuments: boolean;
  /** The policies (OIDs) a certificate under it must be issued under. Empty: any. */
  certificatePolicies: readonly string[];
  /** Only the signer's certificate must name one of them, not every one on the way. */
  nonExplicitProcessing: boolean;
  /** The country the entry names, as Adobe writes it, or null. */
  country: string | null;
  /** What this version couldn't read in the entry. An entry with anything here vouches for nobody. */
  notUnderstood: readonly string[];
}

/** One list the list of lists names. */
export interface TrustListPointer {
  /** Its name, such as `'eu/DE'`, or `'eu/list-of-lists'` for the list of lists itself. */
  list: string;
  /** The territory, as the list writes it (`'EL'`, `'UK'`, `'EU'`). */
  territory: string;
  /** What kind of list it is (a URI). */
  type: string;
  /** Where the list is published. */
  address: string;
  /** The certificates allowed to sign it (DER, base64). */
  signers: readonly string[];
}

/** A name in one language. */
export interface LocalizedText {
  /** The language (`'en'`, `'et'`). */
  lang: string;
  value: string;
}

export interface TrustServiceRecord {
  provider: {
    names: readonly LocalizedText[];
    tradeNames: readonly LocalizedText[];
  };
  /** The service's current entry first, then its history, newest first, as the list gives them. */
  records: readonly TrustServiceStatusRecord[];
}

/** What a service was from a given time: its type, its status, what it was for. */
export interface TrustServiceStatusRecord {
  /** The kind of service (a URI), such as `http://uri.etsi.org/TrstSvc/Svctype/CA/QC`. */
  type: string;
  names: readonly LocalizedText[];
  /** The status (a URI), such as `http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/granted`. */
  status: string;
  /** When the status started (ISO 8601). */
  from: string;
  /** Who the service is: its certificates, names and key identifiers, as this entry gives them. */
  identity: {
    /** DER, base64. */
    certificates: readonly string[];
    subjectNames: readonly string[];
    /** Subject key identifiers, base64. */
    keyIdentifiers: readonly string[];
  };
  /** What the service is for (URIs), such as `…/SvcInfoExt/ForeSignatures`. */
  additionalInformation: readonly string[];
  /** Every qualification the record's extensions give, as far as this version reads it. */
  qualifications: readonly TrustServiceQualification[];
  /** Until when the service answers for certificates that have expired (ISO 8601). */
  expiredCertsRevocationInfo: string | null;
  /**
   * The extensions marked critical that this version doesn't read, by name. A record with one
   * vouches for nobody.
   */
  notUnderstood: readonly string[];
}

/** Qualifiers that apply to the certificates the criteria select. */
export interface TrustServiceQualification {
  /** URIs, such as `…/SvcInfoExt/QCWithQSCD`. */
  qualifiers: readonly string[];
  /** Whether the extension that holds it is marked critical. */
  critical: boolean;
  /**
   * Which certificates the qualifiers apply to. `null` when this version can't read the
   * criteria; when `critical` too, the record names `Qualifications` in `notUnderstood`.
   */
  criteria: TrustServiceCriteria | null;
}

export interface TrustServiceCriteria {
  /** How the criteria combine. */
  assert: 'all' | 'atLeastOne' | 'none';
  /** Each a set of key usage bits a certificate must have as given. */
  keyUsage: readonly (readonly { name: string; value: boolean }[])[];
  /** Each a set of policies (OIDs) a certificate must all name. */
  policies: readonly (readonly string[])[];
  /** Each a set of subject name attributes (OIDs) a certificate must all have. */
  subjectAttributes: readonly (readonly string[])[];
  /** Each a set of extended key usages (OIDs) a certificate must all have. */
  extendedKeyUsage: readonly (readonly string[])[];
  nested: readonly TrustServiceCriteria[];
}
