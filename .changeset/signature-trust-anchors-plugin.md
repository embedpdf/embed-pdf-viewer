---
'@embedpdf/plugin-signature': minor
---

Changing the `trust` setting now checks every signature again, and `hasPendingVerdicts()` says the verdicts at hand are from before the change. It is `true` from `updateSettings({ trust })` until a check under the new `trust` has its verdicts, and the state has the same as `verdictsPending`. A check that started under an older `trust` publishes nothing when it ends. That includes one you asked for with `validate()`, which still resolves with the verdicts it found, where before it published them.

The new `timestampTrust` setting says which timestamp authorities may timestamp what the plugin seals. Without it, `trust` does, as before. Set it once `trust` holds more than your own certificates, so a wide source can't timestamp your signatures and a source that can't answer doesn't stop a signing.

`trustedCertificates()`, `combineTrust()` and `certificateSubject()` are re-exported with the signers, and the trust types (`TrustAnchor`, `TrustedCertificate`, `TrustProblem`, `TrustSource`, `TrustSourceGap` and the rest) with the contract.
