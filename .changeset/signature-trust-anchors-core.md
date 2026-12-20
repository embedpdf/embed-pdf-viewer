---
'@embedpdf/core-signature': minor
---

A trust port can now say what each certificate it trusts is for, and a source that can't answer no longer fails the check. `TrustPort` gains an optional `trustAnchors()`, which answers with anchors that carry their uses (signers, timestamps), their source, and their limits: the signers they vouch for, the policies they accept and the periods they count in. `trustedCertificates()` builds such a port from your own certificates, and `combineTrust()` makes one port of several. A port with only `anchors()` and `timestampAnchors()` trusts what it trusted before.

Each verdict and each timestamp's facts gain `trustProblem` (why the signer isn't trusted, as a value to branch on), `trustedThrough` (the source that vouches), `path` (the certificates that were checked, the signer's first) and `trustGaps` (the sources that couldn't answer, also when another one vouched).

What changes:

- A trust port that rejects no longer rejects `validateSignatures()` and `validateChain()`. They resolve, with `trust: 'unknown'`, the reason, and the source in `trustGaps`. If you caught that rejection to learn that your trust source was down, read `trustGaps` instead.
- A timestamp authority whose own certificate is one of your timestamp anchors is asked about through the certificate that issued it. When that certificate is in the file, a withdrawal now reads `revoked`. When it isn't, revocation reads `unknown`, where both read `good` before, and long-term validation can turn off for it.
- Every anchor that could end a signer's path is tried, and a withdrawal shown on any of those paths reads `revoked`. A port that lists both a certificate and one above it on the same chain could read `good` before, when the withdrawal showed only on the longer path. `path` and `trustedThrough` now name the first anchor that holds in the order your port gives them, where `validateChain().path` used to end at the closest one.
- Listing only a signer's certificate, which didn't sign itself, still reads `untrusted`. Its reason now says to trust its issuer, with that certificate as its signer.
