---
'@cloudpdf/server': minor
---

Self-hosted CloudPDF servers can relay EU trusted lists to browsers at `GET /v1/trust-lists/{list}`. Enable the route with `CLOUDPDF_TRUST_LISTS=1` or `trustLists` in `buildApp()`. It is off by default.

The route needs no document token and remains available in restricted read-only mode. Each instance allows 120 requests per minute per client IP. A `429` response includes `Retry-After` and the error code `TooManyRequests`.

`CLOUDPDF_TRUST_PROXY=1` now trusts one hop for all per-IP limits. Previously it trusted the entire forwarded chain. Set the correct hop count or trusted proxy addresses if your server sits behind multiple proxies.
