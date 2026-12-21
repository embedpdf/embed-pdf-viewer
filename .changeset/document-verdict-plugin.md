---
'@embedpdf/plugin-signature': minor
---

Add `getDocumentVerdict()`, the whole document's verdict from the last check: the line a PDF app leads with, such as Acrobat's bar above the page. It is made from the same verdicts as `listVerdicts()`, with `documentVerdict()` from `@embedpdf/core-signature`, and is `null` before the first check and for a document with nothing signed. The signature state has it as `documentVerdict`, and `onValidated` carries it beside `verdicts`. The `DocumentVerdict` and `DocumentCoverage` types are exported.
