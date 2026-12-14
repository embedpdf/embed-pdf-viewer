---
'@embedpdf/engine-core': minor
---

Add client and server ordering to the local annotation sync API. Choose `sync: 'client'` or `sync: 'server'` at open and narrow `DocumentSync` by its `order` property. Omit the option to disable tracking.

The package root exports the sync types, key helpers and JSON codecs. Use `SyncSubmission` to retry an edit with its original ID and `parseSyncAnswer` and `stringifySyncAnswer` to exchange the server's decision. Each answer names the original PDF and saved layer, and covers every submitted key.
