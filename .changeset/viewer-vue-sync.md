---
'@embedpdf/viewer-vue': minor
---

`<PDFViewer>` takes `sync` and `annotationNamePrefix`, to connect annotation sync for every document it opens.

`sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. It follows its prop: a new connection at every render is fine, since each document is connected by the `connect` given as it started to open, in the same viewer. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author, read once.
