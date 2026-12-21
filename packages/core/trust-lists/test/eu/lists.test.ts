import { beforeAll, describe, expect, test } from 'vitest';

import { toBase64 } from '../../src/bytes';
import {
  authenticateListOfLists,
  checkListOfLists,
  checkNationalList,
  newerPivots,
  pinnedPublisherSet,
  type PublisherSet,
} from '../../src/eu/check';
import { PINNED_JOURNAL } from '../../src/eu/publishers';
import { LIST_OF_LISTS_TYPE, NATIONAL_LIST_TYPE, readList } from '../../src/eu/read-list';
import {
  createTestListSigner,
  writeTestList,
  type TestListSigner,
  type TestTrustedService,
} from '../../src/eu/test-list';
import { ListRefused } from '../../src/xml/signature';
import { signedAgain } from '../helpers/signed-again';

const NOW = '2026-12-21T10:00:00.000Z';
/** An hour ago, to the second: test certificates are valid from a day ago. */
const HOUR_AGO = new Date(Math.floor(Date.now() / 1000) * 1000 - 3600_000).toISOString();
const STATUS = 'http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/';

let publisher: TestListSigner;
let national: TestListSigner;
let stranger: TestListSigner;
let authority: Uint8Array;

beforeAll(async () => {
  [publisher, national, stranger] = await Promise.all([
    createTestListSigner('Test list of lists'),
    createTestListSigner('Test national list'),
    createTestListSigner('Someone else'),
  ]);
  authority = (await createTestListSigner('A listed authority')).certificate;
});

const service = (overrides: Partial<TestTrustedService> = {}): TestTrustedService => ({
  country: 'AT',
  provider: 'Test provider',
  name: 'Test service',
  type: 'CA/QC',
  certificate: authority,
  ...overrides,
});

/** A list of lists that names the certificate it is signed with for itself, as a real one does. */
const listOfLists = (overrides: Partial<Parameters<typeof writeTestList>[0]> = {}) =>
  writeTestList({
    signer: publisher,
    territory: 'EU',
    pointers: [
      {
        territory: 'EU',
        type: LIST_OF_LISTS_TYPE,
        signers: [(overrides.signer ?? publisher).certificate],
      },
      { territory: 'AT', type: NATIONAL_LIST_TYPE, signers: [national.certificate] },
    ],
    ...overrides,
  });

const reason = async (promise: Promise<unknown>) => {
  try {
    await promise;
    return 'accepted';
  } catch (error) {
    if (error instanceof ListRefused) return error.reason;
    throw error;
  }
};

const check = (bytes: Uint8Array, publishers = [publisher.certificate], fetch = noFetch) =>
  checkListOfLists(bytes, { publishers, fetch, refreshedAt: NOW });
const noFetch = async (list: string): Promise<Uint8Array> => {
  throw new Error(`nothing is named ${list}`);
};

