---
'@embedpdf/angular': minor
---

Make `<epdf-stage [document]>` show the document it opened and no other. It showed the active document while its own loaded, after it failed, and even after a retry opened it; now it has no pages until its own document is there. It also closes that document when the source changes or the Stage goes, whatever id the document got by then, and it no longer closes a document it didn't open. `EpdfDocuments` has the new event `idChanged$`.
