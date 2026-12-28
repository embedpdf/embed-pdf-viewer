---
'@cloudpdf/engine': patch
---

Cancelling `engine.open()` just as the document opened closes the document. Before, the engine kept it until `destroy()`, and one opened from a grant went on renewing its session. Calling `destroy()` while a document opens stops the renewing too, and refuses an open that still waits for the document's first answer.
