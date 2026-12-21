/**
 * The server side of signing in a browser: the routes a web page reaches a timestamp
 * authority and certificate authorities through. They speak the Fetch API (`Request` in,
 * `Response` out), so they run on any server that does. The check of which addresses such a
 * route may call is here too, for routes of their own.
 */
export {
  revocationRoute,
  type RevocationRouteCache,
  type RevocationRouteOptions,
  type RevocationRouteRefusal,
} from './server/revocation-route';
export { timestampRoute, type TimestampRouteOptions } from './server/timestamp-route';
export { forbiddenAddress, runtimeLookup, type HostLookup } from './server/public-address';
export { AddressRefused, pinnedFetch } from './server/pinned-fetch';
export type { RevocationRouteRequest } from './revocation/http-source';
