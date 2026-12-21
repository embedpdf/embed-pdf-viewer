/**
 * A `GET` from a publisher's server: only to public addresses, also after a redirect, within a
 * size and a time limit. The addresses come from lists the relay checked, never from a caller,
 * and they are still checked: a list can name any address.
 */
import {
  AddressRefused,
  forbiddenAddress,
  pinnedFetch,
  runtimeLookup,
  type HostLookup,
} from '@embedpdf/core-signature/server';

import { DEFAULT_LIMITS } from '../xml/parse';

/** How many redirects are followed, each one checked like the first address. */
const MAX_REDIRECTS = 3;

/** Why the relay has no list to give: an HTTP status, a reason to branch on, and words. */
export class RelayRefusal extends Error {
  constructor(
    readonly status: number,
    readonly reason: TrustListRouteRefusal,
    message: string,
  ) {
    super(message);
    this.name = 'RelayRefusal';
  }
}

/** Why the route said no, in `reason` of its JSON answer. */
export type TrustListRouteRefusal =
  | 'bad-request'
  | 'not-listed'
  | 'not-allowed'
  | 'upstream-status'
  | 'too-large'
  | 'not-a-list'
  | 'no-answer';

export interface PublicFetchOptions {
  fetch: typeof globalThis.fetch;
  lookup: () => Promise<HostLookup | null>;
  maxBytes: number;
  timeoutMs: number;
}

/**
 * The options a route or a fetch of its own was given, with the defaults: the runtime's
 * resolver, and a call that connects to the address the check found where the runtime can
 * (`node:http`); the global `fetch` elsewhere, with `lookup: null`, or never when one is given.
 */
export function publicFetchOptionsOf(options: {
  fetch?: typeof globalThis.fetch;
  lookup?: HostLookup | null;
  maxBytes?: number;
  timeoutMs?: number;
}): PublicFetchOptions {
  let lookup: Promise<HostLookup | null> | null = null;
  const lookupOf = () =>
    (lookup ??= options.lookup === undefined ? runtimeLookup() : Promise.resolve(options.lookup));
  let call: Promise<typeof globalThis.fetch> | null = null;
  const callOf = () =>
    (call ??= lookupOf().then(async (names) =>
      names ? ((await pinnedFetch(names)) ?? globalThis.fetch) : globalThis.fetch,
    ));
  return {
    fetch: options.fetch ?? (async (input, init) => (await callOf())(input, init)),
    lookup: lookupOf,
    maxBytes: options.maxBytes ?? DEFAULT_LIMITS.maxBytes,
    timeoutMs: options.timeoutMs ?? 30_000,
  };
}

/** The bytes at `address`. Rejects with {@link RelayRefusal}. */
export async function fetchPublic(
  address: string,
  options: PublicFetchOptions,
): Promise<Uint8Array> {
  let url = new URL(address);
  const timeout = new AbortController();
  const timer = setTimeout(() => timeout.abort(), options.timeoutMs);
  try {
    let response: Response;
    for (let hop = 0; ; hop++) {
      const forbidden = await forbiddenAddress(url, await options.lookup());
      if (forbidden) throw new RelayRefusal(502, 'not-allowed', forbidden);
      try {
        response = await options.fetch(url, {
          headers: { accept: 'application/vnd.etsi.tsl+xml, application/xml;q=0.9, */*;q=0.5' },
          redirect: 'manual',
          signal: timeout.signal,
        });
      } catch (error) {
        if (error instanceof AddressRefused) {
          throw new RelayRefusal(502, 'not-allowed', error.message);
        }
        throw new RelayRefusal(
          504,
          'no-answer',
          timeout.signal.aborted
            ? `${url.host} did not answer within ${options.timeoutMs} ms`
            : `${url.host} did not answer: ${(error as Error).message}`,
        );
      }
      const moved = redirectOf(response, url);
      if (moved === null) break;
      if (hop >= MAX_REDIRECTS) {
        throw new RelayRefusal(
          502,
          'upstream-status',
          `${url.host} redirects more than ${MAX_REDIRECTS} times`,
        );
      }
      url = moved;
    }
    if (response.status !== 200) {
      throw new RelayRefusal(
        502,
        'upstream-status',
        `${url.host} answered HTTP ${response.status}`,
      );
    }
    return await readUpTo(response, options.maxBytes, url, timeout.signal);
  } finally {
    clearTimeout(timer);
  }
}

/** Where a response sends the caller on, or null when it doesn't. */
function redirectOf(response: Response, from: URL): URL | null {
  if (response.type === 'opaqueredirect') {
    throw new RelayRefusal(
      502,
      'upstream-status',
      `${from.host} redirects, and this runtime does not say where to`,
    );
  }
  if (![301, 302, 303, 307, 308].includes(response.status)) return null;
  const location = response.headers.get('location');
  if (!location || !URL.canParse(location, from)) {
    throw new RelayRefusal(502, 'upstream-status', `${from.host} redirects to no address`);
  }
  return new URL(location, from);
}

/** The body, read up to `limit` bytes. */
async function readUpTo(
  response: Response,
  limit: number,
  url: URL,
  signal: AbortSignal,
): Promise<Uint8Array> {
  const tooLarge = () =>
    new RelayRefusal(502, 'too-large', `the list at ${url.host} is over ${limit} bytes`);
  const declared = Number(response.headers.get('content-length'));
  if (Number.isFinite(declared) && declared > limit) throw tooLarge();
  if (!response.body) return new Uint8Array();
  const reader = response.body.getReader();
  const chunks: Uint8Array[] = [];
  let size = 0;
  try {
    for (;;) {
      const { done, value } = await reader.read();
      if (done) break;
      size += value.byteLength;
      if (size > limit) {
        await reader.cancel();
        throw tooLarge();
      }
      chunks.push(value);
    }
  } catch (error) {
    if (error instanceof RelayRefusal) throw error;
    throw new RelayRefusal(
      504,
      'no-answer',
      signal.aborted
        ? `the list at ${url.host} did not arrive within the time allowed`
        : `the list at ${url.host} broke off`,
    );
  }
  const bytes = new Uint8Array(size);
  let at = 0;
  for (const chunk of chunks) {
    bytes.set(chunk, at);
    at += chunk.byteLength;
  }
  return bytes;
}
