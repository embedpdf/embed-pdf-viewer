---
'@embedpdf/engine': minor
---

Make local annotation synchronization opt-in when opening a document. Pass `{ sync: true }` to `engine.open` for documents that will exchange records. Without it, editing and undo skip sync tracking, and `doc.sync` reports `Conflict` with reason `sync-disabled`. Reopen the document to enable tracking.
