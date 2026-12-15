---
'@embedpdf/core': minor
---

Connect annotation sync when a document opens: `sync` on `documents.open()` also takes `clientSync(connect)` or `serverSync(connect)`. `connect` is called once per open document with its id and its `doc.sync`, and may return a cleanup that runs as the document closes.

A document opened with `sync` finishes the edits already made before it closes: what its plugins hold back is sent, and what the connection's handlers returned is waited for, for up to 10 seconds in all. A handler that fails is reported to the kernel's `report` with the document's id.
