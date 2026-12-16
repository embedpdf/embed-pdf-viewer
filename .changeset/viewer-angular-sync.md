---
'@embedpdf/viewer-angular': minor
---

`<epdf-pdf-viewer>` takes `[sync]` and `[annotationNamePrefix]`, to connect annotation sync for every document it opens.

`sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. It follows its input: the next document that opens is connected by the new one, in the same viewer, and open documents keep their connection. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author, read once.
