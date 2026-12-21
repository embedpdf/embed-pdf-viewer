---
'@embedpdf/core-trust-lists': minor
---

`euTrustedLists()` and `trustList()` now check whether certificates, signing devices and timestamp authorities qualify using the same lists as the trust check. A provider name mismatch or conflicting evidence leaves qualification unknown. Use `createTestTrustList()` with service qualifications for offline tests.
