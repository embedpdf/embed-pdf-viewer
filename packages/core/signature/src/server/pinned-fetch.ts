/**
 * A call that connects to the address its check found. Checking a name and then handing it to
 * `fetch` resolves it twice, and a name can answer with a public address the first time and a
 * private one the second. Here the name is resolved once, while connecting, and the connection
 * goes only to an address that passed.
 */
import { isPublicAddress, type HostLookup } from './public-address';

/** Why a call was not made: the address it would reach is not one a route may call. */
export class AddressRefused extends Error {
  constructor(message: string) {
    super(message);
    this.name = 'AddressRefused';
  }
}

/** The part of `node:http` and `node:https` this uses. */
interface NodeHttp {
  request(
    options: {
      protocol: string;
      hostname: string;
      port?: string;
      path: string;
      method: string;
      headers: Record<string, string>;
      signal?: AbortSignal;
      lookup: NodeLookup;
      agent: false;
    },
    onResponse: (response: NodeResponse) => void,
  ): {
    on(event: 'error', listener: (error: Error) => void): void;
    end(body?: Uint8Array): void;
  };
}

type NodeLookup = (
  hostname: string,
  options: { all?: boolean },
  callback: (
    error: Error | null,
    address?: string | { address: string; family: number }[],
    family?: number,
  ) => void,
) => void;

interface NodeResponse extends AsyncIterable<Uint8Array> {
  statusCode?: number;
  statusMessage?: string;
  headers: Record<string, string | string[] | undefined>;
  socket: { remoteAddress?: string } | null;
  destroy(): void;
}

/**
 * A `fetch` over the runtime's own HTTP client (`node:http`, which Bun and Deno have too) that
 * resolves a name with `lookup` while it connects, and connects only when every address the
 * name leads to is public. Rejects with {@link AddressRefused} when one isn't. Null where the
 * runtime has no such client, such as a worker at the edge, which cannot reach a private
 * network to begin with. It follows no redirect.
 */
export async function pinnedFetch(lookup: HostLookup): Promise<typeof globalThis.fetch | null> {
  return connectingFetch(lookup, isPublicAddress);
}

/** {@link pinnedFetch}, with the test of which addresses may be reached given. */
export async function connectingFetch(
  lookup: HostLookup,
  allowed: (address: string) => boolean,
): Promise<typeof globalThis.fetch | null> {
  let http: NodeHttp;
  let https: NodeHttp;
  try {
    // Named through variables so a bundler for another runtime leaves them alone.
    const httpName = 'node:http';
    const httpsName = 'node:https';
    [http, https] = await Promise.all([
      import(/* @vite-ignore */ httpName) as Promise<NodeHttp>,
      import(/* @vite-ignore */ httpsName) as Promise<NodeHttp>,
    ]);
  } catch {
    return null;
  }

  const resolve: NodeLookup = (hostname, options, callback) => {
    lookup(hostname).then(
      (addresses) => {
        const refused = addresses.find((address) => !allowed(address));
        if (addresses.length === 0 || refused) {
          callback(
            new AddressRefused(
              refused
                ? `${hostname} leads to ${refused}, a private or local address`
                : `${hostname} leads to no address`,
            ),
          );
          return;
        }
        const entries = addresses.map((address) => ({
          address,
          family: address.includes(':') ? 6 : 4,
        }));
        if (options.all) callback(null, entries);
        else callback(null, entries[0]!.address, entries[0]!.family);
      },
      (error: unknown) => callback(error instanceof Error ? error : new Error(String(error))),
    );
  };

  return async (input, init = {}) => {
    const url = new URL(input instanceof Request ? input.url : String(input));
    if (url.protocol !== 'http:' && url.protocol !== 'https:') {
      throw new AddressRefused(`only http and https addresses are asked, not ${url.protocol}`);
    }
    const headers: Record<string, string> = {};
    new Headers(init.headers).forEach((value, name) => (headers[name] = value));
    const body =
      init.body === undefined || init.body === null
        ? undefined
        : new Uint8Array(await new Response(init.body).arrayBuffer());
    if (body) headers['content-length'] = String(body.byteLength);
    const method = init.method ?? 'GET';
    const client = url.protocol === 'https:' ? https : http;

    return new Promise<Response>((settle, fail) => {
      const request = client.request(
        {
          protocol: url.protocol,
          hostname: url.hostname.replace(/^\[(.*)\]$/, '$1'),
          ...(url.port ? { port: url.port } : {}),
          path: `${url.pathname}${url.search}`,
          method,
          headers,
          ...(init.signal ? { signal: init.signal } : {}),
          lookup: resolve,
          // A connection of its own each time, so none is reused that this lookup didn't make.
          agent: false,
        },
        (response) => {
          // A runtime that skipped the lookup above is still held to it here.
          const peer = response.socket?.remoteAddress;
          if (peer !== undefined && !allowed(peer.replace(/^::ffff:(?=\d+\.)/, ''))) {
            response.destroy();
            fail(
              new AddressRefused(
                `${url.hostname} connected to ${peer}, a private or local address`,
              ),
            );
            return;
          }
          const status = response.statusCode ?? 0;
          if (status < 200 || status > 599) {
            response.destroy();
            fail(new Error(`${url.host} answered with HTTP ${status}`));
            return;
          }
          const responseHeaders = new Headers();
          for (const [name, value] of Object.entries(response.headers)) {
            for (const each of value === undefined ? [] : [value].flat()) {
              responseHeaders.append(name, each);
            }
          }
          const empty = method === 'HEAD' || [204, 205, 304].includes(status);
          settle(
            new Response(empty ? null : streamOf(response), {
              status,
              statusText: response.statusMessage ?? '',
              headers: responseHeaders,
            }),
          );
        },
      );
      request.on('error', fail);
      request.end(body);
    });
  };
}

/** A response's body as a web stream. */
function streamOf(response: NodeResponse): ReadableStream<Uint8Array> {
  const chunks = response[Symbol.asyncIterator]();
  return new ReadableStream<Uint8Array>({
    async pull(controller) {
      try {
        const { done, value } = await chunks.next();
        if (done) controller.close();
        else controller.enqueue(new Uint8Array(value));
      } catch (error) {
        controller.error(error);
      }
    },
    cancel() {
      response.destroy();
    },
  });
}
