import { beforeAll, describe, expect, test } from 'vitest';
import {
  createTestCertificateAuthority,
  createTestTimestampAuthority,
  type TestCertificateAuthority,
  type TestSigner,
  type TrustAnchors,
  type TrustPort,
  type TrustRequest,
} from '@embedpdf/core-signature';

import { euTrustedLists } from '../src/eu';
import { derChildrenOf, derElementAt } from '../src/der';
import { LIST_OF_LISTS_TYPE, NATIONAL_LIST_TYPE } from '../src/eu/read-list';
import {
  createTestListSigner,
  createTestTrustList,
  testTrustListOf,
  writeTestList,
  type TestListSigner,
  type TestTrustedService,
} from '../src/eu/test-list';
import { testCertificate, testKeys } from './helpers/certificates';

const QC = 'http://uri.etsi.org/TrstSvc/Svctype/CA/QC';
const iso = (ms: number) => new Date(ms).toISOString();

let estonian: TestCertificateAuthority;
let signer: TestSigner;

beforeAll(async () => {
  estonian = await createTestCertificateAuthority({ country: 'EE' });
  signer = await estonian.issueSigner({ commonName: 'Ada Lovelace' });
});

const qualified = (overrides: Partial<TestTrustedService> = {}): TestTrustedService => ({
  country: 'EE',
  provider: 'Estonian provider',
  name: 'Qualified certificates',
  type: 'CA/QC',
  certificate: estonian.certificate,
  ...overrides,
});

const askFor = (
  port: TrustPort,
  request: Partial<TrustRequest> & Pick<TrustRequest, 'certificate'>,
): Promise<TrustAnchors> =>
  port.trustAnchors!({
    use: 'signatures',
    at: new Date().toISOString(),
    atKind: 'now',
    check: {},
    candidates: [],
    ...request,
  });

/** A port over test lists of `services`, and the list names it fetched. */
async function portOver(
  services: TestTrustedService[],
  options: Omit<Parameters<typeof euTrustedLists>[0], 'fetch'> = {},
) {
  const lists = await createTestTrustList({ services });
  const fetched: string[] = [];
  const port = euTrustedLists({
    fetch: (list) => (fetched.push(list), lists.fetch(list)),
    publishers: lists.publishers,
    ...options,
  });
  return { port, fetched, lists };
}

