import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import {
  buildDetachedCms,
  createTestCertificateAuthority,
  validateChain,
  type TestCertificateAuthority,
  type TestSigner,
} from '@embedpdf/core-signature';

import { sha256Of } from '../src/bytes';
import { euTrustedLists, readEuTrustedLists } from '../src/eu';
import { PINNED_JOURNAL } from '../src/eu/publishers';
import { LIST_OF_LISTS_TYPE, NATIONAL_LIST_TYPE, readList } from '../src/eu/read-list';
import {
  createTestListSigner,
  writeTestList,
  type TestListSigner,
  type TestTrustedService,
} from '../src/eu/test-list';
import { publisherFetch, trustListRoute, type TrustListRouteOptions } from '../src/server';
import { keptFactsOf, pruneFailures } from '../src/server/relay';

const LOTL = 'https://ec.europa.eu/tools/lotl/eu-lotl.xml';
const ESTONIA = 'https://trusted-list.example/EE.xml';
const HOUR = 3600 * 1000;

let authority: TestCertificateAuthority;
let signer: TestSigner;
let publisher: TestListSigner;
let national: TestListSigner;

beforeAll(async () => {
  [authority, publisher, national] = await Promise.all([
    createTestCertificateAuthority({ country: 'EE' }),
    createTestListSigner('Test list of lists'),
    createTestListSigner('Test national list'),
  ]);
  signer = await authority.issueSigner();
});

afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

const service: () => TestTrustedService = () => ({
  country: 'EE',
  provider: 'Estonian provider',
  type: 'CA/QC',
  certificate: authority.certificate,
});

const listOfLists = (
  input: {
    signer?: TestListSigner;
    sequence?: number;
    estonia?: string;
    estonianSigner?: TestListSigner;
    schemeInformationUris?: string[];
  } = {},
) =>
  writeTestList({
    signer: input.signer ?? publisher,
    territory: 'EU',
    sequence: input.sequence,
    pointers: [
      {
        territory: 'EU',
        type: LIST_OF_LISTS_TYPE,
        signers: [(input.signer ?? publisher).certificate],
        address: LOTL,
      },
      {
        territory: 'EE',
        type: NATIONAL_LIST_TYPE,
        signers: [(input.estonianSigner ?? national).certificate],
        address: input.estonia ?? ESTONIA,
      },
    ],
    ...(input.schemeInformationUris ? { schemeInformationUris: input.schemeInformationUris } : {}),
  });

const estonianList = (sequence = 1, by = national) =>
  writeTestList({ signer: by, territory: 'EE', sequence, services: [service()] });

type Answer = Uint8Array | Response | (() => Promise<Response>);

/** The publishers' servers: what each address answers, and which addresses were asked. */
function publishers(answers: Map<string, Answer>) {
  const asked: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const address = String(input);
    asked.push(address);
    const answer = answers.get(address);
    if (!answer) return new Response('not found', { status: 404 });
    if (answer instanceof Uint8Array) return new Response(new Uint8Array(answer), { status: 200 });
    if (answer instanceof Response) return answer.clone();
    return answer();
  }) as typeof globalThis.fetch;
  return { fetch, asked, answers };
}

function routeOver(
  network: ReturnType<typeof publishers>,
  options: Partial<TrustListRouteOptions> = {},
) {
  const route = trustListRoute({
    fetch: network.fetch,
    lookup: null,
    publishers: [publisher.certificate],
    ...options,
  });
  return (name: string, method = 'GET') =>
    route(new Request(`https://app.example/api/trust-list/${name}`, { method }));
}

const json = async (response: Response) => ({
  status: response.status,
  ...((await response.json()) as { reason: string }),
});

