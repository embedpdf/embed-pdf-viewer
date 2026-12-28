---
'@embedpdf/core': patch
---

A document scope keeps to its document when that document closes or hasn't opened yet. The workspace services in it (documents, commands, stamps) acted on the active document then, so a Stage left empty by `documents.close()` could download, save or print another tab's file without an error. Its reads are empty now, and its calls refuse, as they do for any document that isn't open: `documents.download()` rejects with `not-ready`. `kernel.capability(token, documentId)`, `kernel.tryCapability()` and the viewer's `forDocument(documentId)` do the same for an id that isn't open. Without a scope or an id, calls still use the active document.

The Download and Print commands are enabled only while their document is open. They were enabled for one that was loading, locked or closed, and failed with `not-ready` when run.
