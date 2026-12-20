---
'@embedpdf/plugin-signature': minor
---

Changing `trust` checks signatures again, including when the first manual `validate()` is still running. A caller still receives the result it requested. Only results under the current trust can update the published verdicts or fire `onValidated`.

`hasPendingVerdicts()` and `verdictsPending` flag results from the previous trust. If validation fails with no current results, `hasValidationFailed()` and `validationFailed` let the app offer `validate()` again while hiding the previous result. A successful check clears both flags. Include the new methods and state fields in complete test doubles.

`timestampTrust` is optional, including on `SignatureSettings`. Omitting it or setting it to `null` uses `trust` when sealing a timestamp. Set a separate port to restrict the authorities allowed to timestamp your own seals.

`trustedCertificates()`, `combineTrust()` and `certificateSubject()` are re-exported with the signers, and the trust types (`TrustAnchor`, `TrustedCertificate`, `TrustProblem`, `TrustSource`, `TrustSourceGap` and the rest) with the contract.
