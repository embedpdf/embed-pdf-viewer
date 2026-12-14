---
'@embedpdf/engine-services': patch
---

Retrying an edit with the same operation ID after a rollback now applies it once. Only committed changes count toward undo history.
