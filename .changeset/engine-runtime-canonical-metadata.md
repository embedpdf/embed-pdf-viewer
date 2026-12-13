---
'@embedpdf/engine-runtime': minor
---

`EPDFDoc_ExportDictCanonicalToOwnedBuffer` now takes a space-separated list of string keys to omit from `/EMBD_Metadata` during comparison. Pass the new argument immediately before `out_size`. Use an empty string (or `NULL` in C) to keep all keys. The list applies to the selected dictionary and, when following `Annots`, each annotation on the page. Raw exports keep every key.

Regenerate bindings and rebuild callers, including the CloudPDF server worker, before deploying this runtime. A native worker built for the five-argument signature can crash when it calls the new function.
