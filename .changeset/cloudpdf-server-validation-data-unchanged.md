---
'@cloudpdf/server': patch
---

The analysis of a signature reads `unchanged` when only data to check signatures with was added after it (`SIGNATURE_POLICY_VERSION` 10). It read `permitted`, as it does for a filled-in field. Cached analyses are computed again.

A field that got another drawing while the field itself was written again as it was is reported as changed. It could read `unchanged`, also for a field that a signature locks.
