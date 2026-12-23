---
'@embedpdf/engine-core': minor
---

`sync.apply()` now includes `authorId` on each `dropped` entry, with the user ID supplied for that record or `null` for trusted input.

With name prefixes, an edit can wait for its annotation and be refused during someone else's call. Use `drop.authorId` to identify the sender and `drop.record.key` to identify the annotation. If you construct `SyncDrop` values yourself, including in test doubles, supply the new required field.
