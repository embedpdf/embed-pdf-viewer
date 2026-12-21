---
'@embedpdf/core-trust-lists': minor
---

Add EU trusted lists to `validateSignatures()` with `euTrustedLists({ fetch })` from `@embedpdf/core-trust-lists/eu`. By default, each check loads only the countries it needs. Results identify the provider in `trustedThrough` and report unavailable lists in `trustGaps`.

Use `trustListRoute()` from `@embedpdf/core-trust-lists/server` to serve signed lists to browsers and `indexedDbTrustListCache()` to keep verified copies between visits. For server-side verification, use `readEuTrustedLists()` with `publisherFetch()` and pass the snapshot to `trustList()`. Use `createTestTrustList()` for offline tests.
