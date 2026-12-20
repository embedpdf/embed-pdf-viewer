---
'@embedpdf/viewer-chrome': minor
---

The signature panel's "Signed by" row now shows the name in the signer's certificate, and only for a signer you trust whose signature matches that certificate. Before, it showed the name the PDF states, for every signature.

For any other signature the row reads "Certificate holder". The name the PDF states has a row of its own, "Name stated in PDF", shown when it differs from the certificate's name or when the certificate can't be read. A document timestamp reads "Timestamp authority", with the authority's name. The new rows add three keys to `strings`, in all 15 languages: `demo.inspectCertificateHolder`, `demo.inspectStatedName` and `demo.inspectTimestampAuthority`.
