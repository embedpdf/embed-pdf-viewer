---
'@embedpdf/engine-services': patch
---

Allow the worker to capture incremental annotation checkpoints for server-ordered documents. A rolled-back edit leaves the previous checkpoint intact. Recovered submissions retain their original IDs and order.
