---
'@embedpdf/plugin-signature': minor
---

Set `validationRevocation` alongside `trust` to fetch missing issuer certificates and revocation answers during signature checks. This is off by default and leaves the PDF unchanged. The existing `revocation` setting still controls storing evidence when signing.
