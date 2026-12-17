---
'@embedpdf/plugin-print': patch
---

Reject the `print()` task, instead of throwing an uncaught `SecurityError` and never settling, when the browser has no built-in PDF viewer (Chrome on Android, or desktop Chrome set to download PDFs) and the print frame cannot be reached. Apps can now catch the failure and fall back, for example to a download.

See [#559](https://github.com/embedpdf/embed-pdf-viewer/issues/559) and [#417](https://github.com/embedpdf/embed-pdf-viewer/issues/417).