describe('which list a check loads', () => {
  test("a signer's: its issuer's country, and only that list", async () => {
    const { port, fetched } = await portOver([qualified(), qualified({ country: 'LV' })]);
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toHaveLength(1);
    expect(fetched).toEqual(['eu/list-of-lists', 'eu/EE']);
  });

  test("a timestamp authority's: its own country, whatever the signer's", async () => {
    const stamping = await createTestTimestampAuthority({ country: 'FR' });
    const { port, fetched } = await portOver([
      qualified(),
      {
        country: 'FR',
        provider: 'French provider',
        type: 'TSA/QTST',
        certificate: stamping.certificate,
      },
    ]);
    const answer = await askFor(port, { use: 'timestamps', certificate: stamping.certificate });
    expect(answer.anchors.map((anchor) => anchor.uses)).toEqual([['timestamps']]);
    expect(answer.anchors[0]!.source).toMatchObject({ country: 'FR', provider: 'French provider' });
    expect(fetched).toEqual(['eu/list-of-lists', 'eu/FR']);
  });

  test("a timestamp authority's own country, not its issuer's", async () => {
    const [unitKeys, issuerKeys] = await Promise.all([testKeys(), testKeys()]);
    const unit = await testCertificate({
      subject: { country: 'FR', commonName: 'French timestamp unit' },
      issuer: { country: 'DE', commonName: 'German authority' },
      publicKey: unitKeys.publicKey,
      signingKey: issuerKeys.privateKey,
    });
    const { port, fetched } = await portOver([
      qualified({ country: 'DE' }),
      { country: 'FR', provider: 'French provider', type: 'TSA/QTST', certificate: unit },
    ]);
    const answer = await askFor(port, { use: 'timestamps', certificate: unit });
    expect(answer.anchors).toHaveLength(1);
    expect(fetched).toEqual(['eu/list-of-lists', 'eu/FR']);
  });

  test('Greece is EL on the lists, and the United Kingdom UK', async () => {
    const greek = await createTestCertificateAuthority({ country: 'GR' });
    const greekSigner = await greek.issueSigner();
    const { port, fetched } = await portOver([
      qualified({ country: 'EL', certificate: greek.certificate }),
    ]);
    expect((await askFor(port, { certificate: greekSigner.certificate })).anchors).toHaveLength(1);
    expect(fetched).toEqual(['eu/list-of-lists', 'eu/EL']);
  });

  test('a certificate that names no country loads nothing', async () => {
    const nameless = await createTestCertificateAuthority();
    const { port, fetched } = await portOver([qualified()]);
    const answer = await askFor(port, { certificate: (await nameless.issueSigner()).certificate });
    expect(answer).toEqual({ anchors: [], missing: [] });
    expect(fetched).toEqual([]);
  });

  test('countries named up front are loaded on the first check, and no others', async () => {
    const { port, fetched } = await portOver(
      [qualified(), qualified({ country: 'LV' }), qualified({ country: 'LT' })],
      { countries: ['EE', 'LV'] },
    );
    await askFor(port, { certificate: signer.certificate });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([...fetched].sort()).toEqual(['eu/EE', 'eu/LV', 'eu/list-of-lists']);
  });

  test('a country not named up front is a gap, not an answer', async () => {
    const { port, fetched } = await portOver([qualified()], { countries: ['LV'] });
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toEqual([
      {
        source: { kind: 'trust-list', name: 'EU trusted list (EE)', list: 'eu/EE' },
        reason: 'not-loaded',
        detail: 'EE is not among the countries loaded',
      },
    ]);
    expect(fetched).not.toContain('eu/EE');
  });

  test("'all' loads every list on the first check", async () => {
    const { port, fetched } = await portOver(
      [qualified(), qualified({ country: 'LV' }), qualified({ country: 'LT' })],
      { countries: 'all' },
    );
    await askFor(port, { certificate: signer.certificate });
    await new Promise((resolve) => setTimeout(resolve, 50));
    expect([...fetched].sort()).toEqual(['eu/EE', 'eu/LT', 'eu/LV', 'eu/list-of-lists']);
  });

  test('a list is fetched once, however many checks ask for it at once', async () => {
    const { port, fetched } = await portOver([qualified()]);
    await Promise.all(
      Array.from({ length: 5 }, () => askFor(port, { certificate: signer.certificate })),
    );
    expect(fetched).toEqual(['eu/list-of-lists', 'eu/EE']);
  });
});