describe('the relay failure cache', () => {
  test('drops every expired failure, including lists nobody requests again', () => {
    const failed = new Map([
      ['eu/EE', { error: 'offline', retryAt: 10 }],
      ['eu/LV', { error: 'offline', retryAt: 11 }],
      ['eu/LT', { error: 'offline', retryAt: 12 }],
    ]);
    pruneFailures(failed, 11);
    expect([...failed.keys()]).toEqual(['eu/LT']);
    pruneFailures(failed, 12);
    expect(failed.size).toBe(0);
  });

  test('bounds recent failures and evicts the oldest first', () => {
    const failed = new Map<string, { error: unknown; retryAt: number }>();
    for (let i = 1; i <= 257; i++) {
      failed.set(`eu/pivot-${i}`, { error: 'offline', retryAt: 60_000 });
      pruneFailures(failed, 1);
    }
    expect(failed.size).toBe(256);
    expect(failed.has('eu/pivot-1')).toBe(false);
    expect(failed.has('eu/pivot-2')).toBe(true);
    expect(failed.has('eu/pivot-257')).toBe(true);
  });
});

describe('the route', () => {
  test('answers the list of lists, a country’s list and its digest, by name', async () => {
    const lotl = await listOfLists();
    const estonia = await estonianList();
    const network = publishers(
      new Map([
        [LOTL, lotl],
        [ESTONIA, estonia],
      ]),
    );
    const get = routeOver(network);

    const first = await get('eu/list-of-lists');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('application/vnd.etsi.tsl+xml');
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(lotl);

    const country = await get('eu/EE');
    expect(new Uint8Array(await country.arrayBuffer())).toEqual(estonia);

    const digest = await get('eu/EE.sha256');
    expect(digest.headers.get('content-type')).toBe('text/plain; charset=utf-8');
    expect(await digest.text()).toBe(await sha256Of(estonia));
    expect(network.asked).toEqual([LOTL, ESTONIA]);
  });

  test.each(['eu/de', 'eu/DEU', 'eu/..', 'xx/DE', 'eu/pivot-0', 'eu/list-of-lists.xml'])(
    'refuses %s, a name it doesn’t know',
    async (name) => {
      const network = publishers(new Map());
      expect(await json(await routeOver(network)(name))).toMatchObject({
        status: 400,
        reason: 'bad-request',
      });
      expect(network.asked).toEqual([]);
    },
  );

  test('refuses a country the list of lists doesn’t name', async () => {
    const network = publishers(new Map([[LOTL, await listOfLists()]]));
    expect(await json(await routeOver(network)('eu/FR'))).toMatchObject({
      status: 404,
      reason: 'not-listed',
    });
  });

  test('refuses anything but a GET', async () => {
    expect((await routeOver(publishers(new Map()))('eu/EE', 'POST')).status).toBe(405);
  });

  test('takes a country’s address only from a list of lists that checks', async () => {
    const network = publishers(
      new Map([
        [LOTL, await listOfLists({ signer: national })],
        [ESTONIA, await estonianList()],
      ]),
    );
    expect(await json(await routeOver(network)('eu/EE'))).toMatchObject({
      status: 502,
      reason: 'not-a-list',
    });
    expect(network.asked).toEqual([LOTL]);
  });

  test('refuses a list that fails its check', async () => {
    const forged = await writeTestList({
      signer: await createTestListSigner('Someone else'),
      territory: 'EE',
      services: [service()],
    });
    const network = publishers(
      new Map([
        [LOTL, await listOfLists()],
        [ESTONIA, forged],
      ]),
    );
    expect(await json(await routeOver(network)('eu/EE'))).toMatchObject({
      status: 502,
      reason: 'not-a-list',
    });
  });

  test.each([
    [
      'an error answer',
      new Response('down', { status: 503 }),
      'upstream-status',
      'the publisher answered with an error',
      /HTTP 503/,
    ],
    [
      'a list that fails its check',
      new Uint8Array([60, 120, 47, 62]),
      'not-a-list',
      'what the publisher sent fails the list’s check',
      /not a trusted list/,
    ],
  ])(
    'tells the caller only the reason for %s, and the server what went wrong',
    async (_, answer, reason, message, detail) => {
      const told: unknown[] = [];
      const get = routeOver(publishers(new Map([[LOTL, answer]])), {
        onRefusal: (refusal) => told.push(refusal),
      });
      const response = await get('eu/list-of-lists');
      expect(await response.json()).toStrictEqual({ reason, message });
      expect(told).toMatchObject([
        { list: 'eu/list-of-lists', status: 502, reason, detail: expect.stringMatching(detail) },
      ]);
    },
  );

  test('tells the caller nothing of a connection error', async () => {
    const told: string[] = [];
    const network = publishers(new Map());
    const failing = (async () => {
      throw new Error('connect ECONNREFUSED 10.1.2.3:443');
    }) as typeof globalThis.fetch;
    const get = routeOver(
      { ...network, fetch: failing },
      {
        onRefusal: (refusal) => told.push(refusal.detail),
      },
    );
    const text = await (await get('eu/list-of-lists')).text();
    expect(text).not.toMatch(/ECONNREFUSED|10\.1\.2\.3/);
    expect(told).toEqual([expect.stringMatching(/ECONNREFUSED 10\.1\.2\.3/)]);
  });

  test('passes on a publisher’s error as 502', async () => {
    const network = publishers(new Map([[LOTL, new Response('down', { status: 503 })]]));
    expect(await json(await routeOver(network)('eu/list-of-lists'))).toMatchObject({
      status: 502,
      reason: 'upstream-status',
    });
  });

  test('gives up on a publisher that doesn’t answer in time, with 504', async () => {
    const network = publishers(new Map());
    const hanging = (async (_input: RequestInfo | URL, init?: RequestInit) =>
      new Promise<Response>((_resolve, reject) => {
        init?.signal?.addEventListener('abort', () => reject(new Error('aborted')));
      })) as typeof globalThis.fetch;
    const get = routeOver({ ...network, fetch: hanging }, { timeoutMs: 50 });
    expect(await json(await get('eu/list-of-lists'))).toMatchObject({
      status: 504,
      reason: 'no-answer',
    });
  });

  test('reads no more than `maxBytes`', async () => {
    const network = publishers(new Map([[LOTL, await listOfLists()]]));
    expect(
      await json(await routeOver(network, { maxBytes: 1024 })('eu/list-of-lists')),
    ).toMatchObject({
      status: 502,
      reason: 'too-large',
    });
  });

  test('reads no body whose declared length is over `maxBytes`', async () => {
    let read = false;
    const network = publishers(
      new Map<string, Answer>([
        [
          LOTL,
          async () =>
            new Response(
              new ReadableStream(
                {
                  pull(controller) {
                    read = true;
                    controller.enqueue(new Uint8Array(8));
                    controller.close();
                  },
                },
                { highWaterMark: 0 },
              ),
              { status: 200, headers: { 'content-length': String(64 * 1024 * 1024) } },
            ),
        ],
      ]),
    );
    expect(
      await json(await routeOver(network, { maxBytes: 1024 })('eu/list-of-lists')),
    ).toMatchObject({ status: 502, reason: 'too-large' });
    expect(read).toBe(false);
  });

  test('follows three redirects, and not a fourth', async () => {
    const hop = (n: number) => `https://trusted-list.example/hop-${n}.xml`;
    const chain = async (length: number) => {
      const answers = new Map<string, Answer>([[LOTL, await listOfLists()]]);
      for (let n = 0; n < length; n++) {
        const from = n === 0 ? ESTONIA : hop(n);
        answers.set(from, new Response(null, { status: 302, headers: { location: hop(n + 1) } }));
      }
      answers.set(hop(length), await estonianList());
      return routeOver(publishers(answers))('eu/EE');
    };
    expect((await chain(3)).status).toBe(200);
    expect(await json(await chain(4))).toMatchObject({ status: 502, reason: 'upstream-status' });
  });

  test('never calls a private address, named in a list or reached by a redirect', async () => {
    const intranet = 'http://10.0.0.7/EE.xml';
    const toPrivate = publishers(
      new Map([
        [LOTL, await listOfLists({ estonia: intranet })],
        [intranet, await estonianList()],
      ]),
    );
    expect(await json(await routeOver(toPrivate)('eu/EE'))).toMatchObject({
      status: 502,
      reason: 'not-allowed',
    });
    expect(toPrivate.asked).not.toContain(intranet);

    const redirecting = publishers(
      new Map<string, Answer>([
        [LOTL, await listOfLists()],
        [
          ESTONIA,
          new Response(null, { status: 302, headers: { location: 'http://localhost/EE.xml' } }),
        ],
      ]),
    );
    expect(await json(await routeOver(redirecting)('eu/EE'))).toMatchObject({
      status: 502,
      reason: 'not-allowed',
    });

    const resolvingInside = publishers(new Map([[LOTL, await listOfLists()]]));
    const get = routeOver(resolvingInside, { lookup: async () => ['192.168.1.20'] });
    expect(await json(await get('eu/list-of-lists'))).toMatchObject({
      status: 502,
      reason: 'not-allowed',
    });
    expect(resolvingInside.asked).toEqual([]);
  });

  test('fetches a list again only on its schedule', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const network = publishers(new Map([[LOTL, await listOfLists()]]));
    const get = routeOver(network, { refreshSeconds: 3600 });
    await get('eu/list-of-lists');
    await get('eu/list-of-lists.sha256');
    vi.setSystemTime(Date.now() + HOUR / 2);
    await get('eu/list-of-lists');
    expect(network.asked).toEqual([LOTL]);
    vi.setSystemTime(Date.now() + HOUR);
    await get('eu/list-of-lists');
    expect(network.asked).toEqual([LOTL, LOTL]);
  });

  test.each([403, 500])(
    'keeps serving the last good list when a publisher returns %s',
    async (status) => {
      vi.useFakeTimers({ toFake: ['Date'] });
      const estonia = await estonianList();
      const network = publishers(
        new Map<string, Answer>([
          [LOTL, await listOfLists()],
          [ESTONIA, estonia],
        ]),
      );
      const get = routeOver(network);
      expect((await get('eu/EE')).status).toBe(200);
      network.answers.set(ESTONIA, new Response('down', { status }));
      vi.setSystemTime(Date.now() + 2 * HOUR);
      const later = await get('eu/EE');
      expect(later.status).toBe(200);
      expect(new Uint8Array(await later.arrayBuffer())).toEqual(estonia);
    },
  );

  test('never gives up a list for an older one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const newer = await estonianList(8);
    const network = publishers(
      new Map<string, Answer>([
        [LOTL, await listOfLists()],
        [ESTONIA, newer],
      ]),
    );
    const get = routeOver(network);
    await get('eu/EE');
    network.answers.set(ESTONIA, await estonianList(7));
    vi.setSystemTime(Date.now() + 2 * HOUR);
    expect(new Uint8Array(await (await get('eu/EE')).arrayBuffer())).toEqual(newer);
  });

  test.each([
    ['answered with an error', () => new Response('down', { status: 503 })],
    ['sent a list that fails its check', () => new Response('<not-a-list/>', { status: 200 })],
  ])('waits a minute before it asks again a publisher that %s', async (_name, answer) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const network = publishers(
      new Map<string, Answer>([
        [LOTL, await listOfLists()],
        [ESTONIA, async () => answer()],
      ]),
    );
    const get = routeOver(network);
    expect((await get('eu/EE')).status).toBe(502);
    expect((await get('eu/EE')).status).toBe(502);
    vi.setSystemTime(Date.now() + 59_000);
    expect((await get('eu/EE')).status).toBe(502);
    expect(network.asked.filter((address) => address === ESTONIA)).toHaveLength(1);
    vi.setSystemTime(Date.now() + 1_000);
    network.answers.set(ESTONIA, await estonianList());
    expect((await get('eu/EE')).status).toBe(200);
    expect(network.asked.filter((address) => address === ESTONIA)).toHaveLength(2);
  });

  test('a country can load as soon as the list of lists recovers', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const network = publishers(new Map([[ESTONIA, await estonianList()]]));
    const get = routeOver(network);
    expect((await get('eu/list-of-lists')).status).toBe(502);
    vi.setSystemTime(Date.now() + 59_000);
    expect((await get('eu/EE')).status).toBe(502);
    expect(network.asked).toEqual([LOTL]);

    network.answers.set(LOTL, await listOfLists());
    vi.setSystemTime(Date.now() + 1_000);
    expect((await get('eu/EE')).status).toBe(200);
    expect(network.asked).toEqual([LOTL, LOTL, ESTONIA]);
  });

  test('a newly listed country can load immediately after a directory refresh', async () => {
    const withoutEstonia = await writeTestList({
      signer: publisher,
      territory: 'EU',
      sequence: 1,
      pointers: [
        {
          territory: 'EU',
          type: LIST_OF_LISTS_TYPE,
          signers: [publisher.certificate],
          address: LOTL,
        },
      ],
    });
    const network = publishers(
      new Map([
        [LOTL, withoutEstonia],
        [ESTONIA, await estonianList()],
      ]),
    );
    const get = routeOver(network, { refreshSeconds: 0 });
    expect((await get('eu/EE')).status).toBe(404);
    network.answers.set(LOTL, await listOfLists({ sequence: 2 }));
    expect((await get('eu/EE')).status).toBe(200);
    expect(network.asked).toContain(ESTONIA);
  });

  test('keeps the last good list when the one fetched fails its check', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const estonia = await estonianList(3);
    const network = publishers(
      new Map<string, Answer>([
        [LOTL, await listOfLists()],
        [ESTONIA, estonia],
      ]),
    );
    const get = routeOver(network);
    await get('eu/EE');
    network.answers.set(ESTONIA, await estonianList(4, publisher));
    vi.setSystemTime(Date.now() + 2 * HOUR);
    expect(new Uint8Array(await (await get('eu/EE')).arrayBuffer())).toEqual(estonia);
  });

  test('gives up a list that no longer checks, also for an older one', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const successor = await createTestListSigner('Next test national list');
    const network = publishers(
      new Map<string, Answer>([
        [LOTL, await listOfLists()],
        [ESTONIA, await estonianList(999)],
      ]),
    );
    const get = routeOver(network);
    await get('eu/EE');
    // The certificate that signed Estonia's list is replaced, and the list with it.
    const replacement = await estonianList(5, successor);
    network.answers.set(LOTL, await listOfLists({ sequence: 2, estonianSigner: successor }));
    network.answers.set(ESTONIA, replacement);
    vi.setSystemTime(Date.now() + 2 * HOUR);
    expect(new Uint8Array(await (await get('eu/EE')).arrayBuffer())).toEqual(replacement);
  });

  test.each(['throw', 'reject'] as const)(
    'a cache read failure (%s) still asks the publisher',
    async (mode) => {
      const bytes = await listOfLists();
      const network = publishers(new Map([[LOTL, bytes]]));
      const cache = {
        get: () => {
          const offline = new Error('storage offline');
          if (mode === 'throw') throw offline;
          return Promise.reject(offline);
        },
        set: vi.fn(),
      };
      const response = await routeOver(network, { cache })('eu/list-of-lists');
      expect(response.status).toBe(200);
      expect(new Uint8Array(await response.arrayBuffer())).toEqual(bytes);
      expect(network.asked).toEqual([LOTL]);
      expect(cache.set).toHaveBeenCalledOnce();
    },
  );

  test.each(['throw', 'reject'] as const)(
    'a cache write failure (%s) still serves the newest checked copy',
    async (mode) => {
      const first = await listOfLists({ sequence: 1 });
      const second = await listOfLists({ sequence: 2 });
      const network = publishers(new Map([[LOTL, first]]));
      const cache = {
        get: () => null,
        set: () => {
          const offline = new Error('storage offline');
          if (mode === 'throw') throw offline;
          return Promise.reject(offline);
        },
      };
      const get = routeOver(network, { cache, refreshSeconds: 0 });
      const read = async () => {
        const response = await get('eu/list-of-lists');
        expect(response.status).toBe(200);
        return new Uint8Array(await response.arrayBuffer());
      };
      expect(await read()).toEqual(first);
      network.answers.set(LOTL, second);
      expect(await read()).toEqual(second);
      network.answers.set(LOTL, first);
      expect(await read()).toEqual(second);
      network.answers.clear();
      expect(await read()).toEqual(second);
    },
  );

  test('a publisher refusing access is a gap unless a saved copy still checks', async () => {
    const lotl = await listOfLists();
    const network = publishers(
      new Map<string, Answer>([
        [LOTL, lotl],
        [ESTONIA, new Response('Verification required', { status: 403 })],
      ]),
    );
    const saved = await estonianList();
    let copy = saved;
    const cache = { get: (key: string) => (key === 'eu/EE' ? copy : null), set: () => {} };
    const read = async () => {
      const get = routeOver(network, { cache });
      return readEuTrustedLists({
        fetch: async (name) => {
          const response = await get(name);
          if (!response.ok) throw new Error((await response.json()).reason);
          return new Uint8Array(await response.arrayBuffer());
        },
        publishers: [publisher.certificate],
      });
    };
    expect((await read()).failed).toEqual([]);
    copy = await estonianList(2, await createTestListSigner('Unlisted publisher'));
    expect((await read()).failed).toMatchObject([
      { list: 'eu/EE', reason: 'not-loaded', detail: 'upstream-status' },
    ]);
  });

  test('gives a new process the lists another kept, checked again', async () => {
    const kept = new Map<string, Uint8Array>();
    const cache = {
      get: (key: string) => kept.get(key) ?? null,
      set: (key: string, bytes: Uint8Array) => void kept.set(key, bytes),
    };
    const estonia = await estonianList();
    const up = publishers(
      new Map([
        [LOTL, await listOfLists()],
        [ESTONIA, estonia],
      ]),
    );
    await routeOver(up, { cache })('eu/EE');
    expect([...kept.keys()].sort()).toEqual(['eu/EE', 'eu/list-of-lists']);

    const down = publishers(new Map());
    const second = await routeOver(down, { cache })('eu/EE');
    expect(second.status).toBe(200);
    expect(new Uint8Array(await second.arrayBuffer())).toEqual(estonia);

    kept.set('eu/EE', new TextEncoder().encode('<not-a-list/>'));
    expect((await routeOver(down, { cache })('eu/EE')).status).toBe(502);
  });
});

