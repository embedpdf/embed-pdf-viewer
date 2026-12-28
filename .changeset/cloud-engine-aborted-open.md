---
'@cloudpdf/engine': patch
---

Cancelling `engine.open()` just as the document opened closes the document. Before, the engine kept it until `destroy()`, and one opened from a grant went on renewing its session. Calling `destroy()` at that moment stops the renewing too.
