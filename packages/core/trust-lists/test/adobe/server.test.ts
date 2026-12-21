/**
 * Adobe's files through the route and on a server: fetched from Adobe's addresses only, by name,
 * checked as a page checks them, and served only when the app gives an engine to check them with.
 */
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';
import { validateSignatures, type TestSigner } from '@embedpdf/core-signature';
import { createLocalEngine } from '@embedpdf/engine';
import type { LocalEngine } from '@embedpdf/engine-core/runtime';

import { adobeTrustLists, readAdobeTrustList } from '../../src/adobe';
import {
  createTestAdobePublisher,
  securitySettingsOf,
  writeTestAdobeFile,
} from '../../src/adobe/test-list';
import { sha256Of } from '../../src/bytes';
import { publisherFetch, trustListRoute, type TrustListRouteOptions } from '../../src/server';
import { testAuthority, testSignerUnder, type TestAuthority } from '../helpers/authorities';

const APPROVED = 'https://trustlist.adobe.com/tl12.acrobatsecuritysettings';
const EU = 'https://trustlist.adobe.com/eutl12.acrobatsecuritysettings';

let engine: LocalEngine;
let publisher: TestSigner;
let root: TestAuthority;
let signer: TestSigner;

beforeAll(async () => {
  engine = createLocalEngine();
  publisher = await createTestAdobePublisher();
  root = await testAuthority('A listed root');
  signer = await testSignerUnder(root, { commonName: 'Ada Lovelace' });
});
afterAll(async () => {
  await engine.destroy();
});
afterEach(() => {
  vi.useRealTimers();
});

const fileOf = (
  certificate: Uint8Array,
  input: { list?: 'adobe/approved' | 'adobe/eu'; hoursAgo?: number; key?: TestSigner } = {},
) =>
  writeTestAdobeFile({
    engine,
    signer: input.key ?? publisher,
    attachments: [
      {
        name: 'SecuritySettings.xml',
        data: securitySettingsOf([{ certificate }], input.list ?? 'adobe/approved'),
      },
    ],
    ...(input.hoursAgo ? { signedAt: new Date(Date.now() - input.hoursAgo * 3600 * 1000) } : {}),
  });

/** Adobe's server: what each address answers, and which addresses were asked. */
function adobeServer(answers: Map<string, Uint8Array | (() => Uint8Array)>) {
  const asked: string[] = [];
  const fetch = (async (input: RequestInfo | URL) => {
    const address = String(input);
    asked.push(address);
    const answer = answers.get(address);
    if (!answer) return new Response('not found', { status: 404 });
    return new Response(new Uint8Array(typeof answer === 'function' ? answer() : answer));
  }) as typeof globalThis.fetch;
  return { fetch, asked };
}

function routeOver(
  network: ReturnType<typeof adobeServer>,
  options: Partial<TrustListRouteOptions> = {},
) {
  const route = trustListRoute({ fetch: network.fetch, lookup: null, ...options });
  return (name: string) => route(new Request(`https://app.example/api/trust-list/${name}`));
}

