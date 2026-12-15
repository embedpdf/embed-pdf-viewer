---
'@embedpdf/core': minor
---

Pending edits and undo previews keep their submitted values when an app reuses its draft. Plugin authors can use `snapshotInput` before asynchronous work, `queue.withInput` for serial operations and `withTemporaryInput` to test for late reads.
