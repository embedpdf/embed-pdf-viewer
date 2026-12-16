---
'@embedpdf/svelte': minor
---

Give `<Viewer>` a `sync` and an `annotationNamePrefix`: every document opens with them unless it gives its own.

`sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. A connection written inline is fine: the viewer's setting stays the same when what it reads changes, each document is connected by the `connect` given as it started to open, and open documents keep their connection. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author.

The props that are the viewer's settings (`identity`, `scope`, `sync`, `annotationNamePrefix`, `accent`, `page`) now reach the kernel before the effects of the update that brought them, so a document a child opens in an effect opens with them.