describe('a name that answers differently the second time', () => {
  test('is refused by the default call, which connects to what its check found', async () => {
    // The global fetch would resolve the name again; it must not be called at all.
    const global = vi.fn(async () => new Response('reached'));
    vi.stubGlobal('fetch', global);
    let asked = 0;
    const get = trustListRoute({
      lookup: async () => (asked++ === 0 ? ['93.184.216.34'] : ['127.0.0.1']),
    });
    const response = await get(new Request('https://app.example/trust-lists/eu/list-of-lists'));
    expect(response.status).toBe(502);
    expect(await json(response)).toMatchObject({ reason: 'not-allowed' });
    expect(global).not.toHaveBeenCalled();
  });
});

describe('the list of lists', () => {
  test('is fetched again from where the last one that checked says it is', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const MOVED = 'https://ec.europa.eu/tools/lotl/moved/eu-lotl.xml';
    const moved = (sequence: number) =>
      writeTestList({
        signer: publisher,
        territory: 'EU',
        sequence,
        pointers: [
          {
            territory: 'EU',
            type: LIST_OF_LISTS_TYPE,
            signers: [publisher.certificate],
            address: MOVED,
          },
        ],
      });
    const network = publishers(new Map([[LOTL, await moved(1)]]));
    const get = routeOver(network);
    await get('eu/list-of-lists');
    const next = await moved(2);
    network.answers.set(MOVED, next);
    vi.setSystemTime(Date.now() + 2 * HOUR);
    expect(new Uint8Array(await (await get('eu/list-of-lists')).arrayBuffer())).toEqual(next);
    expect(network.asked).toEqual([LOTL, MOVED]);
  });
});

