---
'@embedpdf/engine-core': minor
---

Add client and server ordering to the local annotation sync API. Choose `sync: 'client'` or `sync: 'server'` at open and narrow `DocumentSync` by its `order` property. Omit the option or pass `null` to disable tracking. Disabled handles report `order: null`.

The package root exports the sync types, key helpers and JSON codecs. Use `SyncSubmission` to retry an edit with its original ID and `parseSyncAnswer` and `stringifySyncAnswer` to exchange the server's decision. Each answer names the original PDF and saved layer, and covers every submitted key. Unsupported change and answer versions report `InvalidArg` with reason `unsupported-version` and the expected and received versions.

Backends can use `reconcileSyncChange` from `@embedpdf/engine-core/validation` to check a submission against document permissions and existing owners, assign revisions, and return confirmed rows and refusal reasons. The package includes JSON examples for implementing the same decisions in other languages.
