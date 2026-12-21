/**
 * The call that connects to the address its check found, over real HTTP to a local server.
 * Which addresses may be reached is given here, so the local server counts as a public one.
 */
import { createServer, type Server } from 'node:http';
import type { AddressInfo } from 'node:net';
import { afterAll, afterEach, beforeAll, describe, expect, test, vi } from 'vitest';

import { revocationRoute } from '../../src/server';
import { AddressRefused, connectingFetch, pinnedFetch } from '../../src/server/pinned-fetch';

let server: Server;
let port = 0;
const seen: string[] = [];

beforeAll(async () => {
  server = createServer((request, response) => {
    seen.push(`${request.method} ${request.url} ${request.headers.host}`);
    const chunks: Buffer[] = [];
    request.on('data', (chunk: Buffer) => chunks.push(chunk));
    request.on('end', () => {
      if (request.url === '/moved') {
        response.writeHead(302, { location: '/elsewhere' }).end();
        return;
      }
      response.writeHead(200, { 'content-type': 'text/plain', 'x-two': ['a', 'b'] });
      response.end(`${request.method} ${Buffer.concat(chunks).toString()}`);
    });
  });
  port = await new Promise<number>((done) =>
    server.listen(0, '127.0.0.1', () => done((server.address() as AddressInfo).port)),
  );
});

afterAll(
  () =>
    new Promise<void>((done) => {
      server.closeAllConnections();
      server.close(() => done());
    }),
);

const local = (address: string) => address === '127.0.0.1';

describe('a call that connects to the address its check found', () => {
  test('reaches the address the name leads to, and reads the answer', async () => {
    const call = (await connectingFetch(async () => ['127.0.0.1'], local))!;
    const response = await call(`http://lists.example:${port}/list?x=1`, {
      method: 'POST',
      body: new Uint8Array([104, 105]),
    });
    expect(response.status).toBe(200);
    expect(response.headers.get('x-two')).toBe('a, b');
    expect(await response.text()).toBe('POST hi');
    expect(seen.at(-1)).toBe(`POST /list?x=1 lists.example:${port}`);
  });

  test('follows no redirect', async () => {
    const call = (await connectingFetch(async () => ['127.0.0.1'], local))!;
    const response = await call(`http://lists.example:${port}/moved`, { redirect: 'manual' });
    expect(response.status).toBe(302);
    expect(response.headers.get('location')).toBe('/elsewhere');
  });

  test('connects nowhere when the name leads to an address that may not be reached', async () => {
    const before = seen.length;
    const call = (await connectingFetch(async () => ['127.0.0.1', '10.0.0.1'], local))!;
    await expect(call(`http://lists.example:${port}/`)).rejects.toThrow(AddressRefused);
    await expect(call(`http://lists.example:${port}/`)).rejects.toThrow(/10\.0\.0\.1/);
    expect(seen.length).toBe(before);
  });

  test('by default, a private address is never reached, also for a name', async () => {
    const call = (await pinnedFetch(async () => ['127.0.0.1']))!;
    await expect(call(`http://lists.example:${port}/`)).rejects.toThrow(AddressRefused);
  });
});

describe('the revocation route', () => {
  afterEach(() => {
    vi.unstubAllGlobals();
  });

  test('connects to the address its check found, not to what the name says next', async () => {
    // The global fetch would resolve the name again; it must not be called at all.
    const global = vi.fn(async () => new Response('reached'));
    vi.stubGlobal('fetch', global);
    // A name that answers with a public address for the check, and the server's own after.
    let asked = 0;
    const rebinding = async () => (asked++ === 0 ? ['93.184.216.34'] : ['127.0.0.1']);
    const before = seen.length;
    const response = await revocationRoute({ lookup: rebinding, cache: false })(
      new Request('https://app.example/route', {
        method: 'POST',
        body: JSON.stringify({ kind: 'crl', url: `http://rebound.example:${port}/list.crl` }),
      }),
    );
    expect(response.status).toBe(403);
    expect(await response.json()).toMatchObject({ reason: 'not-allowed' });
    expect(seen.length).toBe(before);
    expect(global).not.toHaveBeenCalled();
  });
});
