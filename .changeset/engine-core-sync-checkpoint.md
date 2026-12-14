---
'@embedpdf/engine-core': minor
---

Add the optional `syncStorage` contract for server-ordered local documents. Storage adapters reserve one file version per account, load a complete checkpoint and commit incremental changes atomically. Test custom adapters with `runSyncStorageConformance` from `@embedpdf/engine-core/conformance`. Subscribe to `sync.recovery.onFailure` to retry persistence while the original operation is still pending. The recovery status tells callers when they must reopen. Use `restoreTimeoutMs` for the worker restore deadline independently of `timeoutMs`.
