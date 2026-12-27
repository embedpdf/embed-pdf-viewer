---
'@embedpdf/core': minor
---

`documents.save()` saves the document: the PDF with every change goes to the viewer's new `saveFile`, or to the browser as a download. It resolves `{ status: 'saved' }`, or `'cancelled'` when `saveFile` rejects with an `AbortError`. The changes stay unsaved until the file is stored, so a failed upload loses nothing, and people can go on working meanwhile.

- `saveFile` and `printer` are settings of the viewer, beside `openUri` and `fetch`: `kernel.updateSettings()` changes them while it runs, and `null` is the viewer's own way again. `createKernel({ printer })` still sets the printer they stand in for.
- `PlatformToken` has `saveFile(file, { purpose })`, to save a file of a plugin or component of your own with the app's `saveFile`.
- `createDocumentCommands()` needs no `saveFile` any more: `document:download` runs `documents.save()`.
- One save of a document runs at a time, also when it closed and opened again meanwhile with the same id, so a slow upload never replaces a newer file.
- A settings change takes an object with a function of its own whole, such as a printer or a signing key: half of one no longer passes type checking.
- For plugins, `ctx.afterSave(run)` runs once a save worked, and `ctx.aroundDownload()` says whether the file is read for a save (`saving`).

If you create a kernel yourself, pass `platform: browserPlatform()` from `@embedpdf/web`: without a `platform`, and without a `saveFile` of your own, nobody saves files, and the `document:download` and `snapshot:save` commands reject with `unsupported`.
