---
'@embedpdf/engine': minor
---

Open a local document with `sync: 'server'`, `identity.userId` and `syncStorage` to restore annotations and outstanding submissions offline. Use `indexedDBSyncStorage` in browsers or supply your own storage. Keep the original PDF and layer available. Recovery respects the same PDF permissions as an ordinary open. A successful edit waits for storage before the sender wakes, while other documents can continue working.

All views share `doc.sync.recovery`. The engine retries a storage failure once. Subscribe to `onFailure` before editing to offer a manual retry while the edit is pending. A successful retry resumes the document. Once the operation has rejected, a retry can still save the batch when available, then reopen the document. Signing or changing the base requires a fresh open. A second editor cannot take over an active IndexedDB slot.

By default each storage call has 30 seconds, worker writes and restores have 120 seconds, and users have 5 minutes to request a retry. Adjust these independently with `storageTimeoutMs`, `workerTimeoutMs` and `retryDecisionTimeoutMs`. A `restore-timeout` leaves the previous generation intact.
