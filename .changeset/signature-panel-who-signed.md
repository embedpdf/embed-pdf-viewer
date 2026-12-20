---
'@embedpdf/viewer-chrome': minor
---

The signature panel's "Signed by" row now shows the name in the signer's certificate, and only when the signature is valid: you trust the signer, the document has no change the signature forbids, and the certificate wasn't withdrawn. Before, it showed the name the PDF states, for every signature.

In every other case the row reads "Certificate holder": a signer you don't trust or that couldn't be checked, a document changed after signing, a withdrawn certificate. The name the PDF states has a row of its own, "Name stated in PDF", shown when it differs from the certificate's name or when the certificate can't be read. A document timestamp follows the same rule: its row reads "Timestamp authority" when the timestamp is valid, and "Certificate holder" in every other case. The authority's name under a signature's own "Timestamp" row follows it too: it shows only when that timestamp is valid, and the time shows in every case. The new rows add three keys to `strings`, in all 15 languages: `demo.inspectCertificateHolder`, `demo.inspectStatedName` and `demo.inspectTimestampAuthority`.
