import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  createTestCertificateAuthority,
  type TestCertificateAuthority,
  type TestSigner,
  type TrustPort,
} from '@embedpdf/core-signature';

import { memoryTrustListCache, type TrustListCache } from '../../src/cache';
import { euTrustedLists } from '../../src/eu';
import { PINNED_JOURNAL } from '../../src/eu/publishers';
import { LIST_OF_LISTS_TYPE, NATIONAL_LIST_TYPE } from '../../src/eu/read-list';
import {
  createTestListSigner,
  testTrustListOf,
  writeTestList,
  type TestListSigner,
  type TestTrustedService,
} from '../../src/eu/test-list';

const HOUR = 3600 * 1000;
const DAY = 24 * HOUR;

let authority: TestCertificateAuthority;
let other: TestCertificateAuthority;
let signer: TestSigner;
let otherSigner: TestSigner;
let publisher: TestListSigner;
let national: TestListSigner;
let successor: TestListSigner;

beforeAll(async () => {
  [authority, other, publisher, national, successor] = await Promise.all([
    createTestCertificateAuthority({ country: 'EE' }),
    createTestCertificateAuthority({ country: 'EE', commonName: 'Second CA' }),
    createTestListSigner('Test list of lists'),
    createTestListSigner('Test national list'),
    createTestListSigner('Next test national list'),
  ]);
  signer = await authority.issueSigner();
  otherSigner = await other.issueSigner();
});

afterEach(() => {
  vi.useRealTimers();
});

const service = (certificate: Uint8Array): TestTrustedService => ({
  country: 'EE',
  provider: 'Estonian provider',
  type: 'CA/QC',
  certificate,
});

const lotl = (
  input: { sequence?: number; nextUpdate?: string; estonia?: Uint8Array[]; type?: string } = {},
) =>
  writeTestList({
    signer: publisher,
    territory: 'EU',
    sequence: input.sequence,
    nextUpdate: input.nextUpdate,
    pointers: [
      { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] },
      {
        territory: 'EE',
        type: input.type ?? NATIONAL_LIST_TYPE,
        signers: input.estonia ?? [national.certificate],
      },
    ],
  });

const estonianList = (sequence: number, certificates: Uint8Array[], by = national) =>
  writeTestList({
    signer: by,
    territory: 'EE',
    sequence,
    services: certificates.map(service),
  });

/** A cache that keeps nothing, so a test sees only what a port holds in memory. */
const noCache: TrustListCache = { read: async () => null, keepNewer: async (copy) => copy };

/** A relay serving `files`, which a test can change, and what it was asked for. */
async function relay(files: Map<string, Uint8Array>) {
  const asked: string[] = [];
  let served = await testTrustListOf(files, [publisher.certificate]);
  return {
    asked,
    publishers: [publisher.certificate],
    fetch: async (list: string) => {
      asked.push(list);
      return served.fetch(list);
    },
    /** Serve `files` from now on. */
    serve: async (next: Map<string, Uint8Array>) => {
      served = await testTrustListOf(next, [publisher.certificate]);
    },
  };
}

const trusts = async (port: TrustPort, who: TestSigner, check: object = {}) =>
  (
    await port.trustAnchors!({
      use: 'signatures',
      at: new Date().toISOString(),
      atKind: 'now',
      check,
      certificate: who.certificate,
      candidates: [],
    })
  ).anchors.length > 0;

