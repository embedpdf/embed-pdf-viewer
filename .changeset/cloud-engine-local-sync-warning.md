---
'@cloudpdf/engine': patch
---

Warn once in development when a token or grant opens a cloud document with either local annotation sync option, `sync: 'client'` or `sync: 'server'`. Omit the option or pass `null` on CloudPDF documents.
