---
'@embedpdf/viewer-chrome': minor
---

`<FullViewer>` takes a `saveFile` and a `printer`: every file it saves goes to `saveFile` instead of a browser download (the document, extracted pages, attachments, snapshots, the signed version of a document, and exported stamps and signatures), and every print goes to `printer`.

A save that fails makes its command fail, `document:download` and `snapshot:save` included: `commands.execute()` rejects and `onExecutionFailed` hears it.
