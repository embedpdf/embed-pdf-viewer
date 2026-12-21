---
'@embedpdf/angular': minor
---

Use `EpdfSignature.getDocumentVerdict()` for the whole document's verdict from the last check: the line a PDF app leads with, such as Acrobat's bar above the page. Templates can read it from the `documentVerdict()` signal; it is `null` before the first check and for a document with nothing signed.
