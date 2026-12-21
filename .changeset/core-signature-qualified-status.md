---
'@embedpdf/core-signature': minor
---

Read `qualification` on a signature verdict and `timestamp.qualification` on a timestamp when a trust source supports the check. The result separates certificate use, signing device and signature status. A qualified result requires revocation evidence for the signer and any timestamps used to establish the validation time. A verified timestamped signature can establish when earlier revisions existed. A timestamp service must cover the token date as well as the validation date.

Custom sources can implement `TrustPort.qualification()` and check DER paths with `validateCertificatePath()`. The test authority can issue certificates with organization names, policies and qualified certificate statements.
