---
'@embedpdf/viewer-chrome': minor
---

The signature panels now say "Valid, signer not checked" for a valid signature whose signer couldn't be checked, where they said "Valid, signer not trusted". That is a signature with no `trust`, or one a source of it couldn't answer for. "Valid, signer not trusted" stays for a signer your sources answered for and none vouches for.

The signature details popover shows the Document, Signature and Signer answers in the viewer's language. Under "Signer": the source that vouches for a trusted signer, a line for each source that couldn't answer, and "Show certificates", which lists the certificates from the signer's to the one you trust. "Not revoked" shows only when somebody was asked: a certificate you trust as it is, which signed itself, has nobody, so the row isn't shown. When `trust` changes while the viewer runs, both panels show "Validating…" until the new answers are in, never the old ones.

`trustedCertificates()` and `combineTrust()` are exported with the signers, with the `TrustedCertificate` type. The new words add these keys to `strings`, in all 15 languages: `demo.verdictValidUnchecked`, `demo.integrityValid`, `demo.integrityInvalid`, `demo.integrityIndeterminate`, `demo.cryptographyValid`, `demo.cryptographyInvalid`, `demo.cryptographyUnsupported`, `demo.trustTrusted`, `demo.trustUntrusted`, `demo.trustUnknown`, `demo.trustGap`, `demo.inspectShowCertificates` and `demo.inspectHideCertificates`.
