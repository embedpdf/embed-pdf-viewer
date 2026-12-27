---
'@embedpdf/plugin-actions': minor
---

A PDF's did-save action runs once the document is really saved: after your `saveFile` stored it, and not when that failed or the user cancelled. Links and buttons in the PDF work while an upload is on its way. `documents.download()` still runs it when the bytes are read.
