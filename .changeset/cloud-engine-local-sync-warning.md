---
'@cloudpdf/engine': patch
---

Warn once in development when a token or grant opens a cloud document with `sync: true`. Annotation synchronization is available only in the local engine. Omitting the option or passing `false` stays silent.
