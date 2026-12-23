---
'@cloudpdf/engine': minor
---

A signature needs no `field` on the cloud engine either: `sign(doc, { key })` and `prepare({})` seal or certify the document, and the server makes a field that shows nowhere.

It needs a server of version 3.10. An older one is never asked: the call fails with `NotImplemented`, with `details.needs` and `details.serverVersion`. A document timestamp with no `field` still needs 3.3.
