---
'@embedpdf/plugin-form': minor
---

`repair()` resolves once the form is read again, so `list()` shows the repaired fields and `onResynced` has fired by then. Before, it resolved with the engine's counts while that read was still running. The host lens (`@embedpdf/plugin-form/contract/host`) gains `whenSynced()`, which resolves once the fields have applied every confirmed change, including the reads that events started: the signature plugin waits for it after a signing.
