import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  buildDetachedCms,
  createTestCertificateAuthority,
  validateChain,
  type TestCertificateAuthority,
  type TestSigner,
  type TrustPort,
} from '@embedpdf/core-signature';

import { trustList, type TrustListSnapshot } from '../src';
import { createTestTrustList, readEuTrustedLists } from '../src/eu';
import { readSnapshot } from '../src/trust-list';

const DAY = 24 * 3600 * 1000;
const digest = new Uint8Array(32).map((_, i) => (i * 3 + 1) & 0xff);

let estonian: TestCertificateAuthority;
let latvian: TestCertificateAuthority;
let signer: TestSigner;
let latvianSigner: TestSigner;
let snapshot: TrustListSnapshot;

beforeAll(async () => {
  [estonian, latvian] = await Promise.all([
    createTestCertificateAuthority({ country: 'EE' }),
    createTestCertificateAuthority({ country: 'LV' }),
  ]);
  [signer, latvianSigner] = await Promise.all([estonian.issueSigner(), latvian.issueSigner()]);
  const lists = await createTestTrustList({
    services: [
      {
        country: 'EE',
        provider: 'Estonian provider',
        type: 'CA/QC',
        certificate: estonian.certificate,
      },
      {
        country: 'LV',
        provider: 'Latvian provider',
        type: 'CA/QC',
        certificate: latvian.certificate,
      },
    ],
  });
  // As a server writes it and a page reads it: through JSON.
  snapshot = JSON.parse(
    JSON.stringify(await readEuTrustedLists({ fetch: lists.fetch, publishers: lists.publishers })),
  );
});

afterEach(() => {
  vi.useRealTimers();
});

const verdictFor = async (port: TrustPort, who: TestSigner, issuer: TestCertificateAuthority) =>
  validateChain(
    await buildDetachedCms({
      digest,
      hash: 'sha256',
      profile: 'cades-b',
      signer: { ...who, certificateChain: [who.certificate, issuer.certificate] },
    }),
    port,
  );

describe('a snapshot read on a server', () => {
  test('holds the list of lists and every national list, checked', () => {
    expect(snapshot.version).toBe(1);
    expect(snapshot.lists.map((list) => list.list)).toEqual(['eu/list-of-lists', 'eu/EE', 'eu/LV']);
    expect(snapshot.failed).toEqual([]);
  });

  test('read for some countries holds only theirs', async () => {
    const lists = await createTestTrustList({
      services: [
        { country: 'EE', provider: 'E', type: 'CA/QC', certificate: estonian.certificate },
        { country: 'LV', provider: 'L', type: 'CA/QC', certificate: latvian.certificate },
      ],
    });
    const some = await readEuTrustedLists({ ...lists, countries: ['ee'] });
    expect(some.lists.map((list) => list.list)).toEqual(['eu/list-of-lists', 'eu/EE']);
  });

  test('names a list it could not read in `failed`', async () => {
    const lists = await createTestTrustList({
      services: [
        { country: 'EE', provider: 'E', type: 'CA/QC', certificate: estonian.certificate },
      ],
    });
    const failing = await readEuTrustedLists({
      fetch: async (list) => {
        if (list === 'eu/EE') throw new Error('connection reset');
        return lists.fetch(list);
      },
      publishers: lists.publishers,
    });
    expect(failing.lists.map((list) => list.list)).toEqual(['eu/list-of-lists']);
    expect(failing.failed).toEqual([
      { list: 'eu/EE', reason: 'not-loaded', detail: 'connection reset' },
    ]);
  });

  test('trusts a signer through it, and says no signature was checked on the page', async () => {
    const verdict = await verdictFor(trustList(snapshot), signer, estonian);
    expect(verdict.status).toBe('trusted');
    expect(verdict.trustedThrough).toMatchObject({
      kind: 'eu-trusted-list',
      country: 'EE',
      provider: 'Estonian provider',
      publisherChecked: false,
    });
  });

  test('a list it failed to read is a gap', async () => {
    const without: TrustListSnapshot = {
      ...snapshot,
      lists: snapshot.lists.filter((list) => list.list !== 'eu/EE'),
      failed: [{ list: 'eu/EE', reason: 'not-authentic', detail: 'the signature does not match' }],
    };
    const verdict = await verdictFor(trustList(without), signer, estonian);
    expect(verdict.status).toBe('unknown');
    expect(verdict.gaps).toMatchObject([
      {
        source: { kind: 'trust-list', name: 'EU trusted list (EE)', list: 'eu/EE' },
        reason: 'not-authentic',
      },
    ]);
  });

  test('a list whose signer the list of lists no longer names is a gap', async () => {
    const stale: TrustListSnapshot = {
      ...snapshot,
      lists: snapshot.lists.map((list) =>
        list.list === 'eu/EE'
          ? { ...list, publisher: { ...list.publisher, sha256: '0'.repeat(64) } }
          : list,
      ),
    };
    const verdict = await verdictFor(trustList(stale), signer, estonian);
    expect(verdict.status).toBe('unknown');
    expect(verdict.gaps).toMatchObject([
      {
        source: { kind: 'trust-list', list: 'eu/EE' },
        reason: 'not-authentic',
        detail: 'the list of lists no longer names the certificate that signed this list',
      },
    ]);
  });

  test.each([
    ['the list of lists', 'eu/list-of-lists', 'EU list of trusted lists'],
    ["a country's list", 'eu/EE', 'EU trusted list (EE)'],
  ])(
    '%s whose signer’s certificate has run out since it was read is a gap',
    async (_, list, name) => {
      const expired: TrustListSnapshot = {
        ...snapshot,
        lists: snapshot.lists.map((record) =>
          record.list === list
            ? { ...record, publisher: { ...record.publisher, notAfter: '2026-01-01T00:00:00Z' } }
            : record,
        ),
      };
      const verdict = await verdictFor(trustList(expired), signer, estonian);
      expect(verdict.status).toBe('unknown');
      expect(verdict.gaps).toMatchObject([
        {
          source: { kind: 'trust-list', name, list },
          reason: 'not-authentic',
          detail: 'the certificate that signed this list expired at 2026-01-01T00:00:00.000Z',
        },
      ]);
    },
  );

  test('a country the list of lists names twice is a gap, and only that country', async () => {
    const twice: TrustListSnapshot = {
      ...snapshot,
      lists: snapshot.lists.map((list) => {
        if (list.list !== 'eu/list-of-lists') return list;
        const estonia = list.pointers.find((pointer) => pointer.territory === 'EE')!;
        return { ...list, pointers: [...list.pointers, { ...estonia, address: 'https://x.ee/' }] };
      }),
    };
    const port = trustList(twice);
    expect((await verdictFor(port, signer, estonian)).gaps).toMatchObject([
      {
        source: { kind: 'trust-list', list: 'eu/EE' },
        reason: 'not-understood',
        detail: 'the list of lists names two lists for EE',
      },
    ]);
    expect((await verdictFor(port, latvianSigner, latvian)).status).toBe('trusted');
  });

  test('a service whose history is out of order is a gap, never an anchor', async () => {
    const misordered: TrustListSnapshot = {
      ...snapshot,
      lists: snapshot.lists.map((list) =>
        list.list === 'eu/EE'
          ? {
              ...list,
              services: list.services.map((service) => ({
                ...service,
                records: [
                  service.records[0]!,
                  { ...service.records[0]!, from: '2020-01-01T00:00:00.000Z' },
                ],
              })),
            }
          : list,
      ),
    };
    const verdict = await verdictFor(trustList(misordered), signer, estonian);
    expect(verdict.status).toBe('unknown');
    expect(verdict.gaps).toMatchObject([
      {
        source: { kind: 'eu-trusted-list', country: 'EE' },
        reason: 'not-understood',
        detail: expect.stringMatching(/history is out of order/),
      },
    ]);
  });

  test('a current entry that starts when the newest history record does is no gap', async () => {
    const sameStart: TrustListSnapshot = {
      ...snapshot,
      lists: snapshot.lists.map((list) =>
        list.list === 'eu/EE'
          ? {
              ...list,
              services: list.services.map((service) => ({
                ...service,
                records: [
                  service.records[0]!,
                  {
                    ...service.records[0]!,
                    status: 'http://uri.etsi.org/TrstSvc/TrustedList/Svcstatus/withdrawn',
                  },
                ],
              })),
            }
          : list,
      ),
    };
    const verdict = await verdictFor(trustList(sameStart), signer, estonian);
    expect(verdict.status).toBe('trusted');
    expect(verdict.gaps).toEqual([]);
  });

  test('of another version is refused', () => {
    expect(() => readSnapshot({ ...snapshot, version: 2 })).toThrow(/version 2/);
    expect(() => trustList({ ...snapshot, version: 2 } as unknown as TrustListSnapshot)).toThrow();
  });
});

