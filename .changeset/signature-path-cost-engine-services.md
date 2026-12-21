---
'@embedpdf/engine-services': patch
---

Reading a document's security store reads each entry once and at most 2,000 entries of each kind, so a file holding thousands no longer stalls whoever opens it.
