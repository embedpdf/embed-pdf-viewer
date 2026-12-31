---
'@embedpdf/engine-services': patch
---

`later.undoneObjectNumbers` of a signature's analysis lists only objects that held another value for a while. It also listed objects that an app wrote again as they were, and `modifications.undone` was set for them. It is empty when something else is still changed.
