---
'@embedpdf/plugin-signature': minor
---

Read the current document verdict with `getDocumentVerdict()`, the `documentVerdict`
state field or `onValidated`. A check of the opened file still returns its own results
without replacing warnings about unsaved edits.
