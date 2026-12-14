---
'@embedpdf/engine-core': minor
---

Add the optional `syncStorage` contract for server-ordered local documents. Storage adapters reserve one file version per account, load a complete checkpoint and commit incremental changes atomically. Test custom adapters with `runSyncStorageConformance` from `@embedpdf/engine-core/conformance`. The recovery status tells callers when they can retry storage and when they must reopen.
