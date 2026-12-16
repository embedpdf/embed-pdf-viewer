---
'@cloudpdf/server': patch
---

Fix HTTP 500 errors when opening password-protected PDFs on PostgreSQL with a correct password. Run `cloudpdf-server migrate up` to apply migration 054, which lets password sessions store the full 32-bit PDF permission mask.
