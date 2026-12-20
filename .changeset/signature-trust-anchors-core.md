---
'@embedpdf/core-signature': minor
---

Use `trustedCertificates()` to name trusted certificates and restrict them to signers or timestamp authorities. `combineTrust()` keeps each source's limits independent. The optional `TrustPort.trustAnchors()` also supports policies and periods. Policies apply to the whole path by default. Policy mappings are unsupported. Periods include `from` and exclude `until`.

Signature and timestamp verdicts report `trustedThrough`, `path`, `trustProblem`, `trustGaps` and `revocationAnswered`. Include these fields when constructing complete test doubles. `revocationAnswered` indicates whether an answer contributed to the result. A certificate exempt from revocation checks can read `good` without an answer.

Existing `anchors()` and `timestampAnchors()` implementations still work. These outcomes can change.

- A source that throws or rejects leaves a gap. Read `status`, `problem` and `gaps` on `validateChain()`, or `trust`, `trustProblem` and `trustGaps` on a `validateSignatures()` result. Trust is `unknown` unless another source vouches.
- Listing an issued signer alongside its issuer now allows the valid issuer path. Listing only that signer still gives `untrusted`. To trust only your seal, list the issuer with `signers: [sealCertificate]`.
- An unreadable entry in a bare certificate list gives `unknown` alone and allows `trusted` alongside a valid path. Both results include a gap. `trustedCertificates()` rejects bad input immediately with `InvalidArg`. Combining no sources or only empty bare lists gives `unknown` with `none-configured`.
- A timestamp authority trusted directly still needs a revocation answer if another certificate issued it. Without its issuer, revocation is `unknown` and long-term validation can turn off.
- A proven withdrawal on any accepted path counts, even when an issuer is supplied only by the app. A signature can change from `valid` to `invalid` and lose long-term validation. By default `addValidationInfo()` checks the proposed store before writing and refuses a withdrawal with `SignatureRefused` and reason `revoked`.
- `validateChain().path` now ends at the first qualifying anchor in source order, which can be farther away than the closest issuer. The displayed path can differ from the path that determines revocation.
