---
'@embedpdf/core-signature': minor
---

`createTestCertificateAuthority()` and `createTestTimestampAuthority()` take a `country`, the two letters put in the authority's own name. A trust source that picks a country's list by the certificate's name, such as the European Union's trusted lists, can then be tested with them.
