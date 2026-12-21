---
'@embedpdf/core-signature': minor
---

Read `qualification` on a signature verdict and `timestamp.qualification` on a timestamp when a trust source supports the check. The result separates certificate use, signing device and signature status. A qualified result requires revocation evidence for the signer and any timestamps used to establish the validation time. Existing trust and validity results are unchanged.

Custom sources can implement `TrustPort.qualification()` and check DER paths with `validateCertificatePath()`. The test authority can issue certificates with organization names, policies and qualified certificate statements.
