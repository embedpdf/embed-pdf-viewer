---
'@embedpdf/engine-core': minor
---

Add the optional `syncStorage` contract for server-ordered local documents. Storage adapters reserve one file version per account, load a complete checkpoint and commit incremental changes atomically. Test custom adapters with `runSyncStorageConformance` from `@embedpdf/engine-core/conformance`. Subscribe to `sync.recovery.onFailure` to retry persistence while the original operation is still pending. The recovery status tells callers when they must reopen. Check `sync.recovery.canDownloadCopy` before offering `downloadCopy()` to save local changes separately. Malformed checkpoint records report `invalid-checkpoint`. A newer format reports `unsupported-version`. Configure storage calls, worker replies and user retry decisions separately with `storageTimeoutMs`, `workerTimeoutMs` and `retryDecisionTimeoutMs`.

The local engine types now preserve the sync choice through `open()` and `doc.with()`. When the order is dynamic, check `doc.sync.order` to select the available methods.
