---
'@embedpdf/engine': minor
---

Open a local document with `sync: 'server'`, `identity.userId` and `syncStorage` to restore annotations and outstanding submissions offline. Use `indexedDBSyncStorage` in browsers or supply your own storage. Keep the original PDF and layer available. Recovery respects the same PDF permissions as an ordinary open. A successful edit waits for storage before the sender wakes, while other documents can continue working.

TypeScript infers the sync methods from the order you pass to `open()`. A document opened with `sync: 'server'` exposes `doc.sync.pending()` directly. Views created with `doc.with()` preserve that choice.

Send confirmed rows or a full snapshot as versioned JSON with `stringifySyncSnapshot`. Use `parseSyncSnapshot` before `doc.sync.apply()` to check the version and verify attachment bytes. Regenerate any unversioned snapshot JSON saved with a prerelease build.

All views share `doc.sync.recovery`. The engine retries a storage failure once. Subscribe to `onFailure` before editing to offer a manual retry while the edit is pending. A successful retry resumes the document. Once the operation has rejected, a retry can still save the batch when available, then reopen the document. Signing or changing the base requires a fresh open. A second editor cannot take over an active IndexedDB slot.

When storage fails after the worker finishes, `doc.sync.recovery.downloadCopy()` can save a separate PDF with unsaved fields and unconfirmed edits. Check `canDownloadCopy` before offering it. Keep the original file and checkpoint for synchronization.

By default each storage call has 30 seconds, worker writes, restores and recovery copies have 120 seconds, and users have 5 minutes to request a retry. Adjust these independently with `storageTimeoutMs`, `workerTimeoutMs` and `retryDecisionTimeoutMs`. A `restore-timeout` leaves the previous generation intact.
