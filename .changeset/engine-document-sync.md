---
'@embedpdf/engine': minor
---

Add `doc.sync` to every document the local engine opens. `onChange` gets the records of each local write once its events are published; `apply` writes records from another copy of the same file, refused with `Conflict` (`details.reason: 'other-version'`) when they belong to another file, and its writes fire the usual events as the writer's session (`origin.kind: 'remote'`) and keep no undo; `snapshot()` returns everything that differs from the file as opened, ready to store as rows and apply on the next open.
