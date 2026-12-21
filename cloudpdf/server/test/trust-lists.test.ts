import {
  buildDetachedCms,
  createTestCertificateAuthority,
  validateChain,
  type TestCertificateAuthority,
  type TestSigner,
} from '@embedpdf/core-signature';
import { trustList } from '@embedpdf/core-trust-lists';
import {
  createTestTrustList,
  euTrustedLists,
  readEuTrustedLists,
  type TestTrustList,
} from '@embedpdf/core-trust-lists/eu';
import type {
  TrustListRouteOptions,
  TrustListRouteRefusalDetail,
} from '@embedpdf/core-trust-lists/server';
import Fastify, { type FastifyInstance } from 'fastify';
import { afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { buildAppForTesting, type AppBundle } from '../src/app/buildApp';
import { readTrustProxyEnv } from '../src/bin/trust-proxy';
import type { LicenseGate } from '../src/licensing/LicenseRuntime';
import { createValidTestLicenseGate } from '../src/licensing/testing';
import { registerTrustListRoutes, type TrustListRouteDeps } from '../src/routes/trust-lists';

/**
 * The relay of the European Union's trusted lists on the server: lists answered by name from
 * signed test lists, never an address, one relay for every request, attempts counted per
 * visitor's address, and a page's check that trusts a signer through it. The publishers are a
 * `fetch` over the test lists; nothing here reaches the network.
 */

const SECRET = 'trust-lists-test-secret-at-least-32-bytes';
const LIST_OF_LISTS = 'https://ec.europa.eu/tools/lotl/eu-lotl.xml';
/** Where the test list of lists says Estonia's list is. */
const ESTONIA = 'https://trusted-list.example/EE.xml';

let authority: TestCertificateAuthority;
let signer: TestSigner;
let lists: TestTrustList;

beforeAll(async () => {
  authority = await createTestCertificateAuthority({ country: 'EE' });
  signer = await authority.issueSigner();
  lists = await createTestTrustList({
    services: [
      {
        country: 'EE',
        provider: 'Estonian provider',
        type: 'CA/QC',
        certificate: authority.certificate,
      },
    ],
  });
});

/**
 * The publishers' servers over the test lists: what each address answers, and who was asked.
 * An address in `down` answers `500`.
 */
function publishers(down: readonly string[] = []) {
  const answers = new Map([
    [LIST_OF_LISTS, lists.files.get('eu/list-of-lists')!],
    [ESTONIA, lists.files.get('eu/EE')!],
  ]);
  const asked: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const address = String(input);
    asked.push(address);
    if (down.includes(address)) return new Response('down', { status: 500 });
    const bytes = answers.get(address);
    return bytes
      ? new Response(new Uint8Array(bytes), { status: 200 })
      : new Response('not found', { status: 404 });
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

type Network = ReturnType<typeof publishers>;

const relayOver = (network: Network): TrustListRouteOptions => ({
  fetch: network.fetch,
  lookup: null,
  publishers: lists.publishers,
});

const open: FastifyInstance[] = [];
const bundles: AppBundle[] = [];
/** What the bare apps logged, line by line. */
const logged: Array<Record<string, unknown>> = [];

afterEach(async () => {
  vi.useRealTimers();
  logged.splice(0);
  await Promise.all(open.splice(0).map((app) => app.close()));
  await Promise.all(bundles.splice(0).map((bundle) => bundle.shutdown()));
});

/** The lines the route logged for its refusals. */
const refusalsLogged = () => logged.filter((line) => line['msg'] === 'trust list refused');

/** The route alone, on a bare app behind one proxy, as a load balancer puts it. */
async function routeAlone(
  network: Network,
  deps: Partial<TrustListRouteDeps> = {},
): Promise<FastifyInstance> {
  const app = Fastify({
    trustProxy: true,
    logger: { level: 'info', stream: { write: (line: string) => logged.push(JSON.parse(line)) } },
  });
  open.push(app);
  await registerTrustListRoutes(app, { relay: relayOver(network), ...deps });
  return app;
}

async function server(
  options: Partial<Parameters<typeof buildAppForTesting>[0]> = {},
): Promise<AppBundle> {
  const bundle = await buildAppForTesting({
    licenseGate: createValidTestLicenseGate(),
    verifier: { mode: 'hs256', secret: SECRET },
    workerEntry: null,
    ...options,
  });
  bundles.push(bundle);
  return bundle;
}

const get = (app: FastifyInstance, list: string, headers: Record<string, string> = {}) =>
  app.inject({ method: 'GET', url: `/v1/trust-lists/${list}`, headers });

/** What a page's `fetch` for `euTrustedLists()` does, against this server. */
const pageFetch = (app: FastifyInstance) => async (list: string) => {
  const response = await get(app, list);
  if (response.statusCode !== 200) throw new Error(`${list}: ${response.statusCode}`);
  return new Uint8Array(response.rawPayload);
};

const signedDigest = () =>
  buildDetachedCms({
    digest: new Uint8Array(32).fill(7),
    hash: 'sha256',
    profile: 'cades-b',
    signer: { ...signer, certificateChain: [signer.certificate, authority.certificate] },
  });

describe('the route', () => {
  test('answers a list by its name, and its digest', async () => {
    const network = publishers();
    const app = await routeAlone(network);

    const listOfLists = await get(app, 'eu/list-of-lists');
    expect(listOfLists.statusCode).toBe(200);
    expect(listOfLists.headers['content-type']).toBe('application/vnd.etsi.tsl+xml');
    expect(new Uint8Array(listOfLists.rawPayload)).toEqual(lists.files.get('eu/list-of-lists'));

    const estonia = await get(app, 'eu/EE');
    expect(estonia.statusCode).toBe(200);
    expect(new Uint8Array(estonia.rawPayload)).toEqual(lists.files.get('eu/EE'));

    const digest = await get(app, 'eu/EE.sha256');
    expect(digest.statusCode).toBe(200);
    expect(digest.body).toBe(new TextDecoder().decode(await lists.fetch('eu/EE.sha256')));
    expect(network.asked).toEqual([LIST_OF_LISTS, ESTONIA]);
  });

  test('answers a HEAD with the length of the list', async () => {
    const app = await routeAlone(publishers());
    const head = await app.inject({ method: 'HEAD', url: '/v1/trust-lists/eu/list-of-lists' });
    expect(head.statusCode).toBe(200);
    expect(Number(head.headers['content-length'])).toBe(
      lists.files.get('eu/list-of-lists')!.length,
    );
    expect(head.rawPayload.length).toBe(0);
  });

  test.each([
    'https://outside.example/list.xml',
    encodeURIComponent('https://outside.example/list.xml'),
  ])('refuses %s, which is no list’s name, and calls nobody', async (asked) => {
    const network = publishers();
    const app = await routeAlone(network);
    const response = await get(app, asked);
    expect(response.statusCode).toBe(400);
    expect(response.json()).toMatchObject({ reason: 'bad-request' });
    expect(network.asked).toEqual([]);
    // The caller's mistake, logged as one.
    expect(refusalsLogged()).toEqual([
      expect.objectContaining({ level: 30, status: 400, reason: 'bad-request' }),
    ]);
  });

  test('tells the caller only why it refused, and logs what went wrong', async () => {
    const network = publishers([ESTONIA]);
    const told: TrustListRouteRefusalDetail[] = [];
    const app = await routeAlone(network, {
      relay: { ...relayOver(network), onRefusal: (refusal) => told.push(refusal) },
    });

    const response = await get(app, 'eu/EE');
    expect(response.statusCode).toBe(502);
    expect(response.json()).toEqual({ reason: 'upstream-status', message: expect.any(String) });
    expect(response.body).not.toContain('500');
    expect(response.body).not.toContain('trusted-list.example');

    expect(refusalsLogged()).toEqual([
      expect.objectContaining({
        level: 40,
        trustList: 'eu/EE',
        status: 502,
        reason: 'upstream-status',
        detail: expect.stringContaining('500'),
      }),
    ]);
    // An `onRefusal` the server is given is told as well.
    expect(told).toEqual([expect.objectContaining({ list: 'eu/EE', reason: 'upstream-status' })]);
  });

  test('asks for a list it couldn’t get again after a minute, not on the next request', async () => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const network = publishers([ESTONIA]);
    const app = await routeAlone(network);

    expect((await get(app, 'eu/EE')).statusCode).toBe(502);
    expect((await get(app, 'eu/EE')).statusCode).toBe(502);
    expect(network.asked).toEqual([LIST_OF_LISTS, ESTONIA]);

    vi.setSystemTime(Date.now() + 61_000);
    expect((await get(app, 'eu/EE')).statusCode).toBe(502);
    expect(network.asked).toEqual([LIST_OF_LISTS, ESTONIA, ESTONIA]);
  });

  test('never calls a private address a list names', async () => {
    const network = publishers();
    const app = await routeAlone(network, {
      relay: {
        ...relayOver(network),
        // The list of lists' host leads to a public address, Estonia's to a private one.
        lookup: async (host) => (host === 'trusted-list.example' ? ['10.1.2.3'] : ['1.1.1.1']),
      },
    });
    const response = await get(app, 'eu/EE');
    expect(response.statusCode).toBe(502);
    expect(response.json()).toMatchObject({ reason: 'not-allowed' });
    expect(network.asked).toEqual([LIST_OF_LISTS]);
  });

  test('keeps one relay for every request, so a list it holds is not fetched again', async () => {
    const network = publishers();
    const app = await routeAlone(network);
    for (let round = 0; round < 3; round++) {
      expect((await get(app, 'eu/EE')).statusCode).toBe(200);
      expect((await get(app, 'eu/EE.sha256')).statusCode).toBe(200);
    }
    expect(network.asked).toEqual([LIST_OF_LISTS, ESTONIA]);
  });
});

describe('its limit', () => {
  const limit = { ipAttemptLimit: { maxAttempts: 2, windowMs: 60_000 } };

  test('counts each visitor’s address, behind the proxy, not the proxy’s', async () => {
    const app = await routeAlone(publishers(), limit);
    const from = (visitor: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/trust-lists/eu/list-of-lists',
        remoteAddress: '10.0.0.1',
        headers: { 'x-forwarded-for': visitor },
      });

    expect((await from('203.0.113.7')).statusCode).toBe(200);
    expect((await from('203.0.113.7')).statusCode).toBe(200);
    const over = await from('203.0.113.7');
    expect(over.statusCode).toBe(429);
    expect(Number(over.headers['retry-after'])).toBeGreaterThan(0);
    expect(over.json()).toEqual({
      error: { code: 'TooManyRequests', message: expect.any(String) },
    });

    expect((await from('198.51.100.20')).statusCode).toBe(200);
  });

  test('with one trusted hop, earlier forwarded addresses cannot change the visitor’s limit', async () => {
    const { app } = await server({
      trustProxy: readTrustProxyEnv({ CLOUDPDF_TRUST_PROXY: '1' }),
      trustLists: relayOver(publishers()),
    });
    const from = (forwarded: string) =>
      app.inject({
        method: 'GET',
        url: '/v1/trust-lists/eu/EE',
        remoteAddress: '10.0.0.1',
        headers: { 'x-forwarded-for': forwarded },
      });

    for (let i = 0; i < 120; i++) {
      expect((await from('203.0.113.7')).statusCode).toBe(200);
    }
    expect((await from('192.0.2.5, 203.0.113.7')).statusCode).toBe(429);
    expect((await from('192.0.2.5, 203.0.113.8')).statusCode).toBe(200);
  });

  test('refuses before any work: a request over the limit calls no publisher', async () => {
    const network = publishers();
    const app = await routeAlone(network, {
      ipAttemptLimit: { maxAttempts: 1, windowMs: 60_000 },
    });
    expect((await get(app, 'eu/list-of-lists')).statusCode).toBe(200);
    expect((await get(app, 'eu/EE')).statusCode).toBe(429);
    expect(network.asked).toEqual([LIST_OF_LISTS]);
  });
});

