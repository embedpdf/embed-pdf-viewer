---
'@embedpdf/viewer': minor
---

Connect annotation sync from the viewer's config, and give a `documents` entry an `id` and open options of its own.

`sync` takes an order (`'client'` or `'server'`) or a connection, `clientSync(connect)` or `serverSync(connect)`, which the package now exports: `connect` is called for each document as it opens, with its id and its `doc.sync`, and may return a cleanup that runs as the document closes. A running viewer follows `sync`, from `.config` or the element's `.sync`: the next document that opens connects with the new one, and open documents keep their connection. `annotationNamePrefix` is what the names of new annotations start with, one prefix per author.

A new `src` now opens after the other changes made in the same task, whichever was set first, so its document opens with the `sync` and the `fetch` set with it.

A `documents` entry takes an `id` of your own and the options a document opens with: `identity`, `scope`, `sync`, `syncStorage` and `annotationNamePrefix`. An option an entry gives replaces the viewer's for that document.

The `id` names a document the viewer reads itself (a URL, a `File` or bytes) in every event and in what you keep per document, such as a sync room. The viewer never changes an `id` you give: the second document under one fails to open, with a `conflict` error in its tab.
