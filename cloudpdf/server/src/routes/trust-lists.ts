import { trustListRoute, type TrustListRouteOptions } from '@embedpdf/core-trust-lists/server';
import type { FastifyInstance } from 'fastify';

import { tooManyRequests } from './_helpers';
import { RequestRateLimiter } from '../app/request-rate-limiter';

/** The route's pattern: a list's name follows, as a check asks for it (`eu/DE`, `eu/DE.sha256`). */
export const TRUST_LISTS_ROUTE = '/v1/trust-lists/*';

/**
 * The origin the relay's requests carry. It reads only their path, so no host a caller sends
 * reaches it.
 */
const RELAY_ORIGIN = 'http://trust-lists.in-process';

export interface TrustListRouteDeps {
  /** What the relay is built with: the publishers' `fetch`, its limits, more publishers. */
  relay: TrustListRouteOptions;
  /** Test seam; production uses the default below. */
  ipAttemptLimit?: { maxAttempts: number; windowMs: number };
}

/**
 * `GET /v1/trust-lists/{list}`: the European Union's trusted lists, relayed by name to the pages
 * that check signatures, which can't fetch them themselves. The answers are
 * `trustListRoute()`'s: it decides where it calls, checks each list, keeps the last good one and
 * fetches again on its own schedule. One relay serves every request, so its copies and its
 * schedule are this process's. The caller is told only why it refused; what went wrong goes to
 * the server's log, at `warn` when the publisher or its list is at fault (a `5xx`) and at `info`
 * for a request the route can't answer (a `4xx`).
 *
 * Public: the lists are public, and a request names a list, never a document. Attempts are
 * counted per visitor's address before any work, as on the grant exchange; a budget is far
 * above what a page asks for (the list of lists and a few countries, or 32 lists for all), and
 * per replica, with fairness across replicas left to the edge.
 */
export async function registerTrustListRoutes(
  app: FastifyInstance,
  deps: TrustListRouteDeps,
): Promise<void> {
  const relay = trustListRoute({
    ...deps.relay,
    onRefusal: (refusal) => {
      deps.relay.onRefusal?.(refusal);
      const { list, status, reason, detail } = refusal;
      const fields = { trustList: list, status, reason, detail };
      if (status >= 500) app.log.warn(fields, 'trust list refused');
      else app.log.info(fields, 'trust list refused');
    },
  });
  const ipAttempts = new RequestRateLimiter(
    deps.ipAttemptLimit ?? { maxAttempts: 120, windowMs: 60_000 },
  );

  app.get(TRUST_LISTS_ROUTE, async (req, reply) => {
    // Counted before the first await, so a burst can't overshoot the budget.
    const blockedMs = ipAttempts.consume(req.ip);
    if (blockedMs > 0) return tooManyRequests(reply, blockedMs);

    // A HEAD is answered from the GET's bytes, so its length is the list's.
    const answer = await relay(new Request(new URL(req.url, RELAY_ORIGIN), { method: 'GET' }));
    reply.code(answer.status);
    answer.headers.forEach((value, name) => {
      reply.header(name, value);
    });
    return reply.send(Buffer.from(await answer.arrayBuffer()));
  });
}
