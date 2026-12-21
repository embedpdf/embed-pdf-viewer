/**
 * Reading a trusted list (ETSI TS 119 612): check its signature first, then read what it says
 * from the checked document, each value by its place under the root. Nothing is looked up by a
 * search, so nothing outside what was signed can be read.
 */
import { ListRefused, checkListSignature, XADES } from '../xml/signature';
import {
  XML_NAMESPACE,
  attributeOf,
  childrenNamed,
  elementChildren,
  parseXml,
  textOf,
  type XmlElement,
} from '../xml/parse';
import type {
  LocalizedText,
  TrustListPointer,
  TrustListRecord,
  TrustServiceCriteria,
  TrustServiceQualification,
  TrustServiceRecord,
  TrustServiceStatusRecord,
} from '../snapshot';
import { sha256Of } from '../bytes';
import { certificateName, certificateValidity } from '../certificates';
import { LIST_OF_LISTS, territoryList } from '../names';

export const TSL = 'http://uri.etsi.org/02231/v2#';
const ADDITIONAL_TYPES = 'http://uri.etsi.org/02231/v2/additionaltypes#';
const SIE = 'http://uri.etsi.org/TrstSvc/SvcInfoExt/eSigDir-1999-93-EC-TrustedList/#';

export const LIST_OF_LISTS_TYPE =
  'http://uri.etsi.org/TrstSvc/TrustedList/TSLType/EUlistofthelists';
export const NATIONAL_LIST_TYPE = 'http://uri.etsi.org/TrstSvc/TrustedList/TSLType/EUgeneric';
const LIST_MIME_TYPE = 'application/vnd.etsi.tsl+xml';

/** The versions of the format this reader knows, as a list writes them: 5 and 6 (ETSI TS 119 612). */
const VERSIONS = new Set(['5', '6']);

/** The extensions this reader knows, by namespace and name. A critical one of any other kind is noted. */
const KNOWN_EXTENSIONS = new Set([
  `${TSL} AdditionalServiceInformation`,
  `${SIE} Qualifications`,
  `${ADDITIONAL_TYPES} TakenOverBy`,
  `${TSL} ExpiredCertsRevocationInfo`,
]);

/** What a list is expected to be, from what pointed to it. */
export interface ExpectedList {
  /** The name it is asked for by: `'eu/list-of-lists'`, `'eu/DE'`, `'eu/pivot-378'`. */
  list: string;
  type: string;
  territory: string;
  /** The certificates allowed to sign it (DER). */
  signers: readonly Uint8Array[];
}

/**
 * Check `bytes` as the list `expected` says it is, and read it. Rejects with
 * {@link ListRefused} for a list that fails its check or can't be read.
 */
export async function readList(
  bytes: Uint8Array,
  expected: ExpectedList,
  refreshedAt: string,
): Promise<TrustListRecord> {
  let document;
  try {
    document = parseXml(bytes, { commentsAroundRoot: true });
  } catch (error) {
    throw new ListRefused('not-understood', `the list can't be read: ${(error as Error).message}`);
  }
  const root = document.root;
  if (root.namespace !== TSL || root.localName !== 'TrustServiceStatusList') {
    throw new ListRefused('not-understood', 'the document is not a trusted list');
  }
  const { signer } = await checkListSignature(document, expected.signers);

  const information = one(root, TSL, 'SchemeInformation');
  const version = value(one(information, TSL, 'TSLVersionIdentifier'));
  if (!VERSIONS.has(version)) {
    throw new ListRefused('not-understood', `the list is in version ${version} of the format`);
  }
  const type = value(one(information, TSL, 'TSLType'));
  const territory = value(one(information, TSL, 'SchemeTerritory'));
  if (type !== expected.type || territory !== expected.territory) {
    throw new ListRefused(
      'not-authentic',
      `the list says it is a ${type.split('/').pop()} list for ${territory}, where a ${expected.type.split('/').pop()} list for ${expected.territory} was expected`,
    );
  }
  const sequence = Number(value(one(information, TSL, 'TSLSequenceNumber')));
  if (!Number.isSafeInteger(sequence) || sequence < 1) {
    throw new ListRefused('not-understood', 'the list has no sequence number');
  }
  const nextUpdate = one(information, TSL, 'NextUpdate');
  const nextUpdateTime = childrenNamed(nextUpdate, TSL, 'dateTime');
  if (nextUpdateTime.length > 1)
    throw new ListRefused('not-understood', 'the list has two next updates');

  const issuedAt = dateTime(one(information, TSL, 'ListIssueDateTime'));
  const isListOfLists = type === LIST_OF_LISTS_TYPE;
  return {
    list: expected.list,
    source: isListOfLists
      ? { kind: 'eu-trusted-list', name: 'EU list of trusted lists', country: null }
      : { kind: 'eu-trusted-list', name: `EU trusted list (${territory})`, country: territory },
    publisher: {
      name: certificateName(signer),
      sha256: await sha256Of(signer),
      ...certificateValidity(signer),
    },
    issuedAt,
    nextUpdate:
      nextUpdateTime.length === 1
        ? earlier(dateTime(nextUpdateTime[0]!), sixMonthsAfter(issuedAt))
        : null,
    sequence,
    sha256: await sha256Of(bytes),
    refreshedAt,
    pointers: isListOfLists ? pointersOf(information) : [],
    schemeInformationUris: optional(information, TSL, 'SchemeInformationURI')
      ? childrenNamed(one(information, TSL, 'SchemeInformationURI'), TSL, 'URI').map(value)
      : [],
    services: isListOfLists ? [] : servicesOf(root),
    identities: [],
  };
}

