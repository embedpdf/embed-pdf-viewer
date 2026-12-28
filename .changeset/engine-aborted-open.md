---
'@embedpdf/engine': patch
---

Cancelling `engine.open()` just as the document opened no longer leaves it open inside the engine, where its id could not be opened again ("document session already open"). `abort()` now either cancels the open, and the id is free, or comes too late, and the call gives you the document to close.

The same goes for `doc.signatures.prepare()`: cancelling it could leave a signing pending that nobody had the id of, and every later edit was refused with `SigningPending`. An open refused for its options, such as a scope that needs an `identity`, leaves its id free too.
