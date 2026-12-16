---
'@embedpdf/react': minor
---

Give `<Viewer>` a `sync` and an `annotationNamePrefix`: every document opens with them unless it gives its own.

`sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, and `connect` is called for each document as it opens. A connection written inline is fine: the viewer's setting stays the same at every render, each document is connected by the `connect` given as it started to open, and open documents keep their connection. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author.

The viewer updates its settings and callbacks together when React commits a render, before a child's `useEffect` opens a document. While a change of user is suspended, a document opens with the displayed user's identity, connection and `fetch`.