describe('what a list vouches for', () => {
  test('one anchor per dated record that counts, with its period', async () => {
    const { port } = await portOver([
      qualified({
        records: [
          { from: '2012-01-01T00:00:00Z', status: 'accredited' },
          { from: '2017-01-01T00:00:00Z', for: ['signatures'] },
          { from: '2020-01-01T00:00:00Z', status: 'withdrawn' },
        ],
      }),
    ]);
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors.map((anchor) => anchor.periods)).toEqual([
      [{ from: '2017-01-01T00:00:00.000Z', until: '2020-01-01T00:00:00.000Z' }],
      [{ from: '2012-01-01T00:00:00.000Z', until: '2016-06-30T22:00:00.000Z' }],
    ]);
    for (const anchor of answer.anchors) {
      expect(Array.from(anchor.certificate)).toEqual(Array.from(estonian.certificate));
      expect(anchor.uses).toEqual(['signatures', 'certification']);
    }
  });

  test("a certification is a signer's: the same list, the same anchors", async () => {
    const { port, fetched } = await portOver([qualified(), qualified({ country: 'LV' })]);
    const signature = await askFor(port, { certificate: signer.certificate });
    const certification = await askFor(port, {
      use: 'certification',
      certificate: signer.certificate,
    });
    expect(certification).toEqual(signature);
    expect(certification.anchors).toHaveLength(1);
    expect(fetched).toEqual(['eu/list-of-lists', 'eu/EE']);
  });

  test('a service only for website certificates vouches for no signer', async () => {
    const { port } = await portOver([
      qualified({ records: [{ from: '2017-01-01T00:00:00Z', for: ['websites'] }] }),
    ]);
    expect(await askFor(port, { certificate: signer.certificate })).toEqual({
      anchors: [],
      missing: [],
    });
  });

  test('a certificate service vouches for no timestamp', async () => {
    const { port } = await portOver([qualified()]);
    const answer = await askFor(port, { use: 'timestamps', certificate: estonian.certificate });
    expect(answer.anchors).toEqual([]);
  });

  test('a listed certificate with the name and key of the one judged is that certificate', async () => {
    const stamping = await createTestTimestampAuthority({ country: 'FR' });
    const { port } = await portOver([
      {
        country: 'FR',
        provider: 'French provider',
        type: 'TSA/QTST',
        certificate: stamping.certificate,
      },
    ]);
    const answer = await askFor(port, { use: 'timestamps', certificate: stamping.certificate });
    expect(Array.from(answer.anchors[0]!.certificate)).toEqual(Array.from(stamping.certificate));
  });

  test('a name and key match still needs a readable listed certificate', async () => {
    const stamping = await createTestTimestampAuthority({ country: 'FR' });
    const listed = stamping.certificate.slice();
    const certificate = derElementAt(listed, 0, listed.length);
    const algorithm = derChildrenOf(listed, certificate)[1]!;
    // The subject and public key still parse, but the signature algorithm does not.
    listed[derChildrenOf(listed, algorithm)[0]!.start] = 0x02;
    const { port } = await portOver([
      { country: 'FR', provider: 'French provider', type: 'TSA/QTST', certificate: listed },
    ]);
    const answer = await askFor(port, { use: 'timestamps', certificate: stamping.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toMatchObject([{ reason: 'not-understood' }]);
  });

  test('a timestamp service vouches before July 2016 by the old statuses, and after only granted', async () => {
    const stamping = await createTestTimestampAuthority({ country: 'FR' });
    const { port } = await portOver([
      {
        country: 'FR',
        provider: 'French provider',
        type: 'TSA/QTST',
        certificate: stamping.certificate,
        records: [
          { from: '2012-01-01T00:00:00Z', status: 'accredited' },
          { from: '2018-01-01T00:00:00Z', status: 'granted' },
          { from: '2021-01-01T00:00:00Z', status: 'withdrawn' },
        ],
      },
    ]);
    const answer = await askFor(port, { use: 'timestamps', certificate: stamping.certificate });
    expect(answer.anchors.map((anchor) => anchor.periods)).toEqual([
      [{ from: '2018-01-01T00:00:00.000Z', until: '2021-01-01T00:00:00.000Z' }],
      [{ from: '2012-01-01T00:00:00.000Z', until: '2016-06-30T22:00:00.000Z' }],
    ]);
  });

  describe('a timestamp unit listed by another certificate', () => {
    const subject = { country: 'FR', commonName: 'French timestamp unit' };
    const issuer = { country: 'DE', commonName: 'German authority' };

    test('with its name and its key, is the certificate judged, byte for byte', async () => {
      const [unitKeys, issuerKeys] = await Promise.all([testKeys(), testKeys()]);
      const judged = await testCertificate({
        subject,
        issuer,
        publicKey: unitKeys.publicKey,
        signingKey: issuerKeys.privateKey,
      });
      const listed = await testCertificate({
        subject,
        issuer: subject,
        publicKey: unitKeys.publicKey,
        signingKey: unitKeys.privateKey,
      });
      const { port } = await portOver([
        { country: 'FR', provider: 'French provider', type: 'TSA/QTST', certificate: listed },
      ]);
      const answer = await askFor(port, { use: 'timestamps', certificate: judged });
      expect(answer.anchors.map((anchor) => Array.from(anchor.certificate))).toEqual([
        Array.from(judged),
      ]);
    });

    test('with its name and another key, is not', async () => {
      const [unitKeys, otherKeys, issuerKeys] = await Promise.all([
        testKeys(),
        testKeys(),
        testKeys(),
      ]);
      const judged = await testCertificate({
        subject,
        issuer,
        publicKey: unitKeys.publicKey,
        signingKey: issuerKeys.privateKey,
      });
      const listed = await testCertificate({
        subject,
        issuer: subject,
        publicKey: otherKeys.publicKey,
        signingKey: otherKeys.privateKey,
      });
      const { port } = await portOver([
        { country: 'FR', provider: 'French provider', type: 'TSA/QTST', certificate: listed },
      ]);
      expect((await askFor(port, { use: 'timestamps', certificate: judged })).anchors).toEqual([]);
    });
  });

  test('a past record vouches only for the certificates with the key it names', async () => {
    const records = [
      { from: '2017-01-01T00:00:00Z', for: ['signatures' as const] },
      { from: '2020-01-01T00:00:00Z', for: ['signatures' as const] },
    ];
    const publisher = await createTestListSigner('Test list of lists');
    const national = await createTestListSigner('Test national list');
    const portWith = async (edit?: (xml: string) => string) => {
      const files = new Map([
        ['eu/list-of-lists', await listOfLists(publisher, national, ['EE'])],
        [
          'eu/EE',
          await writeTestList({
            signer: national,
            territory: 'EE',
            services: [qualified({ records })],
            ...(edit ? { edit } : {}),
          }),
        ],
      ]);
      const test = await testTrustListOf(files, [publisher.certificate]);
      return euTrustedLists({ fetch: test.fetch, publishers: test.publishers });
    };
    const periodsFrom = async (port: TrustPort) =>
      (await askFor(port, { certificate: signer.certificate })).anchors.map(
        (anchor) => anchor.periods![0]!.from,
      );

    expect(await periodsFrom(await portWith())).toEqual([
      '2020-01-01T00:00:00.000Z',
      '2017-01-01T00:00:00.000Z',
    ]);
    // The past record names another key: the service's certificate then was another one.
    const anotherKey = btoa(String.fromCharCode(...new Uint8Array(20).fill(7)));
    expect(
      await periodsFrom(
        await portWith((xml) => xml.replace(/<tsl:X509SKI>[^<]+</g, `<tsl:X509SKI>${anotherKey}<`)),
      ),
    ).toEqual(['2020-01-01T00:00:00.000Z']);
  });

  describe('a listed certificate this version can’t read', () => {
    const unreadable = (type: TestTrustedService['type']): TestTrustedService => ({
      country: 'EE',
      provider: 'Another provider',
      name: 'Unreadable',
      type,
      certificate: new Uint8Array([0x30, 0x03, 0x02, 0x01, 0x07]),
    });

    test('is a gap that names its service, for a check of its kind', async () => {
      const { port } = await portOver([unreadable('CA/QC')]);
      const answer = await askFor(port, { certificate: signer.certificate });
      expect(answer.anchors).toEqual([]);
      expect(answer.missing).toMatchObject([
        {
          source: {
            kind: 'eu-trusted-list',
            country: 'EE',
            provider: 'Another provider',
            service: 'Unreadable',
          },
          reason: 'not-understood',
          detail:
            "the service holds a certificate this version can't read, which could have vouched for any signer",
        },
      ]);
    });

    test('is a gap for a certification as for a signature', async () => {
      const { port } = await portOver([unreadable('CA/QC')]);
      expect(await askFor(port, { use: 'certification', certificate: signer.certificate })).toEqual(
        await askFor(port, { certificate: signer.certificate }),
      );
    });

    test('beside a service that vouches, still a gap', async () => {
      const { port } = await portOver([qualified(), unreadable('CA/QC')]);
      const answer = await askFor(port, { certificate: signer.certificate });
      expect(answer.anchors).toHaveLength(1);
      expect(answer.missing.map((gap) => gap.reason)).toEqual(['not-understood']);
    });

    test('is no gap for a check of another kind', async () => {
      const { port } = await portOver([qualified(), unreadable('TSA/QTST')]);
      const answer = await askFor(port, { certificate: signer.certificate });
      expect(answer.missing).toEqual([]);
    });
  });

  test('a service whose history is out of order is a gap for a certification too', async () => {
    const { port } = await portOver([
      qualified({ records: [{ from: '2020-01-01T00:00:00Z' }, { from: '2017-01-01T00:00:00Z' }] }),
    ]);
    const certification = await askFor(port, {
      use: 'certification',
      certificate: signer.certificate,
    });
    expect(certification.anchors).toEqual([]);
    expect(certification.missing).toMatchObject([
      { reason: 'not-understood', detail: expect.stringMatching(/history is out of order/) },
    ]);
  });

  test('a service the signer has nothing to do with gives no anchor', async () => {
    const other = await createTestCertificateAuthority({ country: 'EE', commonName: 'Another CA' });
    const { port } = await portOver([qualified({ certificate: other.certificate })]);
    expect((await askFor(port, { certificate: signer.certificate })).anchors).toEqual([]);
  });

  test.each([
    { critical: true, anchors: 0, gaps: ['not-understood'] },
    { critical: false, anchors: 1, gaps: [] },
  ])(
    'qualifications whose criteria this version cannot read: a gap only when critical ($critical)',
    async ({ critical, anchors, gaps }) => {
      const publisher = await createTestListSigner('Test list of lists');
      const national = await createTestListSigner('Test national list');
      const files = new Map([
        ['eu/list-of-lists', await listOfLists(publisher, national, ['EE'])],
        [
          'eu/EE',
          await writeTestList({
            signer: national,
            territory: 'EE',
            services: [qualified()],
            extensions: `<tsl:Extension Critical="${critical}"><q:Qualifications xmlns:q="http://uri.etsi.org/TrstSvc/SvcInfoExt/eSigDir-1999-93-EC-TrustedList/#"><q:QualificationElement><q:Qualifiers><q:Qualifier uri="http://uri.etsi.org/TrstSvc/TrustedList/SvcInfoExt/QCWithQSCD"/></q:Qualifiers><q:CriteriaList assert="all"><q:SomethingNew>1</q:SomethingNew></q:CriteriaList></q:QualificationElement></q:Qualifications></tsl:Extension>`,
          }),
        ],
      ]);
      const test = await testTrustListOf(files, [publisher.certificate]);
      const port = euTrustedLists({ fetch: test.fetch, publishers: test.publishers });
      const answer = await askFor(port, { certificate: signer.certificate });
      expect(answer.anchors).toHaveLength(anchors);
      expect(answer.missing.map((gap) => gap.reason)).toEqual(gaps);
    },
  );

  test('a record with a restriction this version does not read is a gap, never an anchor', async () => {
    const lists = await createTestTrustList({ services: [qualified()] });
    const publisher = await createTestListSigner('Test list of lists');
    const national = await createTestListSigner('Test national list');
    const files = new Map(lists.files);
    files.set('eu/list-of-lists', await listOfLists(publisher, national, ['EE']));
    files.set(
      'eu/EE',
      await writeTestList({
        signer: national,
        territory: 'EE',
        services: [qualified({ records: [{ from: '2017-01-01T00:00:00Z', for: ['signatures'] }] })],
        extensions:
          '<tsl:Extension Critical="true"><x:Unknown xmlns:x="urn:example:unknown">1</x:Unknown></tsl:Extension>',
      }),
    );
    const test = await testTrustListOf(files, [publisher.certificate]);
    const port = euTrustedLists({ fetch: test.fetch, publishers: test.publishers });
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toMatchObject([
      {
        source: {
          kind: 'eu-trusted-list',
          country: 'EE',
          provider: 'Estonian provider',
          serviceType: QC,
        },
        reason: 'not-understood',
      },
    ]);
  });
});

async function listOfLists(
  publisher: TestListSigner,
  national: TestListSigner,
  territories: string[],
  input: { nextUpdate?: string | null; sequence?: number; issuedAt?: string } = {},
) {
  return writeTestList({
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
    ...input,
  });
}

describe('a list past its next update', () => {
  let publisher: TestListSigner;
  let national: TestListSigner;
  beforeAll(async () => {
    publisher = await createTestListSigner('Test list of lists');
    national = await createTestListSigner('Test national list');
  });

  /** A port whose Estonian list was due to be replaced an hour ago. */
  async function outOfDatePort(options: { outOfDateAllowed?: boolean } = {}) {
    const issued = Date.now() - 2 * 3600 * 1000;
    const files = new Map([
      ['eu/list-of-lists', await listOfLists(publisher, national, ['EE'])],
      [
        'eu/EE',
        await writeTestList({
          signer: national,
          territory: 'EE',
          issuedAt: iso(Math.floor(issued / 1000) * 1000),
          nextUpdate: iso(Math.floor((Date.now() - 3600 * 1000) / 1000) * 1000),
          services: [qualified()],
        }),
      ],
    ]);
    const test = await testTrustListOf(files, [publisher.certificate]);
    return euTrustedLists({ fetch: test.fetch, publishers: test.publishers, ...options });
  }

  test('is a gap by default', async () => {
    const answer = await askFor(await outOfDatePort(), { certificate: signer.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toMatchObject([
      {
        source: { kind: 'trust-list', name: 'EU trusted list (EE)', list: 'eu/EE' },
        reason: 'out-of-date',
      },
    ]);
  });

  test('is six months after it was issued at the latest, whatever it says', async () => {
    const issued = Math.floor(Date.now() / 1000) * 1000 - 200 * 24 * 3600 * 1000;
    const files = new Map([
      ['eu/list-of-lists', await listOfLists(publisher, national, ['EE'])],
      [
        'eu/EE',
        await writeTestList({
          signer: national,
          territory: 'EE',
          issuedAt: iso(issued),
          nextUpdate: '2099-01-01T00:00:00Z',
          services: [qualified()],
        }),
      ],
    ]);
    const lists = await testTrustListOf(files, [publisher.certificate]);
    const port = euTrustedLists({ fetch: lists.fetch, publishers: lists.publishers });
    const answer = await askFor(port, { certificate: signer.certificate });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing.map((gap) => gap.reason)).toEqual(['out-of-date']);
  });

  test('is a gap by default, also for a time a timestamp proves before its next update', async () => {
    const answer = await askFor(await outOfDatePort(), {
      certificate: signer.certificate,
      at: iso(Date.now() - 1.5 * 3600 * 1000),
      atKind: 'timestamp',
    });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing.map((gap) => gap.reason)).toEqual(['out-of-date']);
  });

  test('allowed, still a gap for the present time', async () => {
    const answer = await askFor(await outOfDatePort({ outOfDateAllowed: true }), {
      certificate: signer.certificate,
    });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing.map((gap) => gap.reason)).toEqual(['out-of-date']);
  });

  test('allowed, still a gap for a time a timestamp proves after its next update', async () => {
    const answer = await askFor(await outOfDatePort({ outOfDateAllowed: true }), {
      certificate: signer.certificate,
      at: iso(Date.now() - 0.5 * 3600 * 1000),
      atKind: 'timestamp',
    });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing.map((gap) => gap.reason)).toEqual(['out-of-date']);
  });

  test('allowed, still a gap for an earlier time no timestamp proves', async () => {
    const answer = await askFor(await outOfDatePort({ outOfDateAllowed: true }), {
      certificate: signer.certificate,
      at: iso(Date.now() - 1.5 * 3600 * 1000),
      atKind: 'now',
    });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing.map((gap) => gap.reason)).toEqual(['out-of-date']);
  });

  test('allowed, counts for a time a timestamp proves before its next update, up to it', async () => {
    const answer = await askFor(await outOfDatePort({ outOfDateAllowed: true }), {
      certificate: signer.certificate,
      at: iso(Date.now() - 1.5 * 3600 * 1000),
      atKind: 'timestamp',
    });
    expect(answer.anchors).toHaveLength(1);
    const until = answer.anchors[0]!.periods![0]!.until!;
    expect(Date.parse(until)).toBeLessThan(Date.now() - 3500 * 1000);
    expect(answer.missing.map((gap) => gap.reason)).toEqual(['out-of-date']);
  });

  test('the list of lists past its next update is a gap, allowed or not', async () => {
    const issued = Math.floor((Date.now() - 2 * 3600 * 1000) / 1000) * 1000;
    const files = new Map([
      [
        'eu/list-of-lists',
        await listOfLists(publisher, national, ['EE'], {
          issuedAt: iso(issued),
          nextUpdate: iso(issued + 3600 * 1000),
        }),
      ],
      [
        'eu/EE',
        await writeTestList({ signer: national, territory: 'EE', services: [qualified()] }),
      ],
    ]);
    const test = await testTrustListOf(files, [publisher.certificate]);
    const port = euTrustedLists({
      fetch: test.fetch,
      publishers: test.publishers,
      outOfDateAllowed: true,
    });
    const answer = await askFor(port, {
      certificate: signer.certificate,
      at: iso(issued + 60 * 1000),
      atKind: 'timestamp',
    });
    expect(answer.anchors).toEqual([]);
    expect(answer.missing).toMatchObject([
      {
        source: { kind: 'trust-list', name: 'EU list of trusted lists', list: 'eu/list-of-lists' },
        reason: 'out-of-date',
      },
    ]);
  });
});

