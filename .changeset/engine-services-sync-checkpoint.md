---
'@embedpdf/engine-services': patch
---

The worker can capture incremental annotation checkpoints and restore them when a document opens or unlocks. It checks access before restoring the PDF and preserves the original submission IDs and order for retries. The worker sends each batch after the PDF commits, including answers that only change the pending queue. A rollback sends nothing. When synchronization replaces an attached file, the worker preserves the file dates supplied in its record.