describe('what the route keeps', () => {
  test('of a checked list, only the facts it reads beside the bytes', async () => {
    const now = new Date().toISOString();
    const lotl = await readList(
      await listOfLists(),
      {
        list: 'eu/list-of-lists',
        type: LIST_OF_LISTS_TYPE,
        territory: 'EU',
        signers: [publisher.certificate],
      },
      now,
    );
    const estonia = await readList(
      await estonianList(3),
      { list: 'eu/EE', type: NATIONAL_LIST_TYPE, territory: 'EE', signers: [national.certificate] },
      now,
    );
    // Its age, and for the list of lists where the others are: never the services.
    const kept = keptFactsOf(lotl);
    expect(kept).toStrictEqual({
      sequence: lotl.sequence,
      issuedAt: lotl.issuedAt,
      pointers: lotl.pointers,
      schemeInformationUris: lotl.schemeInformationUris,
    });
    expect(kept.pointers).not.toBe(lotl.pointers);
    expect(keptFactsOf(estonia)).toStrictEqual({
      sequence: 3,
      issuedAt: estonia.issuedAt,
      pointers: [],
      schemeInformationUris: estonia.schemeInformationUris,
    });
  });
});

describe('a newer set of publishers', () => {
  const pivot = (n: number) => `https://ec.europa.eu/tools/lotl/eu-lotl-pivot-${n}.xml`;

  test('is followed through the pivot files in the Commission’s directory, which it then serves', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const pivotFile = await writeTestList({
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
    const network = publishers(
      new Map([
        [
          LOTL,
          await listOfLists({ signer: newer, schemeInformationUris: [pivot(401), PINNED_JOURNAL] }),
        ],
        [pivot(401), pivotFile],
      ]),
    );
    const get = routeOver(network);
    expect((await get('eu/list-of-lists')).status).toBe(200);
    const served = await get('eu/pivot-401');
    expect(new Uint8Array(await served.arrayBuffer())).toEqual(pivotFile);
    expect(network.asked).toEqual([LOTL, pivot(401)]);
  });

  test('once followed, is never given up for a list from an older set', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const newer = await createTestListSigner('Newer publisher');
    const pivotFile = await writeTestList({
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
    const followed = await listOfLists({
      signer: newer,
      sequence: 2,
      schemeInformationUris: [pivot(401), PINNED_JOURNAL],
    });
    const network = publishers(
      new Map([
        [LOTL, followed],
        [pivot(401), pivotFile],
      ]),
    );
    const get = routeOver(network);
    expect((await get('eu/list-of-lists')).status).toBe(200);
    network.answers.set(LOTL, await listOfLists({ sequence: 999 }));
    vi.setSystemTime(Date.now() + 2 * HOUR);
    expect(new Uint8Array(await (await get('eu/list-of-lists')).arrayBuffer())).toEqual(followed);
  });

  test('a pivot file asked for on its own must carry the number its name gives', async () => {
    const pivotFile = (sequence: number) =>
      writeTestList({
        signer: publisher,
        territory: 'EU',
        sequence,
        pointers: [{ territory: 'EU', type: LIST_OF_LISTS_TYPE, signers: [publisher.certificate] }],
      });
    // Listed after the notice the route's set starts at, so its own check of the list of lists
    // never walks it: only the number check stands between the name and the file.
    const routeServing = async (file: Uint8Array) =>
      routeOver(
        publishers(
          new Map([
            [LOTL, await listOfLists({ schemeInformationUris: [PINNED_JOURNAL, pivot(401)] })],
            [pivot(401), file],
          ]),
        ),
      );
    expect((await (await routeServing(await pivotFile(401)))('eu/pivot-401')).status).toBe(200);
    expect(
      await json(await (await routeServing(await pivotFile(400)))('eu/pivot-401')),
    ).toMatchObject({ status: 502, reason: 'not-a-list' });
  });

  test('a pivot file outside the Commission’s directory is never fetched', async () => {
    const newer = await createTestListSigner('Newer publisher');
    const elsewhere = 'https://elsewhere.example/eu-lotl-pivot-401.xml';
    const network = publishers(
      new Map([
        [
          LOTL,
          await listOfLists({ signer: newer, schemeInformationUris: [elsewhere, PINNED_JOURNAL] }),
        ],
      ]),
    );
    expect((await routeOver(network)('eu/list-of-lists')).status).toBe(502);
    expect(network.asked).toEqual([LOTL]);
  });
});

describe('a page and its route', () => {
  test('trust a signer through a list fetched by name', async () => {
    const network = publishers(
      new Map([
        [LOTL, await listOfLists()],
        [ESTONIA, await estonianList()],
      ]),
    );
    const get = routeOver(network);
    const trust = euTrustedLists({
      fetch: async (list) => {
        const response = await get(list);
        if (!response.ok) throw new Error(`${list}: ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
      },
      publishers: [publisher.certificate],
    });
    const cms = await buildDetachedCms({
      digest: new Uint8Array(32).fill(7),
      hash: 'sha256',
      profile: 'cades-b',
      signer: { ...signer, certificateChain: [signer.certificate, authority.certificate] },
    });
    const verdict = await validateChain(cms, trust);
    expect(verdict.status).toBe('trusted');
    expect(verdict.trustedThrough).toMatchObject({ country: 'EE', provider: 'Estonian provider' });
  });
});

describe('a country the list of lists names twice', () => {
  const twice = () =>
    writeTestList({
      signer: publisher,
      territory: 'EU',
      pointers: [
        {
          territory: 'EU',
          type: LIST_OF_LISTS_TYPE,
          signers: [publisher.certificate],
          address: LOTL,
        },
        {
          territory: 'EE',
          type: NATIONAL_LIST_TYPE,
          signers: [national.certificate],
          address: ESTONIA,
        },
        {
          territory: 'EE',
          type: NATIONAL_LIST_TYPE,
          signers: [national.certificate],
          address: 'https://elsewhere.example/ee.xml',
        },
      ],
    });

  test('is not served by the route, and neither address is asked', async () => {
    const network = publishers(new Map([[LOTL, await twice()]]));
    const get = routeOver(network);
    expect((await get('eu/list-of-lists')).status).toBe(200);
    expect(await json(await get('eu/EE'))).toMatchObject({ status: 404, reason: 'not-listed' });
    expect(network.asked).toEqual([LOTL]);
  });

  test('is one failure in a snapshot read on a server', async () => {
    const network = publishers(new Map([[LOTL, await twice()]]));
    const snapshot = await readEuTrustedLists({
      fetch: publisherFetch({ fetch: network.fetch, lookup: null }),
      publishers: [publisher.certificate],
    });
    expect(snapshot.lists.map((list) => list.list)).toEqual(['eu/list-of-lists']);
    expect(snapshot.failed).toMatchObject([{ list: 'eu/EE', reason: 'not-loaded' }]);
  });
});

describe('publisherFetch', () => {
  test('fetches each list from its publisher, for a snapshot on the server', async () => {
    const network = publishers(
      new Map([
        [LOTL, await listOfLists()],
        [ESTONIA, await estonianList()],
      ]),
    );
    const snapshot = await readEuTrustedLists({
      fetch: publisherFetch({
        fetch: network.fetch,
        lookup: null,
        publishers: [publisher.certificate],
      }),
      publishers: [publisher.certificate],
    });
    expect(snapshot.lists.map((list) => list.list)).toEqual(['eu/list-of-lists', 'eu/EE']);
    expect(snapshot.failed).toEqual([]);
    expect(network.asked).toEqual([LOTL, ESTONIA]);
  });

  test('returns what the publisher sent, for the caller to check', async () => {
    const network = publishers(
      new Map([
        [LOTL, await listOfLists()],
        [ESTONIA, new TextEncoder().encode('<not-a-list/>')],
      ]),
    );
    const snapshot = await readEuTrustedLists({
      fetch: publisherFetch({
        fetch: network.fetch,
        lookup: null,
        publishers: [publisher.certificate],
      }),
      publishers: [publisher.certificate],
    });
    expect(snapshot.failed).toMatchObject([{ list: 'eu/EE', reason: 'not-understood' }]);
  });
});
