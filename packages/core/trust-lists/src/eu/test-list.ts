/**
 * Lists in the shape the law fixes, signed with throwaway keys, so tests and examples need no
 * network. Never trust one outside a test: its keys are made on the spot and kept nowhere.
 */
import { generateSigningKeyPair, selfSignedCertificate } from '@embedpdf/core-signature';

import { fromBase64, sha256Of, toBase64 } from '../bytes';
import { certificateFactsOf } from '../certificates';
import { LIST_OF_LISTS, territoryList } from '../names';
import { signEnveloped, type XmlSigner } from '../xml/sign';
import { XADES } from '../xml/signature';
import { PINNED_JOURNAL } from './publishers';
import { LIST_OF_LISTS_TYPE, NATIONAL_LIST_TYPE, TSL } from './read-list';

const SERVICE_TYPE = 'http://uri.etsi.org/TrstSvc/Svctype/';
const STATUS = 'http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/';
const SERVICE_INFORMATION = 'http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/';
const PURPOSES = {
  signatures: `${SERVICE_INFORMATION}ForeSignatures`,
  seals: `${SERVICE_INFORMATION}ForeSeals`,
  websites: `${SERVICE_INFORMATION}ForWebSiteAuthentication`,
} as const;
const ADDRESS = 'https://trusted-list.example/';
const QUALIFICATIONS = 'http://uri.etsi.org/TrstSvc/SvcInfoExt/eSigDir-1999-93-EC-TrustedList/#';
const ADDITIONAL_TYPES = 'http://uri.etsi.org/02231/v2/additionaltypes#';

/** Which certificates a test qualification picks, as the lists write it (ETSI TS 119 612). */
export interface TestCriteria {
  /** How the criteria combine. Default `'all'`. */
  assert?: 'all' | 'atLeastOne' | 'none';
  /**
   * Each a set of key usage bits a certificate must have as given, by name (`'nonRepudiation'`).
   * The identifiers of the other criteria are OIDs, written as `urn:oid:` URNs; any other text is
   * written as it is, as some lists do.
   */
  keyUsage?: readonly (readonly { name: string; value: boolean }[])[];
  /** Each a set of policies (OIDs) a certificate must all name. */
  policies?: readonly (readonly string[])[];
  /** Each a set of subject name attributes (OIDs) a certificate must all have. */
  subjectAttributes?: readonly (readonly string[])[];
  /** Each a set of extended key usages (OIDs) a certificate must all have. */
  extendedKeyUsage?: readonly (readonly string[])[];
  nested?: readonly TestCriteria[];
}

/** What a test record says about the certificates its criteria pick. */
export interface TestQualification {
  /** Each the last part of its URI (`'QCWithQSCD'`, `'NotQualified'`) or a whole URI. */
  qualifiers: readonly string[];
  /** Which certificates it picks. Default: every certificate. */
  criteria?: TestCriteria;
  /** Whether its extension is marked critical. Default `true`. */
  critical?: boolean;
}

/** A dated record of a test service. */
export interface TestTrustedServiceRecord {
  /** When its status started (ISO 8601). */
  from: string;
  /** `'granted'`, `'withdrawn'`, another status's last part, or a status URI. Default `'granted'`. */
  status?: string;
  /** What the service is for, in this record. Default: signatures and seals, for `CA/QC`. */
  for?: readonly ('signatures' | 'seals' | 'websites')[];
  /** What it says about the certificates it picks. Default: nothing. */
  qualifications?: readonly TestQualification[];
}

/** A service on a test list. */
export interface TestTrustedService {
  /** The list it is on, as the lists write it (`'EL'`, `'UK'`). */
  country: string;
  provider: string;
  /** The service's name. Default: the provider's. */
  name?: string;
  /** `'CA/QC'`, `'TSA/QTST'`, or another service type (a URI). */
  type: string;
  /** The service's certificate (DER). */
  certificate: Uint8Array;
  /** Its dated records, oldest first. Default: one granted record from 2016-07-01. */
  records?: readonly TestTrustedServiceRecord[];
}

