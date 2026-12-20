---
'@embedpdf/core-signature': minor
---

Each result of `validateSignatures()` now has `signerName`: the name in the certificate that signed, which can differ from the name the PDF states in `signature.signer.name`.

`signerName` is the certificate's common name, or its organization when it has no common name. It is `null` when the certificate has neither, or can't be read. For a document timestamp it is the timestamp authority's name. The new `certificateSubject(der)` reads the parts of a certificate's name: common name, organization, unit, country, locality, email and serial number.
