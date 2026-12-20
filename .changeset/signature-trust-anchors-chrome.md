---
'@embedpdf/viewer-chrome': minor
---

The signature panels now say "Valid, signer not checked" for a valid signature whose signer couldn't be checked, where they said "Valid, signer not trusted". That is a signature with no `trust`, or one a source of it couldn't answer for. "Valid, signer not trusted" stays for a signer your sources answered for and none vouches for.

The signature details popover translates the document, signature and signer results. It names the source that vouches for a trusted signer, lists sources that could not answer and offers "Show certificates". "Not revoked" appears only when a revocation answer contributed to the result. Self-signed and exempt certificates can require no answer.

Both panels show "Validating…" after an edit or a change to `trust`, even if the first check failed. If validation fails, they keep earlier results hidden and offer "Try again".

`trustedCertificates()` and `combineTrust()` are exported with the signers, with the `TrustedCertificate` type. The new `strings` keys in all 15 languages are `demo.signaturesValidationFailed`, `demo.signaturesRetry`, `demo.verdictValidUnchecked`, `demo.integrityValid`, `demo.integrityInvalid`, `demo.integrityIndeterminate`, `demo.cryptographyValid`, `demo.cryptographyInvalid`, `demo.cryptographyUnsupported`, `demo.trustTrusted`, `demo.trustUntrusted`, `demo.trustUnknown`, `demo.trustGap`, `demo.inspectShowCertificates` and `demo.inspectHideCertificates`.
