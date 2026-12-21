---
'@cloudpdf/server': minor
---

The server can relay the European Union's trusted lists to the pages that check signatures, by name, at `GET /v1/trust-lists/{list}`. Turn it on with `CLOUDPDF_TRUST_LISTS=1`, or `trustLists` in `buildApp()`; it is off by default. A viewer on the cloud engine then points `euTrustedLists({ fetch })` at the server and needs no route of its own. The route takes no token, answers only with a valid license, and answers each visitor's address up to 120 times a minute, then `429` with `Retry-After`. A refusal tells the caller only its reason; what went wrong goes to the server's log as `trust list refused`. The server judges no signature: the page checks every list and every signature itself.
