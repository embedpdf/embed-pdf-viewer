---
'@embedpdf/angular': minor
---

`provideEmbedPdf()` takes `sync` and `annotationNamePrefix`: every document opens with them unless it gives its own.

`sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author. Change either later with `inject(EpdfViewer).updateSettings()`: the documents opened after it use the new one.