describe('a snapshot loaded by list', () => {
  const only = (names: string[]): TrustListSnapshot => ({
    version: 1,
    lists: snapshot.lists.filter((list) => names.includes(list.list)),
    failed: [],
  });

  test('loads the lists a check needs, by name', async () => {
    const asked: string[] = [];
    const port = trustList(async (list) => (asked.push(list), only([list])));
    expect((await verdictFor(port, latvianSigner, latvian)).status).toBe('trusted');
    expect(asked).toEqual(['eu/list-of-lists', 'eu/LV']);
  });

  test('keeps the last good list when a later load fails', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let failing = false;
    const port = trustList(async (list) => {
      if (failing) throw new Error('503');
      return only([list]);
    });
    expect((await verdictFor(port, signer, estonian)).status).toBe('trusted');
    failing = true;
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect((await verdictFor(port, signer, estonian)).status).toBe('trusted');
  });

  test('a list said to be refreshed later than now is loaded again all the same', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const asked: string[] = [];
    const port = trustList(async (list) => {
      asked.push(list);
      const answer = only([list]);
      answer.lists = answer.lists.map((record) => ({
        ...record,
        refreshedAt: '9999-12-31T00:00:00.000Z',
      }));
      return answer;
    });
    await verdictFor(port, signer, estonian);
    vi.setSystemTime(Date.now() + 2 * DAY);
    await verdictFor(port, signer, estonian);
    expect(asked.filter((list) => list === 'eu/EE')).toHaveLength(2);
  });

  test('never goes back to an older list', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    let older = false;
    const port = trustList(async (list) => {
      const answer = only([list]);
      if (older && list === 'eu/EE') {
        answer.lists = answer.lists.map((record) => ({
          ...record,
          sequence: record.sequence! - 1,
          services: [],
        }));
      }
      return answer;
    });
    expect((await verdictFor(port, signer, estonian)).status).toBe('trusted');
    older = true;
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect((await verdictFor(port, signer, estonian)).status).toBe('trusted');
  });
});
