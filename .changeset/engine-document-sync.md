---
'@embedpdf/engine': minor
---

Add local annotation synchronization with `engine.open(input, { sync: true })`. The document tracks edits from open and rejects a write if its records cannot be kept, even before a listener subscribes. With tracking off, `doc.sync` reports `Conflict` with reason `sync-disabled`. Reopen the document to enable tracking.

`doc.sync.onChange` delivers local writes requested after subscription, once their events are published. `snapshot()` includes earlier changes. Both require `doc.annotate.read` and `doc.download` because records can include attachments. Key lookups require only `doc.annotate.read`. Use `apply()` to restore trusted records from the same PDF and saved layer. Remote changes preserve attribution, publish remote events and create no local undo entry. A different base returns `Conflict` with reason `other-version`.

If deleting a thread would exceed the limit for retained attachment or stamp bytes, the delete fails with `PayloadTooLarge` and the thread stays intact.

Page layout changes, flattening and applied redactions pause exchange with reason `needs-new-base`. Save and reopen to share the edited PDF. A completed signature starts a fresh sync base on the signed file.
