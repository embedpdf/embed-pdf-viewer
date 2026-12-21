---
'@embedpdf/core-signature': minor
---

A signature's verdict says whether it is a qualified electronic signature or seal, in `qualification`, when one of your trust sources answers it, such as the European Union's trusted lists. It keeps three answers apart: what the certificate was for (`certificate.forSignatures`, `forSeals`, `forWebsites`, at the time judged and on the day it was issued), whether its key was in a qualified device (`device`), and what that makes the signature (`signature`, `kind`), which needs both `summary` and `persistedSummary` to be `'valid'` and `revocation` to be `'good'`. A timestamp's facts say whether the token is a qualified electronic timestamp, in `timestamp.qualification`, which needs the authority's `revocation` to be `'good'` too. `problem` says why an answer isn't `'qualified'`, `warnings` what doesn't fit, and `gaps` the lists that couldn't be used.

A trust source answers through an optional `qualification` member of `TrustPort`. `combineTrust()` asks every source that has one: answers that agree count once, and two that differ are `'unknown'`. `validateCertificatePath()` checks a path from a listed certificate to the one judged at a time, for a source of your own. `issueSigner()` of the test authority takes `qcStatements` and `policies`, and `createTestCertificateAuthority()` an `organization`, to try it without the network.
