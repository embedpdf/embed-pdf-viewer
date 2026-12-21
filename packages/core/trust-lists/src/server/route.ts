/**
 * The route a page fetches the European Union's lists and Adobe's files through. The
 * publishers' servers don't let a web page read their lists, so the page asks a route of its
 * app's own, by name. The route decides where it goes; the page checks every list again.
 */
import type { HostLookup } from '@embedpdf/core-signature/server';

import { messageOf } from '../freshness';
import { publicFetchOptionsOf, RelayRefusal, type TrustListRouteRefusal } from './fetch-public';
import { createRelay, type TrustListRouteAdobeOptions, type TrustListRouteCache } from './relay';

export interface TrustListRouteOptions {
  /**
   * The `fetch` the publishers are called with. Default: the runtime's own HTTP client,
   * connected to an address `lookup` gave and found public, where it has one (Node, Bun, Deno);
   * the global `fetch` elsewhere, or with `lookup: null`.
   */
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
  /**
   * Told each refusal, with what went wrong in words, for the server's own logs: a publisher's
   * status, a connection error, why a list failed its check. The caller gets only the reason.
   */
  onRefusal?: (refusal: TrustListRouteRefusalDetail) => void;
  /**
   * Serve Adobe's files too, checked with this engine as a page checks them. Without it the
   * route answers `404` for their names, and never fetches them.
   */
  adobe?: TrustListRouteAdobeOptions;
}

/** A refusal of the route, as `onRefusal` is told it. */
export interface TrustListRouteRefusalDetail {
  /** The name asked for, as the request's path gave it. */
  list: string;
  status: number;
  reason: TrustListRouteRefusal;
  /** What went wrong, in words. */
  detail: string;
}

/** What the caller is told for each reason: the same words whatever went wrong. */
const MESSAGES: Record<TrustListRouteRefusal, string> = {
  'bad-request': 'the route answers a GET for a list by its name',
  'not-listed': 'the route serves no such list',
  'not-allowed': 'the list is at an address the route does not call',
  'upstream-status': 'the publisher answered with an error',
  'too-large': 'the list is larger than the route reads',
  'not-a-list': 'what the publisher sent fails the list’s check',
  'no-answer': 'the publisher did not answer in time',
};

const LIST_TYPE = 'application/vnd.etsi.tsl+xml';
/** Adobe's files are PDFs; served as bytes to read, never to show. */
const ADOBE_FILE_TYPE = 'application/octet-stream';

/**
 * A route for `euTrustedLists()`, for any server that speaks the Fetch API:
 *
 * ```ts
 * export const GET = trustListRoute();
 * ```
 *
 * It answers the last two parts of the request's path (`eu/DE`, `eu/DE.sha256`,
 * `adobe/approved`), so it works under any prefix, with `200` and the list, or the list's
 * SHA-256 as hex text. Otherwise it answers JSON `{ reason, message }`: `400` for a name it
 * doesn't know, `404` for a list the list of lists doesn't name, or one of Adobe's files without
 * `adobe`, `405` for a request that isn't a `GET`, `502` when a publisher answered with an error
 * or with a list that fails its check, and `504` when it didn't answer. The message is the same
 * for each reason; what went wrong goes to `onRefusal`. A list it holds a good copy of is served
 * instead of a refusal, and a list it couldn't get is asked for again after a minute, not on
 * every request.
 */
export function trustListRoute(
  options: TrustListRouteOptions = {},
): (request: Request) => Promise<Response> {
  const relay = relayOf(options);
  const refuse = (list: string, refusal: RelayRefusal): Response => {
    options.onRefusal?.({
      list,
      status: refusal.status,
      reason: refusal.reason,
      detail: refusal.message,
    });
    return new Response(
      JSON.stringify({ reason: refusal.reason, message: MESSAGES[refusal.reason] }),
      {
        status: refusal.status,
        headers: { 'content-type': 'application/json', 'cache-control': 'no-store' },
      },
    );
  };
  return async (request) => {
    const parts = new URL(request.url).pathname.split('/').filter((part) => part !== '');
    const name = parts.slice(-2).join('/');
    if (request.method !== 'GET' && request.method !== 'HEAD') {
      return refuse(name, new RelayRefusal(405, 'bad-request', `a ${request.method} request`));
    }
    try {
      const bytes = await relay.get(name);
      return new Response(request.method === 'HEAD' ? null : new Uint8Array(bytes), {
        status: 200,
        headers: {
          'content-type': name.endsWith('.sha256')
            ? 'text/plain; charset=utf-8'
            : name.startsWith('adobe/')
              ? ADOBE_FILE_TYPE
              : LIST_TYPE,
          'cache-control': 'no-store',
          'x-content-type-options': 'nosniff',
        },
      });
    } catch (error) {
      if (error instanceof RelayRefusal) return refuse(name, error);
      return refuse(name, new RelayRefusal(502, 'upstream-status', messageOf(error)));
    }
  };
}

function relayOf(options: TrustListRouteOptions) {
  return createRelay({
    ...publicFetchOptionsOf(options),
    publishers: options.publishers ?? [],
    refreshSeconds: options.refreshSeconds ?? 3600,
    cache: options.cache ?? null,
    adobe: options.adobe ?? null,
  });
}