/**
 * The latest next update a list may give: six months after it was issued (ETSI TS 119 612,
 * clause 5.3.15), on the same day of the month, or the month's last day when it has no such day.
 */
export function sixMonthsAfter(time: string): string {
  const date = new Date(time);
  const day = date.getUTCDate();
  date.setUTCDate(1);
  date.setUTCMonth(date.getUTCMonth() + 6);
  const lastDay = new Date(Date.UTC(date.getUTCFullYear(), date.getUTCMonth() + 1, 0)).getUTCDate();
  date.setUTCDate(Math.min(day, lastDay));
  return date.toISOString();
}

function earlier(left: string, right: string): string {
  return Date.parse(left) <= Date.parse(right) ? left : right;
}

function pointersOf(information: XmlElement): TrustListPointer[] {
  const holder = optional(information, TSL, 'PointersToOtherTSL');
  if (!holder) return [];
  const pointers: TrustListPointer[] = [];
  for (const pointer of childrenNamed(holder, TSL, 'OtherTSLPointer')) {
    const other = new Map<string, XmlElement>();
    const additional = optional(pointer, TSL, 'AdditionalInformation');
    for (const information of additional
      ? childrenNamed(additional, TSL, 'OtherInformation')
      : []) {
      for (const child of elementChildren(information)) other.set(child.localName, child);
    }
    const mimeType = other.get('MimeType');
    if (!mimeType || value(mimeType) !== LIST_MIME_TYPE) continue;
    const territory = value(required(other.get('SchemeTerritory'), 'SchemeTerritory'));
    const type = value(required(other.get('TSLType'), 'TSLType'));
    // A list is fetched by a name made from its territory: two letters, and one list each.
    if (!/^[A-Z]{2}$/.test(territory)) {
      throw new ListRefused('not-understood', `the list of lists names a list for "${territory}"`);
    }
    // Two pointers for one country leave only that country's list unknown, and its checks say
    // so. Two of its own would leave two sets of publishers and two addresses for the list of
    // lists itself, so the whole list is refused.
    if (
      type === LIST_OF_LISTS_TYPE &&
      pointers.some((known) => known.type === LIST_OF_LISTS_TYPE)
    ) {
      throw new ListRefused('not-understood', 'the list of lists names itself twice');
    }
    const signers: string[] = [];
    const identities = one(pointer, TSL, 'ServiceDigitalIdentities');
    for (const identity of childrenNamed(identities, TSL, 'ServiceDigitalIdentity')) {
      for (const id of childrenNamed(identity, TSL, 'DigitalId')) {
        for (const certificate of childrenNamed(id, TSL, 'X509Certificate')) {
          signers.push(base64Text(certificate));
        }
      }
    }
    const address = value(one(pointer, TSL, 'TSLLocation')).trim();
    pointers.push({
      list: type === LIST_OF_LISTS_TYPE ? LIST_OF_LISTS : territoryList(territory),
      territory,
      type,
      address,
      signers,
    });
  }
  return pointers;
}

/**
 * Whether an extension's `Critical` says it is, as XML Schema reads a boolean: `true` or `1`,
 * with white space around it collapsed. Left out, it isn't; a value that is no boolean at all is
 * read as critical, so that a record isn't counted on a flag that can't be read.
 */
function isCritical(text: string | null): boolean {
  if (text === null) return false;
  const flag = text.trim();
  return flag !== 'false' && flag !== '0';
}