describe('the list of lists', () => {
  test('is read when a publisher signed it: who signed, when, and the lists it names', async () => {
    const record = await check(
      await listOfLists({
        sequence: 399,
        issuedAt: HOUR_AGO,
        nextUpdate: '2027-05-26T11:50:51Z',
      }),
    );
    expect(record).toMatchObject({
      list: 'eu/list-of-lists',
      source: { name: 'EU list of trusted lists' },
      publisher: { name: 'Test list of lists' },
      issuedAt: HOUR_AGO,
      nextUpdate: '2027-05-26T11:50:51.000Z',
      sequence: 399,
      refreshedAt: NOW,
      services: [],
    });
    expect(record.pointers.map((pointer) => [pointer.list, pointer.territory])).toEqual([
      ['eu/list-of-lists', 'EU'],
      ['eu/AT', 'AT'],
    ]);
    expect(record.pointers[1]!.signers).toEqual([toBase64(national.certificate)]);
  });

  test('signed by a publisher whose certificate has expired is not authentic', async () => {
    const expired = await createTestListSigner('Expired publisher', { validityDays: -0.5 });
    expect(await reason(check(await listOfLists({ signer: expired }), [expired.certificate]))).toBe(
      'not-authentic',
    );
  });

  test('signed by a publisher it doesn’t name for itself is not authentic', async () => {
    const list = await listOfLists({
      pointers: [{ territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [stranger.certificate] }],
    });
    expect(await reason(check(list))).toBe('not-authentic');
  });

  test('signed by a certificate that is not a publisher is not authentic', async () => {
    expect(await reason(check(await listOfLists({ signer: stranger })))).toBe('not-authentic');
  });

  test('a national list in its place is not authentic', async () => {
    const list = await writeTestList({ signer: publisher, territory: 'AT', services: [service()] });
    expect(await reason(check(list))).toBe('not-authentic');
  });

  test('a list named for something that is not a country is not understood', async () => {
    const list = await listOfLists({
      pointers: [
        { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
        { territory: '../x', type: NATIONAL_LIST_TYPE, signers: [national.certificate] },
      ],
    });
    await expect(check(list)).rejects.toThrow('the list of lists names a list for "../x"');
    expect(await reason(check(list))).toBe('not-understood');
  });

  test('two lists for one country leave only that country’s list not understood', async () => {
    const lotl = await check(
      await listOfLists({
        pointers: [
          { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
          { territory: 'AT', type: NATIONAL_LIST_TYPE, signers: [national.certificate] },
          { territory: 'AT', type: NATIONAL_LIST_TYPE, signers: [stranger.certificate] },
          { territory: 'DE', type: NATIONAL_LIST_TYPE, signers: [national.certificate] },
        ],
      }),
    );
    const austrian = await writeTestList({ signer: national, territory: 'AT' });
    expect(await reason(checkNationalList(austrian, lotl, 'AT', NOW))).toBe('not-understood');
    const german = await writeTestList({ signer: national, territory: 'DE' });
    expect((await checkNationalList(german, lotl, 'DE', NOW)).list).toBe('eu/DE');
  });

  test('a list of lists that names itself twice is not understood', async () => {
    const list = await listOfLists({
      pointers: [
        { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
        { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [stranger.certificate] },
      ],
    });
    expect(await reason(check(list))).toBe('not-understood');
  });

  test('a list closed for good gives no next update', async () => {
    expect((await check(await listOfLists({ nextUpdate: null }))).nextUpdate).toBeNull();
  });

  test.each([
    ['2026-12-01T10:00:00Z', '2099-01-01T00:00:00Z', '2027-06-01T10:00:00.000Z'],
    ['2026-08-31T10:00:00Z', '2099-01-01T00:00:00Z', '2027-02-28T10:00:00.000Z'],
    ['2026-12-01T10:00:00Z', '2027-03-01T00:00:00Z', '2027-03-01T00:00:00.000Z'],
  ])(
    'issued %s with a next update of %s is due by %s at the latest',
    async (issuedAt, nextUpdate, due) => {
      expect((await check(await listOfLists({ issuedAt, nextUpdate }))).nextUpdate).toBe(due);
    },
  );

  test('the PDF copy it names beside each list is not a list of its own', async () => {
    // The real list of lists names each list twice: the XML, and a PDF to read.
    const record = await check(
      await listOfLists({
        edit: (xml) =>
          xml.replace(/<tsl:OtherTSLPointer>[\s\S]*?<\/tsl:OtherTSLPointer>/g, (pointer) =>
            [
              pointer,
              pointer
                .replace('application/vnd.etsi.tsl+xml', 'application/pdf')
                .replace(/\.xml</, '.pdf<'),
            ].join(''),
          ),
      }),
    );
    expect(record.pointers.map((pointer) => pointer.territory)).toEqual(['EU', 'AT']);
  });

  test('a document that is not a trusted list is not understood', async () => {
    const renamed = new TextDecoder()
      .decode(await listOfLists())
      .replace(/TrustServiceStatusList\b/g, 'TrustServiceStatusReport');
    const list = new TextEncoder().encode(await signedAgain(renamed, publisher));
    expect(await reason(check(list))).toBe('not-understood');
  });

  test.each([
    ['another XML document', '<x/>'],
    ['no XML at all', 'not a list'],
  ])('%s is not understood', async (_, text) => {
    expect(await reason(check(new TextEncoder().encode(text)))).toBe('not-understood');
  });

  test('a list of lists that says it is a national list is not authentic', async () => {
    const list = await listOfLists({
      edit: (xml) =>
        xml.replace(`<tsl:TSLType>${LIST_OF_LISTS_TYPE}<`, `<tsl:TSLType>${NATIONAL_LIST_TYPE}<`),
    });
    expect(await reason(check(list))).toBe('not-authentic');
  });

  test.each([['0'], ['seven'], ['1.5']])('a list numbered %s is not understood', async (number) => {
    const list = await listOfLists({
      edit: (xml) =>
        xml.replace(/<tsl:TSLSequenceNumber>\d+</, `<tsl:TSLSequenceNumber>${number}<`),
    });
    expect(await reason(check(list))).toBe('not-understood');
  });

  test('a list with two next updates is not understood', async () => {
    const list = await listOfLists({
      nextUpdate: '2027-05-26T11:50:51Z',
      edit: (xml) =>
        xml.replace(
          /(<tsl:dateTime>2027-05-26T11:50:51Z<\/tsl:dateTime>)/,
          '$1<tsl:dateTime>2030-01-01T00:00:00Z</tsl:dateTime>',
        ),
    });
    expect(await reason(check(list))).toBe('not-understood');
  });
});

describe('a newer set of publishers', () => {
  const pivotAddress = (n: number) => `https://ec.europa.eu/tools/lotl/eu-lotl-pivot-${n}.xml`;

  /**
   * A pivot file `n`, signed by `signer`, naming `next` as the publishers from now on, beside
   * `signer` itself, as a real one names the certificate it is signed with.
   */
  const pivot = (
    n: number,
    signer: TestListSigner,
    next: TestListSigner,
    own: readonly TestListSigner[] = [signer, next],
  ) =>
    writeTestList({
      signer,
      territory: 'EU',
      sequence: n,
      pointers: [
        {
          territory: 'EU',
          type: LIST_OF_LISTS_TYPE,
          signers: own.map((member) => member.certificate),
        },
      ],
    });

  test('is followed through the pivot files the list names before the pinned notice', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const newest = await createTestListSigner('Newest publisher');
    const files = new Map([
      ['eu/pivot-401', await pivot(401, publisher, newer)],
      ['eu/pivot-402', await pivot(402, newer, newest)],
    ]);
    const asked: string[] = [];
    const list = await listOfLists({
      signer: newest,
      sequence: 403,
      schemeInformationUris: [
        pivotAddress(402),
        pivotAddress(401),
        PINNED_JOURNAL,
        pivotAddress(300),
      ],
    });
    expect(newerPivots(list)).toEqual([401, 402]);
    const record = await check(list, [publisher.certificate], async (name) => {
      asked.push(name);
      return files.get(name)!;
    });
    expect(record.publisher.name).toBe('Newest publisher');
    expect(asked).toEqual(['eu/pivot-401', 'eu/pivot-402']);
  });

  test('a pivot signed by anyone but the set before it is not authentic', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const list = await listOfLists({
      signer: newer,
      schemeInformationUris: [pivotAddress(401), PINNED_JOURNAL],
    });
    const forged = await pivot(401, stranger, newer);
    expect(await reason(check(list, [publisher.certificate], async () => forged))).toBe(
      'not-authentic',
    );
  });

  test('a pivot whose number is not the one the list gives is not authentic', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const list = await listOfLists({
      signer: newer,
      schemeInformationUris: [pivotAddress(401), PINNED_JOURNAL],
    });
    const other = await pivot(399, publisher, newer);
    expect(await reason(check(list, [publisher.certificate], async () => other))).toBe(
      'not-authentic',
    );
  });

  test('more newer sets than a list could name in years are not understood, and none is fetched', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const fetched: string[] = [];
    const list = await listOfLists({
      signer: newer,
      schemeInformationUris: [
        ...Array.from({ length: 17 }, (_, i) => pivotAddress(500 - i)),
        PINNED_JOURNAL,
      ],
    });
    expect(
      await reason(
        check(list, [publisher.certificate], async (name) => {
          fetched.push(name);
          throw new Error('not served');
        }),
      ),
    ).toBe('not-understood');
    expect(fetched).toEqual([]);
  });

  test('a pivot that doesn’t name its own signer in its set is not authentic', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const list = await listOfLists({
      signer: newer,
      schemeInformationUris: [pivotAddress(401), PINNED_JOURNAL],
    });
    const file = await pivot(401, publisher, newer, [newer]);
    expect(await reason(check(list, [publisher.certificate], async () => file))).toBe(
      'not-authentic',
    );
  });

  test('a pivot signed by a certificate that has expired since still leads to the next set', async () => {
    const expired = await createTestListSigner('Expired publisher', { validityDays: -0.5 });
    const newer = await createTestListSigner('Newer publisher');
    const list = await listOfLists({
      signer: newer,
      schemeInformationUris: [pivotAddress(401), PINNED_JOURNAL],
    });
    const file = await pivot(401, expired, newer);
    expect((await check(list, [expired.certificate], async () => file)).publisher.name).toBe(
      'Newer publisher',
    );
  });

  test('a list that names newer sets is checked only through them, even signed by the pinned set', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const list = await listOfLists({ schemeInformationUris: [pivotAddress(401), PINNED_JOURNAL] });
    const file = await pivot(401, publisher, newer, [newer]);
    expect(await reason(check(list, [publisher.certificate], async () => file))).toBe(
      'not-authentic',
    );
  });

  test('a list that doesn’t name the pinned notice is not authentic', async () => {
    const list = await listOfLists({ schemeInformationUris: ['https://example.org/notice'] });
    expect(await reason(check(list))).toBe('not-authentic');
  });

  describe('the set a list that checked leads to', () => {
    const NEWER_NOTICE = 'https://eur-lex.europa.eu/eli/C/2027/1/oj';
    const from = (bytes: Uint8Array, set: PublisherSet, fetch = noFetch) =>
      authenticateListOfLists(bytes, { set, fetch, refreshedAt: NOW });

    test('starts at the newest pivot file it names, and a later list is checked from there', async () => {
      const newer = await createTestListSigner('Newer publisher');
      const file = await pivot(401, publisher, newer);
      const first = await from(
        await listOfLists({
          signer: newer,
          sequence: 2,
          schemeInformationUris: [pivotAddress(401), PINNED_JOURNAL],
        }),
        pinnedPublisherSet([publisher.certificate]),
        async () => file,
      );
      expect(first.set.uri).toBe(pivotAddress(401));
      expect(first.set.signers).toEqual([publisher.certificate, newer.certificate]);

      // Later lists start there: one that names it is checked without the pivot file, and one
      // signed by the older set, naming only the pinned notice, goes back and is refused.
      const later = await listOfLists({
        signer: newer,
        sequence: 3,
        schemeInformationUris: [pivotAddress(401), PINNED_JOURNAL],
      });
      expect((await from(later, first.set)).record.sequence).toBe(3);
      const older = await listOfLists({ sequence: 999 });
      expect(await reason(from(older, first.set))).toBe('not-authentic');
      expect((await from(older, pinnedPublisherSet([publisher.certificate]))).record.sequence).toBe(
        999,
      );
    });

    test('at a newer notice, starts there, with the set of the pivot file after it', async () => {
      const newer = await createTestListSigner('Newer publisher');
      const file = await pivot(401, publisher, newer);
      const first = await from(
        await listOfLists({
          signer: newer,
          schemeInformationUris: [NEWER_NOTICE, pivotAddress(401), PINNED_JOURNAL],
        }),
        pinnedPublisherSet([publisher.certificate]),
        async () => file,
      );
      expect(first.set).toEqual({
        uri: NEWER_NOTICE,
        signers: [publisher.certificate, newer.certificate],
      });
      // A later list that names only the newer notice is checked from its set.
      const later = await listOfLists({ signer: newer, schemeInformationUris: [NEWER_NOTICE] });
      expect((await from(later, first.set)).record.publisher.name).toBe('Newer publisher');
    });

    test('stays where it was when the list names nothing newer', async () => {
      const set = pinnedPublisherSet([publisher.certificate]);
      expect((await from(await listOfLists(), set)).set).toBe(set);
    });
  });

  test('pivots named after the pinned notice are older sets, and never followed', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const list = await listOfLists({
      signer: newer,
      schemeInformationUris: [PINNED_JOURNAL, pivotAddress(401)],
    });
    expect(newerPivots(list)).toEqual([]);
    expect(
      await reason(check(list, [publisher.certificate], async () => pivot(401, publisher, newer))),
    ).toBe('not-authentic');
  });
});

