---
'@embedpdf/core-signature': minor
---

`createTestCertificateAuthority()` and `createTestTimestampAuthority()` take a `country`, the two letters put in the authority's own name. A trust source that picks a country's list by the certificate's name, such as the European Union's trusted lists, can then be tested with them.

`@embedpdf/core-signature/server` exports `forbiddenAddress()` and `runtimeLookup()`, the check `revocationRoute()` makes before it calls an address: only `http` and `https`, and a host that is a public address or a name that leads only to public ones. A route of your own that fetches addresses it was not given can make the same check.