function servicesOf(root: XmlElement): TrustServiceRecord[] {
  const providers = optional(root, TSL, 'TrustServiceProviderList');
  if (!providers) return [];
  const services: TrustServiceRecord[] = [];
  for (const provider of childrenNamed(providers, TSL, 'TrustServiceProvider')) {
    const information = one(provider, TSL, 'TSPInformation');
    const names = texts(one(information, TSL, 'TSPName'));
    const tradeNamesHolder = optional(information, TSL, 'TSPTradeName');
    const tradeNames = tradeNamesHolder ? texts(tradeNamesHolder) : [];
    for (const service of childrenNamed(one(provider, TSL, 'TSPServices'), TSL, 'TSPService')) {
      const records = [statusRecordOf(one(service, TSL, 'ServiceInformation'))];
      const history = optional(service, TSL, 'ServiceHistory');
      for (const instance of history ? childrenNamed(history, TSL, 'ServiceHistoryInstance') : []) {
        records.push(statusRecordOf(instance));
      }
      services.push({ provider: { names, tradeNames }, records });
    }
  }
  return services;
}

/** One dated record: the current `ServiceInformation`, or a `ServiceHistoryInstance`. */
function statusRecordOf(element: XmlElement): TrustServiceStatusRecord {
  const certificates: string[] = [];
  const subjectNames: string[] = [];
  const keyIdentifiers: string[] = [];
  for (const id of childrenNamed(one(element, TSL, 'ServiceDigitalIdentity'), TSL, 'DigitalId')) {
    for (const child of elementChildren(id)) {
      if (child.namespace !== TSL) continue;
      if (child.localName === 'X509Certificate') certificates.push(base64Text(child));
      else if (child.localName === 'X509SubjectName') subjectNames.push(value(child).trim());
      else if (child.localName === 'X509SKI') keyIdentifiers.push(base64Text(child));
    }
  }
  const additionalInformation: string[] = [];
  const qualifications: TrustServiceQualification[] = [];
  const notUnderstood: string[] = [];
  let expiredCertsRevocationInfo: string | null = null;
  const extensions = optional(element, TSL, 'ServiceInformationExtensions');
  for (const extension of extensions ? childrenNamed(extensions, TSL, 'Extension') : []) {
    const critical = isCritical(attributeOf(extension, 'Critical'));
    const contents = elementChildren(extension);
    if (contents.length !== 1) {
      if (critical) notUnderstood.push('Extension');
      continue;
    }
    const content = contents[0]!;
    const key = `${content.namespace} ${content.localName}`;
    if (!KNOWN_EXTENSIONS.has(key)) {
      if (critical) notUnderstood.push(content.localName);
      continue;
    }
    if (content.localName === 'AdditionalServiceInformation') {
      additionalInformation.push(value(one(content, TSL, 'URI')).trim());
    } else if (content.localName === 'Qualifications') {
      const read = qualificationsOf(content, critical);
      qualifications.push(...read);
      // Criteria this version can't read: in a critical extension the record vouches for
      // nobody; in another one it is kept with its qualifiers, and changes nothing here.
      if (critical && read.some((qualification) => qualification.criteria === null)) {
        notUnderstood.push('Qualifications');
      }
    } else if (content.localName === 'ExpiredCertsRevocationInfo') {
      expiredCertsRevocationInfo = dateTime(content);
    }
    // TakenOverBy names who took the service over; it changes nothing about whom it vouches for.
  }
  return {
    type: value(one(element, TSL, 'ServiceTypeIdentifier')).trim(),
    names: texts(one(element, TSL, 'ServiceName')),
    status: value(one(element, TSL, 'ServiceStatus')).trim(),
    from: dateTime(one(element, TSL, 'StatusStartingTime')),
    identity: { certificates, subjectNames, keyIdentifiers },
    additionalInformation,
    qualifications,
    expiredCertsRevocationInfo,
    notUnderstood,
  };
}

/** The qualifications, each with `criteria: null` when it holds a criterion this reader doesn't know. */
function qualificationsOf(element: XmlElement, critical: boolean): TrustServiceQualification[] {
  return childrenNamed(element, SIE, 'QualificationElement').map((qualification) => ({
    qualifiers: childrenNamed(one(qualification, SIE, 'Qualifiers'), SIE, 'Qualifier').map(
      (qualifier) => required(attributeOf(qualifier, 'uri'), 'Qualifier uri').trim(),
    ),
    critical,
    criteria: criteriaOf(one(qualification, SIE, 'CriteriaList')),
  }));
}

