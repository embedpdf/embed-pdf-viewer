---
'@embedpdf/engine-core': minor
---

`runSignatureConformance()` checks what a signing candidate's digest tells: two candidates of the same document with the same inputs and signing time have different digests, for a signature and a document timestamp, and a signed revision's `/ID` gets a new second half while an encrypted file keeps its first. `SignatureConformanceFixtures` takes an optional `encrypted` fixture with its `password` for the encrypted file. Layer sessions in the suite now open with every permission, as its other sessions do.
