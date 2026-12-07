---
'@embedpdf/engine-core': minor
---

Add `DocumentSync`, the contract of `doc.sync` on a local document: `onChange` sends the records of each local write asked for after it returned, `apply` writes records from another copy of the same file as their writers wrote them, `snapshot` returns everything that differs from the file as opened, and `keyOf` and `refOf` map an annotation to its key and back. The sync types, `encodeSyncKey`, `decodeSyncKey` and the JSON codec (`stringifySyncChange`, `parseSyncChange`, `stringifySyncAnswer`, `parseSyncAnswer`) are exported from the package root. A write job says where the document's sync stood when the write was asked for (`syncNotStarted`, `syncSendsNothing`), and `keysOnlyChangeOf` gives the state a local change leaves when it needs no record: one that only makes or changes annotations that link to nothing, while nothing waits.