describe('a kept list', () => {
  test('is asked about again after a day, by its digest first', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(1, [authority.certificate])],
      ]),
    );
    const port = euTrustedLists(server);
    expect(await trusts(port, signer)).toBe(true);
    expect(server.asked).toEqual(['eu/list-of-lists', 'eu/EE']);

    server.asked.length = 0;
    vi.setSystemTime(Date.now() + DAY / 2);
    expect(await trusts(port, signer)).toBe(true);
    expect(server.asked).toEqual([]);

    vi.setSystemTime(Date.now() + DAY);
    expect(await trusts(port, signer)).toBe(true);
    expect(server.asked).toEqual(['eu/list-of-lists.sha256', 'eu/EE.sha256']);
  });

  test('is replaced by a newer list when the digest changes', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = new Map([
      ['eu/list-of-lists', await lotl()],
      ['eu/EE', await estonianList(1, [authority.certificate])],
    ]);
    const server = await relay(first);
    const port = euTrustedLists(server);
    expect(await trusts(port, otherSigner)).toBe(false);

    await server.serve(
      new Map([
        ...first,
        ['eu/EE', await estonianList(2, [authority.certificate, other.certificate])],
      ]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, otherSigner)).toBe(true);
  });

  test('answers one check from one version, also when a newer one lands during it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = new Map([
      ['eu/list-of-lists', await lotl()],
      ['eu/EE', await estonianList(1, [authority.certificate])],
    ]);
    const server = await relay(first);
    const port = euTrustedLists(server);
    const check = {};
    expect(await trusts(port, otherSigner, check)).toBe(false);

    await server.serve(
      new Map([
        ...first,
        ['eu/EE', await estonianList(2, [authority.certificate, other.certificate])],
      ]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, otherSigner, check)).toBe(false);
    expect(await trusts(port, otherSigner)).toBe(true);
  });

  test('is never replaced by an older list', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = new Map([
      ['eu/list-of-lists', await lotl()],
      ['eu/EE', await estonianList(5, [authority.certificate, other.certificate])],
    ]);
    const server = await relay(first);
    const port = euTrustedLists(server);
    expect(await trusts(port, otherSigner)).toBe(true);

    // A relay replaying an older list, signed as it was then.
    await server.serve(
      new Map([...first, ['eu/EE', await estonianList(4, [authority.certificate])]]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, otherSigner)).toBe(true);
    expect(server.asked).toContain('eu/EE.sha256');
  });

  test('is never replaced by an older list, also when the cache cannot keep it', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const first = new Map([
      ['eu/list-of-lists', await lotl()],
      ['eu/EE', await estonianList(5, [authority.certificate, other.certificate])],
    ]);
    const server = await relay(first);
    const full: TrustListCache = {
      read: async () => null,
      keepNewer: async () => {
        throw new Error('the disk is full');
      },
    };
    const port = euTrustedLists({ ...server, cache: full });
    expect(await trusts(port, otherSigner)).toBe(true);
    await server.serve(
      new Map([...first, ['eu/EE', await estonianList(4, [authority.certificate])]]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, otherSigner)).toBe(true);
  });

  test('that failed to load is asked for again after a minute, not on every check', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const server = await relay(new Map([['eu/list-of-lists', await lotl()]]));
    const port = euTrustedLists(server);
    const asks = () => server.asked.filter((list) => list === 'eu/EE').length;
    expect(await trusts(port, signer)).toBe(false);
    expect(asks()).toBe(1);
    expect(await trusts(port, signer)).toBe(false);
    expect(asks()).toBe(1);
    vi.setSystemTime(Date.now() + 61_000);
    await server.serve(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(1, [authority.certificate])],
      ]),
    );
    expect(await trusts(port, signer)).toBe(true);
    expect(asks()).toBe(2);
  });

  test('is kept when the list fetched to replace it fails its check', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(1, [authority.certificate])],
      ]),
    );
    const port = euTrustedLists({ ...server, cache: noCache });
    expect(await trusts(port, signer)).toBe(true);
    // A newer list signed by a certificate the list of lists doesn't allow.
    await server.serve(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(2, [other.certificate], successor)],
      ]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, signer)).toBe(true);
    expect(await trusts(port, otherSigner)).toBe(false);
  });

  test('keeps working when the relay fails, until its next update', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const files = new Map([
      ['eu/list-of-lists', await lotl()],
      ['eu/EE', await estonianList(1, [authority.certificate])],
    ]);
    const server = await relay(files);
    const port = euTrustedLists(server);
    expect(await trusts(port, signer)).toBe(true);
    await server.serve(new Map());
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, signer)).toBe(true);
  });
});

describe('a list of lists that drops the certificate a kept list was signed with', () => {
  test('drops that list at once and fetches it again, before it is due', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await lotl({ nextUpdate: new Date(Date.now() + HOUR).toISOString() })],
        ['eu/EE', await estonianList(999, [authority.certificate])],
      ]),
    );
    const port = euTrustedLists({ ...server, cache: noCache });
    expect(await trusts(port, signer)).toBe(true);

    // The certificate that signed Estonia's list is replaced; the list of lists is fetched again.
    await server.serve(
      new Map([
        ['eu/list-of-lists', await lotl({ sequence: 2, estonia: [successor.certificate] })],
        ['eu/EE', await estonianList(5, [other.certificate], successor)],
      ]),
    );
    vi.setSystemTime(Date.now() + 2 * HOUR);
    expect(await trusts(port, signer)).toBe(false);
    expect(await trusts(port, otherSigner)).toBe(true);
  });
});

