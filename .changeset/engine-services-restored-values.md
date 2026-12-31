---
'@embedpdf/engine-services': patch
---

`later.undoneObjectNumbers` of a signature's analysis lists only objects that hold the signed value again after an update that changed the document. It also listed objects that an app wrote again as they were, and `modifications.undone` was set for them. It is empty when something else is still changed.
