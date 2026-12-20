---
'@embedpdf/viewer': minor
---

`trustedCertificates()` and `combineTrust()` are now exported from the viewer, with the `TrustedCertificate` type, to write `plugins.signature.trust`. `trustedCertificates()` lists your certificates with what each is for and the name the viewer shows for it, and `combineTrust()` puts several sources together.

When you edit a document or change `plugins.signature.trust`, the viewer hides the previous results until the new check succeeds. Both signature panels offer a retry if validation fails. "Not revoked" requires an actual revocation answer.