describe('a kept list that no longer checks', () => {
  // A list of lists that says Estonia's list is now of another kind: the list kept, unchanged,
  // is no longer what it describes.
  const OTHER_TYPE = 'http://uri.etsi.org/TrstSvc/TrustedList/TSLType/EUother';

  test('is dropped when it hasn’t changed since', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const estonia = await estonianList(1, [authority.certificate]);
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', estonia],
      ]),
    );
    const port = euTrustedLists({ ...server, cache: noCache });
    expect(await trusts(port, signer)).toBe(true);
    await server.serve(
      new Map([
        ['eu/list-of-lists', await lotl({ sequence: 2, type: OTHER_TYPE })],
        ['eu/EE', estonia],
      ]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, signer)).toBe(false);
  });

  test('keeps no newer list out for being older', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(999, [authority.certificate])],
      ]),
    );
    const port = euTrustedLists({ ...server, cache: noCache });
    expect(await trusts(port, signer)).toBe(true);
    const replacement = await writeTestList({
      signer: national,
      territory: 'EE',
      sequence: 5,
      services: [service(other.certificate)],
      edit: (xml) => xml.replace(NATIONAL_LIST_TYPE, OTHER_TYPE),
    });
    await server.serve(
      new Map([
        ['eu/list-of-lists', await lotl({ sequence: 2, type: OTHER_TYPE })],
        ['eu/EE', replacement],
      ]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, signer)).toBe(false);
    expect(await trusts(port, otherSigner)).toBe(true);
  });
});

describe('a newer set of publishers', () => {
  test('once followed, is never given up for a list from an older set', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const newer = await createTestListSigner('Newer publisher');
    const PIVOT = 'https://ec.europa.eu/tools/lotl/eu-lotl-pivot-401.xml';
    const listOfLists = (
      by: TestListSigner,
      sequence: number,
      uris: string[],
      estonia: TestListSigner,
    ) =>
      writeTestList({
        signer: by,
        territory: 'EU',
        sequence,
        schemeInformationUris: uris,
        pointers: [
          { territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [by.certificate] },
          { territory: 'EE', type: NATIONAL_LIST_TYPE, signers: [estonia.certificate] },
        ],
      });
    const pivot = await writeTestList({
      signer: publisher,
      territory: 'EU',
      sequence: 401,
      pointers: [
        {
          territory: 'EU',
          type: LIST_OF_LISTS_TYPE,
          signers: [publisher.certificate, newer.certificate],
        },
      ],
    });
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await listOfLists(newer, 2, [PIVOT, PINNED_JOURNAL], national)],
        ['eu/pivot-401', pivot],
        ['eu/EE', await estonianList(1, [authority.certificate])],
      ]),
    );
    const port = euTrustedLists({ ...server, cache: noCache });
    expect(await trusts(port, signer)).toBe(true);

    // A list signed by the older set, which names only the pinned notice, and a higher number.
    await server.serve(
      new Map([
        ['eu/list-of-lists', await listOfLists(publisher, 999, [PINNED_JOURNAL], successor)],
        ['eu/pivot-401', pivot],
        ['eu/EE', await estonianList(5, [other.certificate], successor)],
      ]),
    );
    vi.setSystemTime(Date.now() + 2 * DAY);
    expect(await trusts(port, signer)).toBe(true);
    expect(await trusts(port, otherSigner)).toBe(false);
  });
});