describe('the route', () => {
  test("without an engine doesn't serve Adobe's files, and never fetches them", async () => {
    const network = adobeServer(new Map([[APPROVED, await fileOf(root.certificate)]]));
    const told: string[] = [];
    const get = routeOver(network, { onRefusal: (refusal) => told.push(refusal.detail) });
    for (const name of ['adobe/approved', 'adobe/eu.sha256']) {
      const response = await get(name);
      expect(response.status).toBe(404);
      expect(await response.json()).toStrictEqual({
        reason: 'not-listed',
        message: 'the route serves no such list',
      });
    }
    expect(network.asked).toEqual([]);
    expect(told).toEqual([
      expect.stringMatching(/give it an engine/),
      expect.stringMatching(/give it an engine/),
    ]);
  });

  test("serves each file by name, from Adobe's address for it, and its digest", async () => {
    const approved = await fileOf(root.certificate);
    const eu = await fileOf(root.certificate, { list: 'adobe/eu' });
    const network = adobeServer(
      new Map([
        [APPROVED, approved],
        [EU, eu],
      ]),
    );
    const get = routeOver(network, {
      adobe: { engine, publishers: [publisher.certificate] },
    });
    const first = await get('adobe/approved');
    expect(first.status).toBe(200);
    expect(first.headers.get('content-type')).toBe('application/octet-stream');
    expect(new Uint8Array(await first.arrayBuffer())).toEqual(approved);
    expect(await (await get('adobe/eu.sha256')).text()).toBe(await sha256Of(eu));
    expect(network.asked).toEqual([APPROVED, EU]);
  });

  test.each([
    'adobe/Approved',
    'adobe/other',
    'adobe/approved.pdf',
    'adobe/approved.sha256.sha256',
  ])('refuses %s, a name it doesn’t know', async (name) => {
    const response = await routeOver(adobeServer(new Map()), { adobe: { engine } })(name);
    expect(response.status).toBe(400);
  });

  test("refuses a file that isn't Adobe's, and tells the caller only the reason", async () => {
    const stranger = await createTestAdobePublisher();
    const network = adobeServer(
      new Map([[APPROVED, await fileOf(root.certificate, { key: stranger })]]),
    );
    const told: string[] = [];
    const response = await routeOver(network, {
      adobe: { engine, publishers: [publisher.certificate] },
      onRefusal: (refusal) => told.push(refusal.detail),
    })('adobe/approved');
    expect(response.status).toBe(502);
    expect(await response.json()).toStrictEqual({
      reason: 'not-a-list',
      message: 'what the publisher sent fails the list’s check',
    });
    expect(told).toHaveLength(1);
    expect(told[0]).not.toBe('what the publisher sent fails the list’s check');
  });

  test.each([
    ['answered with an error', () => new Response('down', { status: 503 })],
    ['sent a file that fails its check', () => new Response('%PDF-1.7', { status: 200 })],
  ])('waits a minute before it asks Adobe again when Adobe %s', async (_name, answer) => {
    vi.useFakeTimers({ toFake: ['Date'] });
    const good = await fileOf(root.certificate);
    let failing = true;
    const asked: string[] = [];
    const fetch = (async (input: RequestInfo | URL) => {
      asked.push(String(input));
      return failing ? answer() : new Response(new Uint8Array(good));
    }) as typeof globalThis.fetch;
    const get = routeOver(
      { fetch, asked },
      { adobe: { engine, publishers: [publisher.certificate] } },
    );
    expect((await get('adobe/approved')).status).toBe(502);
    expect((await get('adobe/approved')).status).toBe(502);
    vi.setSystemTime(Date.now() + 59_000);
    expect((await get('adobe/approved.sha256')).status).toBe(502);
    expect(asked).toEqual([APPROVED]);
    vi.setSystemTime(Date.now() + 1_000);
    failing = false;
    expect((await get('adobe/approved')).status).toBe(200);
    expect(asked).toEqual([APPROVED, APPROVED]);
  });

  test('refuses the file Adobe signed for the other list, at either address', async () => {
    const eu = await fileOf(root.certificate, { list: 'adobe/eu' });
    const network = adobeServer(new Map([[APPROVED, eu]]));
    const response = await routeOver(network, {
      adobe: { engine, publishers: [publisher.certificate] },
    })('adobe/approved');
    expect(response.status).toBe(502);
    expect(await response.json()).toMatchObject({ reason: 'not-a-list' });

    const snapshot = await readAdobeTrustList(eu, {
      list: 'adobe/approved',
      engine,
      publishers: [publisher.certificate],
    });
    expect(snapshot.lists).toEqual([]);
    expect(snapshot.failed).toMatchObject([{ list: 'adobe/approved', reason: 'not-authentic' }]);
  });

  test('never gives up a file for one Adobe signed earlier', async () => {
    const newer = await fileOf(root.certificate, { hoursAgo: 1 });
    const older = await fileOf(root.certificate, { hoursAgo: 5 });
    let served = newer;
    const network = adobeServer(new Map([[APPROVED, () => served]]));
    const get = routeOver(network, {
      adobe: { engine, publishers: [publisher.certificate] },
      refreshSeconds: 0,
    });
    expect(new Uint8Array(await (await get('adobe/approved')).arrayBuffer())).toEqual(newer);
    served = older;
    expect(new Uint8Array(await (await get('adobe/approved')).arrayBuffer())).toEqual(newer);
    expect(network.asked).toEqual([APPROVED, APPROVED]);
  });
});

describe('a page and its route', () => {
  test("trust a signer through Adobe's file, fetched by name", async () => {
    const network = adobeServer(new Map([[APPROVED, await fileOf(root.certificate)]]));
    const get = routeOver(network, { adobe: { engine, publishers: [publisher.certificate] } });
    const trust = adobeTrustLists({
      fetch: async (list) => {
        const response = await get(list);
        if (!response.ok) throw new Error(`${list}: ${response.status}`);
        return new Uint8Array(await response.arrayBuffer());
      },
      engine,
      lists: ['adobe/approved'],
      publishers: [publisher.certificate],
    });
    const doc = await engine.open({
      kind: 'bytes',
      bytes: await writeTestAdobeFile({ engine, signer, attachments: [], certify: false }),
    });
    try {
      const [verdict] = await validateSignatures(doc, { trust });
      expect(verdict).toMatchObject({
        trust: 'trusted',
        trustedThrough: {
          kind: 'adobe-approved',
          name: 'A listed root (Adobe Approved Trust List)',
          publisherChecked: true,
        },
      });
    } finally {
      await doc.close();
    }
  });
});

describe('publisherFetch', () => {
  test("fetches Adobe's files from Adobe, for a snapshot on the server", async () => {
    const network = adobeServer(
      new Map([[EU, await fileOf(root.certificate, { list: 'adobe/eu' })]]),
    );
    const fetchFromPublisher = publisherFetch({ fetch: network.fetch, lookup: null });
    const snapshot = await readAdobeTrustList(await fetchFromPublisher('adobe/eu'), {
      list: 'adobe/eu',
      engine,
      publishers: [publisher.certificate],
    });
    expect(snapshot.failed).toEqual([]);
    expect(snapshot.lists.map((record) => record.list)).toEqual(['adobe/eu']);
    expect(network.asked).toEqual([EU]);
    await expect(fetchFromPublisher('adobe/eu.sha256')).rejects.toThrow('no list named');
  });
});
