---
'@embedpdf/engine-core': minor
---

Add the optional `syncStorage` contract for server-ordered local documents. Storage adapters reserve one file version per account, load a complete checkpoint and commit incremental changes atomically. Test custom adapters with `runSyncStorageConformance` from `@embedpdf/engine-core/conformance`. Subscribe to `sync.recovery.onFailure` to retry persistence while the original operation is still pending. The recovery status tells callers when they must reopen. Check `sync.recovery.canDownloadCopy` before offering `downloadCopy()` to save local changes separately. Malformed checkpoint records report `invalid-checkpoint`. A newer format reports `unsupported-version`. Configure storage calls, worker replies and user retry decisions separately with `storageTimeoutMs`, `workerTimeoutMs` and `retryDecisionTimeoutMs`.

Use `stringifySyncSnapshot` and `parseSyncSnapshot` for JSON broadcasts of accepted rows and for complete snapshots. They carry referenced resources as base64 and enforce the transfer limits. The `SyncSnapshot` object contains only `base`, `records` and `resources`. The JSON helpers add and validate `format: 'embedpdf/sync-snapshot'` and `version: 1`. Parsing reports `unsupported-version` before reading records from a different version and verifies resource hashes for supported messages.

The local engine types now preserve the sync choice through `open()` and `doc.with()`. When the order is dynamic, check `doc.sync.order` to select the available methods.