describe('a page on the cloud engine', () => {
  test('trusts a signer through the lists the server relays', async () => {
    const bundle = await server({ trustLists: relayOver(publishers()) });
    const trust = euTrustedLists({
      fetch: pageFetch(bundle.app),
      publishers: lists.publishers,
    });
    const verdict = await validateChain(await signedDigest(), trust);
    expect(verdict.status).toBe('trusted');
    expect(verdict.trustedThrough).toMatchObject({
      kind: 'eu-trusted-list',
      country: 'EE',
      provider: 'Estonian provider',
      publisherChecked: true,
    });
  });

  test('or a snapshot read through it, as `trustList()` answers', async () => {
    const bundle = await server({ trustLists: relayOver(publishers()) });
    const snapshot = await readEuTrustedLists({
      fetch: pageFetch(bundle.app),
      publishers: lists.publishers,
    });
    expect(snapshot.failed).toEqual([]);
    const verdict = await validateChain(await signedDigest(), trustList(snapshot));
    expect(verdict.status).toBe('trusted');
    expect(verdict.trustedThrough).toMatchObject({ country: 'EE', publisherChecked: false });
  });
});

describe('the server', () => {
  test('mounts no relay unless asked', async () => {
    const network = publishers();
    const bundle = await server();
    expect(bundle.routes.some((route) => route.url.startsWith('/v1/trust-lists'))).toBe(false);
    expect((await get(bundle.app, 'eu/list-of-lists')).statusCode).toBe(401);
    expect(network.asked).toEqual([]);
  });

  test('mounts it with its defaults for `true`', async () => {
    const bundle = await server({ trustLists: true });
    expect(bundle.routes).toContainEqual({ method: 'GET', url: '/v1/trust-lists/*' });
  });

  test('answers without a token', async () => {
    const bundle = await server({ trustLists: relayOver(publishers()) });
    const response = await get(bundle.app, 'eu/list-of-lists');
    expect(response.statusCode).toBe(200);
  });

  test('still fetches signed lists when an expired license allows restricted reads', async () => {
    const restricted: LicenseGate = {
      getStatus: () => ({
        ...createValidTestLicenseGate().getStatus(),
        access: 'restricted',
        code: 'LICENSE_EXPIRED',
        message: 'renewal required',
      }),
    };
    const network = publishers();
    const bundle = await server({ licenseGate: restricted, trustLists: relayOver(network) });
    const response = await get(bundle.app, 'eu/EE');
    expect(response.statusCode).toBe(200);
    expect(response.headers['x-cloudpdf-license-status']).toBe('LICENSE_EXPIRED');
    expect(new Uint8Array(response.rawPayload)).toEqual(lists.files.get('eu/EE'));
    expect(network.asked).toEqual([LIST_OF_LISTS, ESTONIA]);
  });

  test('refuses before calling a publisher when the license allows no access', async () => {
    const refused: LicenseGate = {
      getStatus: () => ({
        ...createValidTestLicenseGate().getStatus(),
        access: 'none',
        code: 'HTTP_401',
        message: 'the license key was refused',
      }),
    };
    const network = publishers();
    const bundle = await server({ licenseGate: refused, trustLists: relayOver(network) });
    const response = await get(bundle.app, 'eu/list-of-lists');
    expect(response.statusCode).toBe(403);
    expect(response.json()).toMatchObject({ error: { code: 'LicenseInvalid' } });
    expect(network.asked).toEqual([]);
  });

  test('lets a page on another origin read a list when the server allows it', async () => {
    const origin = { origin: 'https://app.example' };
    const allowed = await server({ trustLists: relayOver(publishers()), corsOrigins: '*' });
    const shared = await get(allowed.app, 'eu/list-of-lists', origin);
    expect(shared.statusCode).toBe(200);
    expect(shared.headers['access-control-allow-origin']).toBe('https://app.example');

    const closed = await server({ trustLists: relayOver(publishers()) });
    const kept = await get(closed.app, 'eu/list-of-lists', origin);
    expect(kept.headers['access-control-allow-origin']).toBeUndefined();
  });
});
