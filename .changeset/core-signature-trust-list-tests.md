---
'@embedpdf/core-signature': minor
---

`createTestCertificateAuthority()` and `createTestTimestampAuthority()` take a `country`, the two letters put in the authority's own name. A trust source that picks a country's list by the certificate's name, such as the European Union's trusted lists, can then be tested with them.

`@embedpdf/core-signature/server` exports `forbiddenAddress()` and `runtimeLookup()`, the check `revocationRoute()` makes before it calls an address: only `http` and `https`, and a host that is a public address or a name that leads only to public ones. A route of your own that fetches addresses it was not given can make the same check.

`revocationRoute()` refuses two more kinds of IPv6 address: NAT64 for a local network (`64:ff9b:1::/48`), and the old site-local range (`fec0::/10`), which some networks still route inside. `forbiddenAddress()` refuses them too.

A `trustAnchors()` request carries `atKind` and `check`. `atKind` says how `at` was set: `'timestamp'` for the time of a timestamp whose authority is trusted, or a `validationTime` of that kind passed in; `'now'` for the present. A source that allows something only for a time a timestamp proves reads it. `check` is the same object for every request of one `validateSignatures()` call, so a source that changes during a check can answer all of it from one version. A gap about a whole list has a source of the new kind `'trust-list'`, with the list's name in `list`.
