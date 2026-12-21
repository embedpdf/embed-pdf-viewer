/**
 * The route a page fetches the European Union's lists through. The publishers' servers don't
 * let a web page read their lists, so the page asks a route of its app's own, by name. The
 * route decides where it goes; the page checks every list again.
 */
import type { HostLookup } from '@embedpdf/core-signature/server';
import { runtimeLookup } from '@embedpdf/core-signature/server';

import { DEFAULT_LIMITS } from '../xml/parse';
import { RelayRefusal } from './fetch-public';
import { createRelay, type TrustListRouteCache } from './relay';

export interface TrustListRouteOptions {
  /** The `fetch` the publishers are called with. Default: the global one. */
  fetch?: typeof globalThis.fetch;
  /**
   * Resolves a host name to its addresses, so a name that leads to a private address is
   * refused. Default: the runtime's resolver where it has one. `null` takes names at their word.
   */
  lookup?: HostLookup | null;
  /** The largest list it reads, in bytes. Default 16 MiB. */
  maxBytes?: number;
  /** How long a publisher may take, in milliseconds. Default 30000. */
  timeoutMs?: number;
  /** How often a list it holds is fetched again, in seconds. Default 3600. */
  refreshSeconds?: number;
  /** More certificates (DER) allowed to sign the list of lists. */
  publishers?: readonly Uint8Array[];
  /**
   * Where it also keeps each list it checked, by name, so a process that starts while a
   * publisher is down has a copy to serve. Each copy is checked again before it is served.
   */
  cache?: TrustListRouteCache;
}

const LIST_TYPE = 'application/vnd.etsi.tsl+xml';

/**
 * A route for `euTrustedLists()`, for any server that speaks the Fetch API:
 *
 * ```ts
 * export const GET = trustListRoute();
 * ```
 *
 * It answers the last two parts of the request's path (`eu/DE`, `eu/DE.sha256`), so it works
 * under any prefix, with `200` and the list, or the list's SHA-256 as hex text. Otherwise it
 * answers JSON `{ reason, message }`: `400` for a name it doesn't know, `404` for a list the
 * list of lists doesn't name, `405` for a request that isn't a `GET`, `502` when a publisher
 * answered with an error or with a list that fails its check, and `504` when it didn't answer.
 * A list it holds a good copy of is served instead of a refusal, and a list it couldn't get is
 * asked for again after a minute, not on every request.
 */
export function trustListRoute(
  options: TrustListRouteOptions = {},
): (request: Request) => Promise<Response> {
  const relay = relayOf(options);
  return async (request) => {
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return refuse(new RelayRefusal(405, 'bad-request', 'send a GET'));
    }
    const parts = new URL(request.url).pathname.split('/').filter((part) => part !== '');
    const name = parts.slice(-2).join('/');
    try {
      const bytes = await relay.get(name);
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), {
        status: 200,
        headers: {
          'content-type': name.endsWith('.sha256') ? 'text/plain; charset=utf-8' : LIST_TYPE,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch (error) {
      if (error instanceof RelayRefusal) return refuse(error);
      return refuse(new RelayRefusal(502, 'upstream-status', (error as Error).message));
    }
  };
}

function relayOf(options: TrustListRouteOptions) {
  let lookup: Promise<HostLookup | null> | null = null;
  return createRelay({
    fetch: options.fetch ?? ((input, init) => globalThis.fetch(input, init)),
    lookup: () =>
      (lookup ??= options.lookup === undefined ? runtimeLookup() : Promise.resolve(options.lookup)),
    maxBytes: options.maxBytes ?? DEFAULT_LIMITS.maxBytes,
    timeoutMs: options.timeoutMs ?? 30_000,
    publishers: options.publishers ?? [],
    refreshSeconds: options.refreshSeconds ?? 3600,
    cache: options.cache ?? null,
  });
}

function refuse(refusal: RelayRefusal): Response {
  return new Response(JSON.stringify({ reason: refusal.reason, message: refusal.message }), {
    status: refusal.status,
    headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
  });
}
