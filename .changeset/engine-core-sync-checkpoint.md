---
'@embedpdf/engine-core': patch
---

Add internal support for saving, validating and reopening server-ordered annotation checkpoints. The worker receives the current writer and permissions separately from the saved annotations, confirmations and pending submissions. A committed worker response can carry incremental checkpoint changes with their own transferable file bytes.
