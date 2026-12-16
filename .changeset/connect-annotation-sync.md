---
'@embedpdf/core': minor
---

Connect annotation sync when a document opens: `sync` on `documents.open()` also takes `clientSync(connect)` or `serverSync(connect)`. `connect` is called once per open document with its id and its `doc.sync`, and may return a cleanup that runs as the document closes.

The viewer's settings gain `sync` and `annotationNamePrefix`, beside `identity` and `scope`: every document opens with them unless it gives its own, and a document's `sync: null` opens it without sync. A change reaches the documents opened after it. `createSyncFollower()` is for a viewer whose `sync` is a prop: it answers with one connection per order, whose `connect` is the latest one given, so a connection written again at every render is no change of the setting. A document keeps the `connect` it reads as it starts to open, as it keeps its `identity` and `scope`.

A document opened with `sync` finishes the edits already made before it closes: what its plugins hold back is sent, and what the connection's handlers returned is waited for, for up to 10 seconds in all. A handler that fails is reported to the kernel's `report` with the document's id.
