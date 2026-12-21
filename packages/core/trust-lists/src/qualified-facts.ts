/**
 * What a certificate says that decides its qualified status: the statements it makes about
 * itself as a qualified certificate (ETSI EN 319 412-5), and the parts a list's criteria pick
 * certificates by (ETSI TS 119 612, 5.5.9.2): key usage, policies, extended key usage and the
 * attributes of its name.
 */
import * as asn1js from 'asn1js';
import * as pkijs from 'pkijs';

import { toArrayBuffer } from './bytes';

/** A kind of qualified certificate. */
export type QualifiedKind = 'signatures' | 'seals' | 'websites';

const QC_STATEMENTS = '1.3.6.1.5.5.7.1.3';
const QC_COMPLIANCE = '0.4.0.1862.1.1';
const QC_SSCD = '0.4.0.1862.1.4';
const QC_TYPE = '0.4.0.1862.1.6';
const QC_LEGISLATION = '0.4.0.1862.1.7';
const QC_TYPES: Readonly<Record<string, QualifiedKind>> = {
  '0.4.0.1862.1.6.1': 'signatures',
  '0.4.0.1862.1.6.2': 'seals',
  '0.4.0.1862.1.6.3': 'websites',
};
const KEY_USAGE = '2.5.29.15';
const EXTENDED_KEY_USAGE = '2.5.29.37';
const CERTIFICATE_POLICIES = '2.5.29.32';
const ORGANIZATION = '2.5.4.10';

/** The key usage bits by the names the lists give them, in the order of RFC 5280, 4.2.1.3. */
export const KEY_USAGE_BITS = [
  'digitalSignature',
  'nonRepudiation',
  'keyEncipherment',
  'dataEncipherment',
  'keyAgreement',
  'keyCertSign',
  'crlSign',
  'encipherOnly',
  'decipherOnly',
] as const;

export interface QualifiedFacts {
  /**
   * `QcCompliance`, as a claim to be an EU qualified certificate: not when `QcCClegislation`
   * names the countries whose law it is qualified under instead (EN 319 412-5, Table 1A).
   */
  compliance: boolean;
  /** The kinds its `QcType` names, those this version knows. */
  types: QualifiedKind[];
  /** How many kinds its `QcType` names, also those this version doesn't know. */
  typeCount: number;
  /** `QcSSCD`: its key is in a qualified signature creation device. */
  qscd: boolean;
  /** Its certificate policies (OIDs). */
  policies: string[];
  /** Its key usage bits, by name. Every bit is false without the extension. */
  keyUsage: ReadonlyMap<string, boolean>;
  /** Its extended key usages (OIDs). */
  extendedKeyUsage: string[];
  /** The attribute types (OIDs) in its subject's name. */
  subjectAttributes: string[];
  /** The organization in its issuer's name, and in its own. Null when there is none. */
  issuerOrganization: string | null;
  subjectOrganization: string | null;
  /** The start of its validity (ISO 8601). */
  notBefore: string;
}

/** The facts of a DER certificate. Throws for one that can't be read. */
export function qualifiedFactsOf(der: Uint8Array): QualifiedFacts {
  const certificate = pkijs.Certificate.fromBER(toArrayBuffer(der));
  const extension = (oid: string) =>
    certificate.extensions?.find((candidate) => candidate.extnID === oid) ?? null;

  let compliance = false;
  let legislation = false;
  let qscd = false;
  const typeIds: string[] = [];
  for (const statement of qcStatementsOf(extension(QC_STATEMENTS))) {
    if (statement.id === QC_COMPLIANCE) compliance = true;
    else if (statement.id === QC_SSCD) qscd = true;
    else if (statement.id === QC_LEGISLATION) legislation = true;
    else if (statement.id === QC_TYPE) typeIds.push(...oidsIn(statement.info));
  }
  const types = [...new Set(typeIds.flatMap((id) => (QC_TYPES[id] ? [QC_TYPES[id]!] : [])))];

  const keyUsage = new Map<string, boolean>(KEY_USAGE_BITS.map((name) => [name, false]));
  const usage = extension(KEY_USAGE);
  if (usage) {
    const bits = asn1js.fromBER(usage.extnValue.valueBlock.valueHexView).result;
    if (bits instanceof asn1js.BitString) {
      const bytes = bits.valueBlock.valueHexView;
      KEY_USAGE_BITS.forEach((name, index) => {
        const byte = bytes[index >> 3] ?? 0;
        keyUsage.set(name, (byte & (0x80 >> (index & 7))) !== 0);
      });
    }
  }

  const extended = extension(EXTENDED_KEY_USAGE)?.parsedValue as pkijs.ExtKeyUsage | undefined;
  const policies = extension(CERTIFICATE_POLICIES)?.parsedValue as
    | pkijs.CertificatePolicies
    | undefined;
  return {
    compliance: compliance && !legislation,
    types,
    typeCount: new Set(typeIds).size,
    qscd,
    policies: policies?.certificatePolicies.map((policy) => policy.policyIdentifier) ?? [],
    keyUsage,
    extendedKeyUsage: extended?.keyPurposes ?? [],
    subjectAttributes: [...new Set(certificate.subject.typesAndValues.map((entry) => entry.type))],
    issuerOrganization: organizationOf(certificate.issuer),
    subjectOrganization: organizationOf(certificate.subject),
    notBefore: certificate.notBefore.value.toISOString(),
  };
}

/** The statements of a `qcStatements` extension (RFC 3739): each its identifier and its info. */
function qcStatementsOf(
  extension: pkijs.Extension | null,
): { id: string; info: asn1js.AsnType | null }[] {
  if (!extension) return [];
  const parsed = asn1js.fromBER(extension.extnValue.valueBlock.valueHexView).result;
  if (!(parsed instanceof asn1js.Sequence)) return [];
  const statements: { id: string; info: asn1js.AsnType | null }[] = [];
  for (const item of parsed.valueBlock.value) {
    if (!(item instanceof asn1js.Sequence)) continue;
    const [id, info] = item.valueBlock.value;
    if (!(id instanceof asn1js.ObjectIdentifier)) continue;
    statements.push({ id: id.valueBlock.toString(), info: info ?? null });
  }
  return statements;
}

/** The identifiers in a sequence of them. */
function oidsIn(info: asn1js.AsnType | null): string[] {
  if (!(info instanceof asn1js.Sequence)) return [];
  return info.valueBlock.value.flatMap((item) =>
    item instanceof asn1js.ObjectIdentifier ? [item.valueBlock.toString()] : [],
  );
}

function organizationOf(name: pkijs.RelativeDistinguishedNames): string | null {
  const entry = name.typesAndValues.find((candidate) => candidate.type === ORGANIZATION);
  const raw = (entry?.value as { valueBlock?: { value?: unknown } } | undefined)?.valueBlock?.value;
  return typeof raw === 'string' ? raw : null;
}
