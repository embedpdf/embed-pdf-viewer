---
'@embedpdf/plugin-signature': minor
---

Edits and changes to `trust` immediately mark signature verdicts pending. A manual `validate()` still returns its result to the caller. Only a check of the current document and trust can update the published verdicts or fire `onValidated`.

`hasPendingVerdicts()` and `verdictsPending` indicate that a replacement result is needed, even if the first check failed. Keep earlier verdicts hidden until the new check succeeds. If `hasValidationFailed()` or `validationFailed` is true, offer `validate()` again. Include the new methods and state fields in complete test doubles.

`timestampTrust` is optional, including on `SignatureSettings`. Omitting it or setting it to `null` uses `trust` when sealing a timestamp. Set a separate port to restrict the authorities allowed to timestamp your own seals.

`trustedCertificates()`, `combineTrust()` and `certificateSubject()` are re-exported with the signers, and the trust types (`TrustAnchor`, `TrustedCertificate`, `TrustProblem`, `TrustSource`, `TrustSourceGap` and the rest) with the contract.
