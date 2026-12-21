---
'@embedpdf/core-signature': minor
---

`createTestCertificateAuthority()` and `createTestTimestampAuthority()` take a `country`, the two letters put in the authority's own name. A trust source that picks a country's list by the certificate's name, such as the European Union's trusted lists, can then be tested with them.

`@embedpdf/core-signature/server` exports `forbiddenAddress()` and `runtimeLookup()`, the check `revocationRoute()` makes before it calls an address: only `http` and `https`, and a host that is a public address or a name that leads only to public ones. A route of your own that fetches addresses it was not given can make the same check.

`revocationRoute()` now connects to the address its check found. By default it calls an issuer with the runtime's own HTTP client (`node:http`, in Node, Bun and Deno), which resolves the name once and connects only when every address it leads to is public, so a name that answers with a public address for the check and a private one for the call is refused with `not-allowed`. With a `fetch` of your own, with `lookup: null`, or on a runtime without that client, such as a worker at the edge, the global `fetch` or yours is called as before. `pinnedFetch(lookup)` is that call, for a route of your own, and rejects with `AddressRefused`.

`revocationRoute()` refuses two more kinds of IPv6 address: NAT64 for a local network (`64:ff9b:1::/48`), and the old site-local range (`fec0::/10`), which some networks still route inside. `forbiddenAddress()` refuses them too.

A `trustAnchors()` request carries `atKind` and `check`. `atKind` says how `at` was set: `'timestamp'` for the time of a timestamp whose authority is trusted, or a `validationTime` of that kind passed in; `'now'` for the present. A source that allows something only for a time a timestamp proves reads it. `check` is the same object for every request of one `validateSignatures()` call, so a source that changes during a check can answer all of it from one version. A gap about a whole list has a source of the new kind `'trust-list'`, with the list's name in `list`.

A path is now held to the limits of every certificate you trust that it passes, not only to those of the one it ends at. A path through an issuing authority you trust for timestamps only, on its way to a root you trust for everything, no longer vouches for a signature, and a signer outside an issuer's `signers`, `policies` or `periods` is not trusted through the root above it. This holds for every certificate with the same public key as one you trust, whatever its name or source. The same certificate from two sources still vouches through each, within its own limits.
