---
'@embedpdf/engine-core': minor
---

Add `OpenOptions.sync` and the `DocumentSync` interface for opt-in annotation tracking on local documents. Set `sync: true` at open to track writes before the first change listener. An edit and its sync records commit together.

Use `keyOf` and `refOf` to look up annotations, `onChange` to receive new writes, `snapshot` to read the current records and `apply` to exchange them. The package root exports the sync types, key helpers and JSON codecs. The base identifies the original PDF and, when present, the saved layer by its SHA-256 hash.
