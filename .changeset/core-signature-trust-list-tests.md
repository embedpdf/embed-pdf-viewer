---
'@embedpdf/core-signature': minor
---

When a path passes through a listed issuer, its `uses`, `signers`, `policies` and `periods` now apply even if a trusted root sits above it. A signature previously accepted through that root can report `'outside-limits'`. Separate sources can still vouch independently for the same endpoint.

Trust sources receive `atKind` (`'timestamp'` or `'now'`) and a shared `check` object for each `validateSignatures()` call. A gap for a whole list identifies it by `source.kind === 'trust-list'` and `source.list`. Test certificate and timestamp authorities accept a two-letter `country`.

On supported servers, `revocationRoute()` now connects to the public address it verified. Custom fetchers, `lookup: null` and runtimes without a native HTTP client keep their existing behavior. The route also refuses site-local IPv6 and local-use NAT64 addresses. Use `forbiddenAddress()`, `runtimeLookup()`, `pinnedFetch()` and `AddressRefused` from `@embedpdf/core-signature/server` in custom routes.