function criteriaOf(element: XmlElement): TrustServiceCriteria | null {
  const assert = attributeOf(element, 'assert');
  if (assert !== 'all' && assert !== 'atLeastOne' && assert !== 'none') return null;
  const criteria = {
    assert: assert as TrustServiceCriteria['assert'],
    keyUsage: [] as { name: string; value: boolean }[][],
    policies: [] as string[][],
    subjectAttributes: [] as string[][],
    extendedKeyUsage: [] as string[][],
    nested: [] as TrustServiceCriteria[],
  };
  for (const child of elementChildren(element)) {
    const key = `${child.namespace} ${child.localName}`;
    if (key === `${SIE} KeyUsage`) {
      const bits = childrenNamed(child, SIE, 'KeyUsageBit').map((bit) => {
        const text = value(bit).trim();
        if (text !== 'true' && text !== 'false') throw notUnderstood('a key usage bit');
        return {
          name: required(attributeOf(bit, 'name'), 'KeyUsageBit name'),
          value: text === 'true',
        };
      });
      criteria.keyUsage.push(bits);
    } else if (key === `${SIE} PolicySet`) {
      criteria.policies.push(
        childrenNamed(child, SIE, 'PolicyIdentifier').map((policy) =>
          oidOf(value(one(policy, XADES, 'Identifier'))),
        ),
      );
    } else if (key === `${SIE} CriteriaList`) {
      const nested = criteriaOf(child);
      if (nested === null) return null;
      criteria.nested.push(nested);
    } else if (key === `${SIE} otherCriteriaList`) {
      for (const other of elementChildren(child)) {
        const otherKey = `${other.namespace} ${other.localName}`;
        if (otherKey === `${ADDITIONAL_TYPES} CertSubjectDNAttribute`) {
          criteria.subjectAttributes.push(
            childrenNamed(other, ADDITIONAL_TYPES, 'AttributeOID').map((oid) =>
              oidOf(value(one(oid, XADES, 'Identifier'))),
            ),
          );
        } else if (otherKey === `${ADDITIONAL_TYPES} ExtendedKeyUsage`) {
          criteria.extendedKeyUsage.push(
            childrenNamed(other, ADDITIONAL_TYPES, 'KeyPurposeId').map((oid) =>
              oidOf(value(one(oid, XADES, 'Identifier'))),
            ),
          );
        } else {
          return null;
        }
      }
    } else if (key !== `${SIE} Description`) {
      return null;
    }
  }
  return criteria;
}

/**
 * An identifier as the list writes it, with the `urn:oid:` of an OID written as a URN taken off.
 * Lists also write identifiers that are no OID at all; those are kept as they are, and match no
 * certificate.
 */
function oidOf(text: string): string {
  const trimmed = text.trim();
  const oid = trimmed.replace(/^urn:oid:/i, '');
  return /^[0-2](\.(0|[1-9]\d*))+$/.test(oid) ? oid : trimmed;
}

function texts(holder: XmlElement): LocalizedText[] {
  return elementChildren(holder)
    .filter((child) => child.namespace === TSL && child.localName === 'Name')
    .map((name) => ({
      lang:
        name.attributes.find(
          (attribute) => attribute.namespace === XML_NAMESPACE && attribute.localName === 'lang',
        )?.value ?? '',
      value: value(name).trim(),
    }));
}

/** A date and time as every list writes it: UTC, to the second, optionally with a fraction. */
function dateTime(element: XmlElement): string {
  const text = value(element).trim();
  if (!/^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}:\d{2}(\.\d{1,9})?Z$/.test(text)) {
    throw notUnderstood(`"${text}" as a time`);
  }
  const time = new Date(text);
  if (Number.isNaN(time.getTime())) throw notUnderstood(`"${text}" as a time`);
  return time.toISOString();
}

function base64Text(element: XmlElement): string {
  const compact = value(element).replace(/[\t\n\r ]/g, '');
  if (!/^[A-Za-z0-9+/]+={0,2}$/.test(compact) || compact.length % 4 !== 0) {
    throw notUnderstood(`<${element.localName}> as base64`);
  }
  return compact;
}

function one(parent: XmlElement, namespace: string, localName: string): XmlElement {
  const found = childrenNamed(parent, namespace, localName);
  if (found.length !== 1) {
    throw notUnderstood(
      found.length === 0 ? `<${parent.localName}> without <${localName}>` : `<${localName}> twice`,
    );
  }
  return found[0]!;
}

function optional(parent: XmlElement, namespace: string, localName: string): XmlElement | null {
  const found = childrenNamed(parent, namespace, localName);
  if (found.length > 1) throw notUnderstood(`<${localName}> twice`);
  return found[0] ?? null;
}

function required<T>(found: T | null | undefined, what: string): T {
  if (found === null || found === undefined) throw notUnderstood(`a list without ${what}`);
  return found;
}

function value(element: XmlElement): string {
  const text = textOf(element);
  if (text === null) throw notUnderstood(`an element inside <${element.localName}>`);
  return text;
}

function notUnderstood(what: string): ListRefused {
  return new ListRefused('not-understood', `the list can't be read: ${what}`);
}