describe('the cache', () => {
  test.each(['read', 'keepNewer'] as const)(
    'still uses a verified list if %s throws before returning a promise',
    async (method) => {
      const server = await relay(
        new Map([
          ['eu/list-of-lists', await lotl()],
          ['eu/EE', await estonianList(5, [authority.certificate])],
        ]),
      );
      const cache: TrustListCache = {
        ...noCache,
        [method]: () => {
          throw new Error('storage unavailable');
        },
      };
      const port = euTrustedLists({ ...server, cache });
      expect(await trusts(port, signer)).toBe(true);
      expect(await trusts(port, signer)).toBe(true);
      expect(server.asked.filter((list) => list === 'eu/EE')).toHaveLength(1);
    },
  );

  test('gives up a newer copy that no longer checks for the list that does', async () => {
    const cache = memoryTrustListCache();
    const first = await relay(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(999, [authority.certificate])],
      ]),
    );
    expect(await trusts(euTrustedLists({ ...first, cache, refreshSeconds: 0 }), signer)).toBe(true);

    // A new page, after the certificate that signed Estonia's list was replaced.
    const second = await relay(
      new Map([
        ['eu/list-of-lists', await lotl({ sequence: 2, estonia: [successor.certificate] })],
        ['eu/EE', await estonianList(5, [other.certificate], successor)],
      ]),
    );
    const port = euTrustedLists({ ...second, cache, refreshSeconds: 0 });
    expect(await trusts(port, signer)).toBe(false);
    expect(await trusts(port, otherSigner)).toBe(true);
    expect((await cache.read('eu/EE'))?.sequence).toBe(5);
  });

  describe('an entry whose stored fields say it is newer than it is', () => {
    const FAR = '9999-12-31T00:00:00.000Z';
    /** A cache holding Estonia's genuine list number 1, stored as number 99999 from the year 9999. */
    const hostile = async () => {
      const cache = memoryTrustListCache();
      await cache.keepNewer({
        list: 'eu/EE',
        bytes: await estonianList(1, [authority.certificate]),
        sequence: 99999,
        issuedAt: FAR,
        refreshedAt: FAR,
      });
      return cache;
    };

    test('is refreshed all the same', async () => {
      const cache = await hostile();
      const server = await relay(
        new Map([
          ['eu/list-of-lists', await lotl()],
          ['eu/EE', await estonianList(2, [other.certificate])],
        ]),
      );
      const port = euTrustedLists({ ...server, cache });
      expect(await trusts(port, otherSigner)).toBe(true);
      expect(await trusts(port, signer)).toBe(false);
    });

    test('is replaced by the newer list, which the cache then holds', async () => {
      const cache = await hostile();
      const server = await relay(
        new Map([
          ['eu/list-of-lists', await lotl()],
          ['eu/EE', await estonianList(2, [other.certificate])],
        ]),
      );
      await trusts(euTrustedLists({ ...server, cache }), otherSigner);
      expect((await cache.read('eu/EE'))?.sequence).toBe(2);
    });
  });

  test('lets a second page check without fetching', async () => {
    const cache = memoryTrustListCache();
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(1, [authority.certificate])],
      ]),
    );
    expect(await trusts(euTrustedLists({ ...server, cache }), signer)).toBe(true);
    server.asked.length = 0;
    expect(await trusts(euTrustedLists({ ...server, cache }), signer)).toBe(true);
    expect(server.asked).toEqual([]);
  });

  test('is checked again: a changed copy in it is not used', async () => {
    const files = new Map([
      ['eu/list-of-lists', await lotl()],
      ['eu/EE', await estonianList(1, [authority.certificate])],
    ]);
    const server = await relay(files);
    const forged = await writeTestList({
      signer: await createTestListSigner('Someone else'),
      territory: 'EE',
      sequence: 9,
      services: [service(other.certificate)],
    });
    const held = memoryTrustListCache();
    const cache: TrustListCache = {
      read: async (list) =>
        list === 'eu/EE'
          ? {
              list,
              bytes: forged,
              sequence: 9,
              issuedAt: new Date().toISOString(),
              refreshedAt: new Date().toISOString(),
            }
          : held.read(list),
      keepNewer: (copy) => held.keepNewer(copy),
    };
    const port = euTrustedLists({ ...server, cache });
    expect(await trusts(port, otherSigner)).toBe(false);
    expect(await trusts(port, signer)).toBe(true);
    expect(server.asked).toContain('eu/EE');
  });

  test('a copy it keeps in place of the one fetched is never held when its check fails', async () => {
    const server = await relay(
      new Map([
        ['eu/list-of-lists', await lotl()],
        ['eu/EE', await estonianList(1, [authority.certificate])],
      ]),
    );
    const forged = await writeTestList({
      signer: await createTestListSigner('Someone else'),
      territory: 'EE',
      sequence: 9,
      services: [service(other.certificate)],
    });
    const held = memoryTrustListCache();
    const cache: TrustListCache = {
      read: async () => null,
      keepNewer: async (copy) =>
        copy.list === 'eu/EE' ? { ...copy, bytes: forged, sequence: 9 } : held.keepNewer(copy),
    };
    const port = euTrustedLists({ ...server, cache });
    expect(await trusts(port, signer)).toBe(true);
    expect(await trusts(port, otherSigner)).toBe(false);
  });

  test('a newer list another page kept wins over the one this page fetched', async () => {
    const files = new Map([
      ['eu/list-of-lists', await lotl()],
      ['eu/EE', await estonianList(1, [authority.certificate])],
    ]);
    const server = await relay(files);
    const newer = await estonianList(2, [authority.certificate, other.certificate]);
    const held = memoryTrustListCache();
    const cache: TrustListCache = {
      read: async () => null,
      keepNewer: async (copy) => {
        if (copy.list !== 'eu/EE') return held.keepNewer(copy);
        // Another page kept number 2 just before this one wrote number 1.
        await held.keepNewer({ ...copy, bytes: newer, sequence: 2 });
        return held.keepNewer(copy);
      },
    };
    const port = euTrustedLists({ ...server, cache });
    expect(await trusts(port, otherSigner)).toBe(true);
  });
});
