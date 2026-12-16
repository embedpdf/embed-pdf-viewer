---
'@embedpdf/viewer-vue': minor
---

`<PDFViewer>` takes `sync` and `annotationNamePrefix`, to connect annotation sync for every document it opens.

`sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. It follows its prop: a new connection at every render is fine, since each document that opens is connected by the latest `connect`, in the same viewer. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author, read once.
