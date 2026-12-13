---
'@embedpdf/engine-services': patch
---

Keep the winning record for each changed annotation in the worker. Snapshots and simple annotation writes avoid repeated full-page reads, and visible attachments are read from the PDF on demand.
