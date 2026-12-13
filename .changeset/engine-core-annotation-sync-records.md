---
'@embedpdf/engine-core': minor
---

Add annotation sync records, stable keys, revision helpers and JSON codecs to `@embedpdf/engine-core`. Backends can use `checkSyncRecord` to check a write against its author's rights and stamp the accepted record with their user ID. A delete keeps whose annotation it was, so a later change to it is checked as a change to that person's annotation. Records travel as JSON with size and hash checks. Version 1 identifies an optional saved layer by its SHA-256 hash. Replies edited or created in the same batch that removes their parent retain their final contents and resources until the parent returns.

The sync planners and state tables are engine implementation details available only from `@embedpdf/engine-core/runtime`. They may change independently of the record format.
