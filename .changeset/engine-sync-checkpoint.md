---
'@embedpdf/engine': minor
---

Open a local document with `sync: 'server'`, `identity.userId` and `syncStorage` to restore annotations and outstanding submissions offline. Use `indexedDBSyncStorage` in browsers or supply your own storage. Keep the original PDF and layer available. Recovery respects the same PDF permissions as an ordinary open. A successful edit waits for storage before the sender wakes, while other documents can continue working.

All views share `doc.sync.recovery`. After a storage failure, retry the same batch when available and reopen the document. Signing or changing the base requires a fresh open. A second editor cannot take over an active IndexedDB slot.
