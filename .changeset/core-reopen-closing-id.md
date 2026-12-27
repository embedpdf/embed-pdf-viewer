---
'@embedpdf/core': patch
---

Open a document again right after closing it, without waiting for `close()`. `documents.open()` refused an id with `conflict` while its previous document was still closing, `openAll()` opened nothing for it, and a source function that gave that id left a failed tab. Now the new document has its tab at once, as `loading`, and opens when the old one has closed. An Angular `<epdf-stage [document]>` whose source changes to a new one with the same id, such as one with a fresh token, shows the document again instead of nothing. An id whose document is open still refuses with `conflict`.

Answers that arrive after a document closed no longer reach another document that has its id by then: a late passphrase request of a grant, or a download that clears `hasUnsavedChanges`. A `documents.retry()` whose signal was already aborted leaves the failed document as it was; its tab could no longer be closed or retried.
