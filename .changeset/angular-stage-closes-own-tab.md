---
'@embedpdf/angular': patch
---

`<epdf-stage [document]>` closes only the document it opened. When that document had been closed and another one was opened under the same id, the Stage closed the other one as its source changed or it went.