describe('a national list', () => {
  let lotl: Awaited<ReturnType<typeof check>>;
  beforeAll(async () => {
    lotl = await check(await listOfLists());
  });

  test('signed by a certificate the list of lists gives, which has expired, is not authentic', async () => {
    const expired = await createTestListSigner('Expired national', { validityDays: -0.5 });
    const named = await check(
      await listOfLists({
        pointers: [
          { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
          { territory: 'AT', type: NATIONAL_LIST_TYPE, signers: [expired.certificate] },
        ],
      }),
    );
    const list = await writeTestList({ signer: expired, territory: 'AT' });
    expect(await reason(checkNationalList(list, named, 'AT', NOW))).toBe('not-authentic');
  });

  test('is read when a certificate the list of lists gives for its country signed it', async () => {
    const record = await checkNationalList(
      await writeTestList({
        signer: national,
        territory: 'AT',
        sequence: 7,
        services: [
          service({
            records: [
              { from: '2010-03-01T00:00:00Z', status: 'undersupervision' },
              { from: '2016-07-01T00:00:00Z', for: ['signatures'] },
            ],
          }),
        ],
      }),
      lotl,
      'AT',
      NOW,
    );
    expect(record).toMatchObject({
      list: 'eu/AT',
      source: { name: 'EU trusted list (AT)', country: 'AT' },
      sequence: 7,
      pointers: [],
    });
    const [listed] = record.services;
    expect(listed!.provider.names).toEqual([{ lang: 'en', value: 'Test provider' }]);
    expect(listed!.records.map((entry) => [entry.status.slice(STATUS.length), entry.from])).toEqual(
      [
        ['granted', '2016-07-01T00:00:00.000Z'],
        ['undersupervision', '2010-03-01T00:00:00.000Z'],
      ],
    );
    expect(listed!.records[0]!.identity.certificates).toEqual([toBase64(authority)]);
    expect(listed!.records[1]!.identity.certificates).toEqual([]);
    expect(listed!.records[1]!.identity.keyIdentifiers).toHaveLength(1);
  });

  test("signed by the list of lists' publisher instead is not authentic", async () => {
    const list = await writeTestList({ signer: publisher, territory: 'AT', services: [service()] });
    expect(await reason(checkNationalList(list, lotl, 'AT', NOW))).toBe('not-authentic');
  });

  test("another country's list in its place is not authentic", async () => {
    const list = await writeTestList({ signer: national, territory: 'BE', services: [service()] });
    expect(await reason(checkNationalList(list, lotl, 'AT', NOW))).toBe('not-authentic');
  });

  test('a country the list of lists does not name is not authentic', async () => {
    const list = await writeTestList({ signer: national, territory: 'BE', services: [service()] });
    expect(await reason(checkNationalList(list, lotl, 'BE', NOW))).toBe('not-authentic');
  });

  test('in a version of the format this reader does not know is not understood', async () => {
    const list = await writeTestList({
      signer: national,
      territory: 'AT',
      services: [service()],
      edit: (xml) => xml.replace('TSLVersionIdentifier>6<', 'TSLVersionIdentifier>7<'),
    });
    expect(await reason(checkNationalList(list, lotl, 'AT', NOW))).toBe('not-understood');
  });

  test.each([
    ['Critical="true"', ['Unknown']],
    ['Critical="1"', ['Unknown']],
    ['Critical=" true "', ['Unknown']],
    ['Critical="yes"', ['Unknown']],
    ['Critical="false"', []],
    ['Critical="0"', []],
    ['', []],
  ])(
    'an extension this reader does not know, with %s, marks the record when critical',
    async (flag, notUnderstood) => {
      const record = await readList(
        await writeTestList({
          signer: national,
          territory: 'AT',
          services: [service()],
          extensions: `<tsl:Extension ${flag}><x:Unknown xmlns:x="urn:example:unknown">1</x:Unknown></tsl:Extension>`,
        }),
        {
          list: 'eu/AT',
          type: NATIONAL_LIST_TYPE,
          territory: 'AT',
          signers: [national.certificate],
        },
        NOW,
      );
      expect(record.services[0]!.records[0]!.notUnderstood).toEqual(notUnderstood);
    },
  );

  const QC_WITH_QSCD = 'http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/QCWithQSCD';
  /** A Qualifications extension with one qualifier, over `criterion`. */
  const qualificationsXml = (critical: boolean, criterion: string) =>
    `<tsl:Extension Critical="${critical}"><q:Qualifications xmlns:q="http://uri.etsi.org/TrstSvc/SvcInfoExt/eSigDir-1999-93-EC-TrustedList/#"><q:QualificationElement><q:Qualifiers><q:Qualifier uri="${QC_WITH_QSCD}"/></q:Qualifiers><q:CriteriaList assert="atLeastOne">${criterion}</q:CriteriaList></q:QualificationElement></q:Qualifications></tsl:Extension>`;
  const KNOWN_CRITERION =
    '<q:KeyUsage><q:KeyUsageBit name="nonRepudiation">true</q:KeyUsageBit></q:KeyUsage>';
  const UNKNOWN_CRITERION = '<q:SomethingNew>1</q:SomethingNew>';
  const recordWith = async (extensions: string) =>
    (
      await readList(
        await writeTestList({
          signer: national,
          territory: 'AT',
          services: [service()],
          extensions,
        }),
        {
          list: 'eu/AT',
          type: NATIONAL_LIST_TYPE,
          territory: 'AT',
          signers: [national.certificate],
        },
        NOW,
      )
    ).services[0]!.records[0]!;

  test('qualifications it reads keep their criteria, and whether they are critical', async () => {
    const record = await recordWith(
      qualificationsXml(false, KNOWN_CRITERION) + qualificationsXml(true, KNOWN_CRITERION),
    );
    expect(record.notUnderstood).toEqual([]);
    expect(record.qualifications).toEqual(
      [false, true].map((critical) => ({
        qualifiers: [QC_WITH_QSCD],
        critical,
        criteria: {
          assert: 'atLeastOne',
          keyUsage: [[{ name: 'nonRepudiation', value: true }]],
          policies: [],
          subjectAttributes: [],
          extendedKeyUsage: [],
          nested: [],
        },
      })),
    );
  });

  test.each([
    { critical: true, notUnderstood: ['Qualifications'] },
    { critical: false, notUnderstood: [] },
  ])(
    'qualifications it cannot read keep their qualifiers, and mark the record only when critical ($critical)',
    async ({ critical, notUnderstood }) => {
      const record = await recordWith(
        qualificationsXml(critical, UNKNOWN_CRITERION) + qualificationsXml(false, KNOWN_CRITERION),
      );
      expect(record.notUnderstood).toEqual(notUnderstood);
      expect(
        record.qualifications.map(({ qualifiers, critical, criteria }) => ({
          qualifiers,
          critical,
          read: criteria !== null,
        })),
      ).toEqual([
        { qualifiers: [QC_WITH_QSCD], critical, read: false },
        { qualifiers: [QC_WITH_QSCD], critical: false, read: true },
      ]);
    },
  );

  test('a time written in another form than the lists use is not understood', async () => {
    const list = await writeTestList({
      signer: national,
      territory: 'AT',
      services: [service()],
      edit: (xml) =>
        xml.replace(
          /<tsl:StatusStartingTime>[^<]+</,
          '<tsl:StatusStartingTime>2016-07-01T02:00:00+02:00<',
        ),
    });
    expect(await reason(checkNationalList(list, lotl, 'AT', NOW))).toBe('not-understood');
  });
});