describe('a relay that answers wrongly', () => {
  let publisher: TestListSigner;
  let national: TestListSigner;
  let stranger: TestListSigner;
  beforeAll(async () => {
    [publisher, national, stranger] = await Promise.all([
      createTestListSigner('Test list of lists'),
      createTestListSigner('Test national list'),
      createTestListSigner('Someone else'),
    ]);
  });

  async function answerFor(estonianList: () => Promise<Uint8Array>) {
    const lotl = await listOfLists(publisher, national, ['EE', 'LV']);
    const port = euTrustedLists({
      fetch: async (list) => {
        if (list === 'eu/list-of-lists') return lotl;
        if (list === 'eu/EE') return estonianList();
        throw new Error('404');
      },
      publishers: [publisher.certificate],
    });
    return askFor(port, { certificate: signer.certificate });
  }

  test.each([
    ['fails', async () => Promise.reject(new Error('502 Bad Gateway')), 'not-loaded'],
    [
      'answers what is not XML',
      async () => new TextEncoder().encode('{"oops":true}'),
      'not-understood',
    ],
    [
      'answers a list signed by someone else',
      () => writeTestList({ signer: stranger, territory: 'EE', services: [qualified()] }),
      'not-authentic',
    ],
    [
      "answers another country's list",
      () => writeTestList({ signer: national, territory: 'LV', services: [qualified()] }),
      'not-authentic',
    ],
    ['answers the list of lists', () => listOfLists(publisher, national, ['EE']), 'not-authentic'],
  ])('a relay that %s gives a gap, never an anchor', async (_name, answer, reason) => {
    const result = await answerFor(answer as () => Promise<Uint8Array>);
    expect(result.anchors).toEqual([]);
    expect(result.missing).toMatchObject([
      { source: { kind: 'trust-list', name: 'EU trusted list (EE)', list: 'eu/EE' }, reason },
    ]);
  });
});
