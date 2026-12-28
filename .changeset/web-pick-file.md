---
'@embedpdf/web': minor
---

`browserPlatform()` also asks for files, with the browser's file dialog, for a kernel you create yourself: `createKernel({ platform: browserPlatform() })`.

`pickFile()` takes `accept: null` for any file. `pickRequestedFile()` is deprecated and goes in 4.0: the stamp and attachment tools open the dialog by themselves.