export interface TestTrustList {
  /** Answers each list by its name, and each `.sha256` file. */
  fetch(list: string): Promise<Uint8Array>;
  /** The certificate that signed the list of lists: pass it as `publishers`. */
  publishers: Uint8Array[];
  /** Every file, by its name. */
  files: ReadonlyMap<string, Uint8Array>;
}

/** Make a signed list of lists and a signed list for each country the services name. */
export async function createTestTrustList(options: {
  services: readonly TestTrustedService[];
}): Promise<TestTrustList> {
  const territories = [...new Set(options.services.map((service) => service.country))];
  const publisher = await createTestListSigner('EmbedPDF test list of lists');
  const national = await createTestListSigner('EmbedPDF test trusted list');
  const files = new Map<string, Uint8Array>();
  files.set(
    LIST_OF_LISTS,
    await writeTestList({
      signer: publisher,
      territory: 'EU',
      pointers: [
        { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
        ...territories.map((territory) => ({
          territory,
          type: NATIONAL_LIST_TYPE,
          signers: [national.certificate],
        })),
      ],
    }),
  );
  for (const territory of territories) {
    files.set(
      territoryList(territory),
      await writeTestList({
        signer: national,
        territory,
        services: options.services.filter((service) => service.country === territory),
      }),
    );
  }
  return testTrustListOf(files, [publisher.certificate]);
}

/** A test list's answers over `files`. */
export async function testTrustListOf(
  files: Map<string, Uint8Array>,
  publishers: Uint8Array[],
): Promise<TestTrustList> {
  const digests = new Map<string, string>();
  for (const [list, bytes] of files) digests.set(list, await sha256Of(bytes));
  return {
    fetch: async (list) => {
      const bytes = files.get(list);
      if (bytes) return bytes;
      const digest = list.endsWith('.sha256')
        ? digests.get(list.slice(0, -'.sha256'.length))
        : null;
      if (digest) return new TextEncoder().encode(digest);
      throw new Error(`no test list is named ${list}`);
    },
    publishers,
    files,
  };
}

/** A key that signs test lists, and its certificate. */
export type TestListSigner = XmlSigner;

/**
 * A test list signer. Its certificate is valid from a day ago for `validityDays` from now
 * (default a year): a negative number gives one that has expired.
 */
export async function createTestListSigner(
  commonName: string,
  options: { validityDays?: number } = {},
): Promise<TestListSigner> {
  const keys = await generateSigningKeyPair('RSA-PKCS1-v1_5', 'sha256', false);
  const certificate = await selfSignedCertificate({
    publicKey: keys.publicKey,
    privateKey: keys.privateKey,
    commonName,
    hash: 'sha256',
    validityDays: options.validityDays,
  });
  return { certificate, privateKey: keys.privateKey };
}

/** Everything a test list can say. What is left out is what a real list says. */
export interface TestListInput {
  signer: TestListSigner;
  /** `'EU'` for a list of lists. */
  territory: string;
  sequence?: number;
  issuedAt?: string;
  /** Null for a closed list, which gives none. Default: six months after `issuedAt`. */
  nextUpdate?: string | null;
  /** For a list of lists: the lists it names. */
  pointers?: readonly {
    territory: string;
    type: string;
    signers: readonly Uint8Array[];
    address?: string;
  }[];
  /** Default, for a list of lists: the pinned notice that printed its publishers. */
  schemeInformationUris?: readonly string[];
  services?: readonly TestTrustedService[];
  /** XML put in each record's extensions, as it is. */
  extensions?: string;
  /** Changes the list's XML before it is signed, to make one a reader must refuse. */
  edit?: (xml: string) => string;
}

/** Write a list and sign it as the law says: one enveloped signature, last under the root. */
export async function writeTestList(input: TestListInput): Promise<Uint8Array> {
  const issuedAt = input.issuedAt ?? new Date().toISOString();
  const nextUpdate =
    input.nextUpdate === undefined
      ? new Date(Date.parse(issuedAt) + 182 * 24 * 3600 * 1000).toISOString()
      : input.nextUpdate;
  const isListOfLists = input.territory === 'EU';
  // A list of lists names the notice that printed its publishers, as the real one does.
  const schemeInformationUris =
    input.schemeInformationUris ?? (isListOfLists ? [PINNED_JOURNAL] : undefined);
  const body = [
    `<tsl:SchemeInformation>`,
    `<tsl:TSLVersionIdentifier>6</tsl:TSLVersionIdentifier>`,
    `<tsl:TSLSequenceNumber>${input.sequence ?? 1}</tsl:TSLSequenceNumber>`,
    `<tsl:TSLType>${isListOfLists ? LIST_OF_LISTS_TYPE : NATIONAL_LIST_TYPE}</tsl:TSLType>`,
    `<tsl:SchemeOperatorName><tsl:Name xml:lang="en">EmbedPDF test scheme</tsl:Name></tsl:SchemeOperatorName>`,
    `<tsl:SchemeName><tsl:Name xml:lang="en">${input.territory}: test trusted list</tsl:Name></tsl:SchemeName>`,
    schemeInformationUris
      ? `<tsl:SchemeInformationURI>${schemeInformationUris.map((uri) => `<tsl:URI xml:lang="en">${escape(uri)}</tsl:URI>`).join('')}</tsl:SchemeInformationURI>`
      : '',
    `<tsl:SchemeTerritory>${input.territory}</tsl:SchemeTerritory>`,
    input.pointers ? pointersXml(input.pointers) : '',
    `<tsl:ListIssueDateTime>${xmlTime(issuedAt)}</tsl:ListIssueDateTime>`,
    nextUpdate === null
      ? `<tsl:NextUpdate/>`
      : `<tsl:NextUpdate><tsl:dateTime>${xmlTime(nextUpdate)}</tsl:dateTime></tsl:NextUpdate>`,
    `</tsl:SchemeInformation>`,
    input.services && input.services.length > 0
      ? servicesXml(input.services, input.extensions ?? '')
      : '',
  ].join('\n');
  return signEnveloped({
    root: `<tsl:TrustServiceStatusList xmlns:tsl="${TSL}" Id="test-list" TSLTag="http://uri.etsi.org/19612/TSLTag">`,
    body: (input.edit ?? ((xml: string) => xml))(await withKeyIdentifiers(body)),
    signer: input.signer,
  });
}

function pointersXml(pointers: NonNullable<TestListInput['pointers']>): string {
  return [
    '<tsl:PointersToOtherTSL>',
    ...pointers.map((pointer) =>
      [
        '<tsl:OtherTSLPointer>',
        '<tsl:ServiceDigitalIdentities>',
        ...pointer.signers.map(
          (signer) =>
            `<tsl:ServiceDigitalIdentity><tsl:DigitalId><tsl:X509Certificate>${toBase64(signer)}</tsl:X509Certificate></tsl:DigitalId></tsl:ServiceDigitalIdentity>`,
        ),
        '</tsl:ServiceDigitalIdentities>',
        `<tsl:TSLLocation>${escape(pointer.address ?? `${ADDRESS}${pointer.territory}.xml`)}</tsl:TSLLocation>`,
        '<tsl:AdditionalInformation>',
        `<tsl:OtherInformation><tsl:TSLType>${pointer.type}</tsl:TSLType></tsl:OtherInformation>`,
        `<tsl:OtherInformation><tsl:SchemeTerritory>${pointer.territory}</tsl:SchemeTerritory></tsl:OtherInformation>`,
        `<tsl:OtherInformation><additionaltypes:MimeType xmlns:additionaltypes="http://uri.etsi.org/02231/v2/additionaltypes#">application/vnd.etsi.tsl+xml</additionaltypes:MimeType></tsl:OtherInformation>`,
        '</tsl:AdditionalInformation>',
        '</tsl:OtherTSLPointer>',
      ].join(''),
    ),
    '</tsl:PointersToOtherTSL>',
  ].join('\n');
}

function servicesXml(services: readonly TestTrustedService[], extensions: string): string {
  const providers = new Map<string, TestTrustedService[]>();
  for (const service of services) {
    providers.set(service.provider, [...(providers.get(service.provider) ?? []), service]);
  }
  const parts = ['<tsl:TrustServiceProviderList>'];
  for (const [provider, offered] of providers) {
    parts.push(
      '<tsl:TrustServiceProvider><tsl:TSPInformation>',
      `<tsl:TSPName><tsl:Name xml:lang="en">${escape(provider)}</tsl:Name></tsl:TSPName>`,
      '</tsl:TSPInformation><tsl:TSPServices>',
    );
    for (const service of offered) parts.push(serviceXml(service, extensions));
    parts.push('</tsl:TSPServices></tsl:TrustServiceProvider>');
  }
  parts.push('</tsl:TrustServiceProviderList>');
  return parts.join('\n');
}

function serviceXml(service: TestTrustedService, extensions: string): string {
  const type = service.type.includes('://') ? service.type : `${SERVICE_TYPE}${service.type}`;
  const records = [...(service.records ?? [{ from: '2016-07-01T00:00:00Z' }])].reverse();
  const name = escape(service.name ?? service.provider);
  const certificate = toBase64(service.certificate);
  const recordXml = (record: TestTrustedServiceRecord, current: boolean) => {
    const status = record.status ?? 'granted';
    const purposes = record.for ?? (type === `${SERVICE_TYPE}CA/QC` ? ['signatures', 'seals'] : []);
    const information = purposes
      .map(
        (purpose) =>
          `<tsl:Extension Critical="false"><tsl:AdditionalServiceInformation><tsl:URI xml:lang="en">${PURPOSES[purpose]}</tsl:URI></tsl:AdditionalServiceInformation></tsl:Extension>`,
      )
      .join('');
    const qualifications = (record.qualifications ?? []).map(qualificationXml).join('');
    const identity = current
      ? `<tsl:DigitalId><tsl:X509Certificate>${certificate}</tsl:X509Certificate></tsl:DigitalId>`
      : `<tsl:DigitalId><tsl:X509SKI>${TEST_KEY_IDENTIFIER}</tsl:X509SKI></tsl:DigitalId>`;
    return [
      `<tsl:ServiceTypeIdentifier>${type}</tsl:ServiceTypeIdentifier>`,
      `<tsl:ServiceName><tsl:Name xml:lang="en">${name}</tsl:Name></tsl:ServiceName>`,
      `<tsl:ServiceDigitalIdentity>${identity}</tsl:ServiceDigitalIdentity>`,
      `<tsl:ServiceStatus>${status.includes('://') ? status : `${STATUS}${status}`}</tsl:ServiceStatus>`,
      `<tsl:StatusStartingTime>${xmlTime(record.from)}</tsl:StatusStartingTime>`,
      information || qualifications || extensions
        ? `<tsl:ServiceInformationExtensions>${information}${qualifications}${extensions}</tsl:ServiceInformationExtensions>`
        : '',
    ].join('');
  };
  const [current, ...history] = records;
  return [
    '<tsl:TSPService>',
    `<tsl:ServiceInformation>${recordXml(current!, true)}</tsl:ServiceInformation>`,
    history.length > 0
      ? `<tsl:ServiceHistory>${history.map((record) => `<tsl:ServiceHistoryInstance>${recordXml(record, false)}</tsl:ServiceHistoryInstance>`).join('')}</tsl:ServiceHistory>`
      : '',
    '</tsl:TSPService>',
  ].join('');
}

/** A qualification as one extension of a record. */
function qualificationXml(qualification: TestQualification): string {
  const qualifiers = qualification.qualifiers
    .map((qualifier) => {
      const uri = qualifier.includes('://') ? qualifier : `${SERVICE_INFORMATION}${qualifier}`;
      return `<ecc:Qualifier uri="${escape(uri)}"/>`;
    })
    .join('');
  return [
    `<tsl:Extension Critical="${qualification.critical === false ? 'false' : 'true'}">`,
    `<ecc:Qualifications xmlns:ecc="${QUALIFICATIONS}"><ecc:QualificationElement>`,
    `<ecc:Qualifiers>${qualifiers}</ecc:Qualifiers>`,
    criteriaXml(qualification.criteria ?? {}),
    '</ecc:QualificationElement></ecc:Qualifications></tsl:Extension>',
  ].join('');
}

function criteriaXml(criteria: TestCriteria): string {
  // An OID as a URN, as most lists write one; anything else as it is given.
  const identifier = (text: string) =>
    `<xades:Identifier xmlns:xades="${XADES}">${/^[0-2](\.\d+)+$/.test(text) ? 'urn:oid:' : ''}${escape(text)}</xades:Identifier>`;
  const other = [
    ...(criteria.subjectAttributes ?? []).map(
      (set) =>
        `<additionaltypes:CertSubjectDNAttribute xmlns:additionaltypes="${ADDITIONAL_TYPES}">${set
          .map(
            (oid) =>
              `<additionaltypes:AttributeOID>${identifier(oid)}</additionaltypes:AttributeOID>`,
          )
          .join('')}</additionaltypes:CertSubjectDNAttribute>`,
    ),
    ...(criteria.extendedKeyUsage ?? []).map(
      (set) =>
        `<additionaltypes:ExtendedKeyUsage xmlns:additionaltypes="${ADDITIONAL_TYPES}">${set
          .map(
            (oid) =>
              `<additionaltypes:KeyPurposeId>${identifier(oid)}</additionaltypes:KeyPurposeId>`,
          )
          .join('')}</additionaltypes:ExtendedKeyUsage>`,
    ),
  ].join('');
  return [
    `<ecc:CriteriaList assert="${criteria.assert ?? 'all'}">`,
    ...(criteria.keyUsage ?? []).map(
      (bits) =>
        `<ecc:KeyUsage>${bits
          .map(
            (bit) => `<ecc:KeyUsageBit name="${escape(bit.name)}">${bit.value}</ecc:KeyUsageBit>`,
          )
          .join('')}</ecc:KeyUsage>`,
    ),
    ...(criteria.policies ?? []).map(
      (set) =>
        `<ecc:PolicySet>${set
          .map((oid) => `<ecc:PolicyIdentifier>${identifier(oid)}</ecc:PolicyIdentifier>`)
          .join('')}</ecc:PolicySet>`,
    ),
    ...(criteria.nested ?? []).map(criteriaXml),
    other ? `<ecc:otherCriteriaList>${other}</ecc:otherCriteriaList>` : '',
    '</ecc:CriteriaList>',
  ].join('');
}

/**
 * Stands for the service's key in a history record: the reader replaces it with the key of the
 * current certificate before a test list is signed.
 */
const TEST_KEY_IDENTIFIER = 'AAAAAAAAAAAAAAAAAAAAAAAAAAA=';

/** The body with each history record's key identifier the one of its service's certificate. */
async function withKeyIdentifiers(body: string): Promise<string> {
  if (!body.includes(TEST_KEY_IDENTIFIER)) return body;
  const services = body.split('<tsl:TSPService>');
  const filled = [services[0]!];
  for (const service of services.slice(1)) {
    const certificate = /<tsl:X509Certificate>([^<]+)<\/tsl:X509Certificate>/.exec(service)?.[1];
    if (!certificate || !service.includes(TEST_KEY_IDENTIFIER)) {
      filled.push(service);
      continue;
    }
    const facts = await certificateFactsOf(fromBase64(certificate));
    const key = toBase64(
      new Uint8Array(facts.keyIdentifier.match(/../g)!.map((byte) => parseInt(byte, 16))),
    );
    filled.push(service.split(TEST_KEY_IDENTIFIER).join(key));
  }
  return filled.join('<tsl:TSPService>');
}

/** A time as the lists write it: UTC, to the second. */
function xmlTime(time: string): string {
  return new Date(time).toISOString().replace(/\.\d{3}Z$/, 'Z');
}

function escape(text: string): string {
  return text.replace(/&/g, '&amp;').replace(/</g, '&lt;').replace(/"/g, '&quot;');
}
