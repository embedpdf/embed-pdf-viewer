---
'@embedpdf/core': minor
---

The viewer has a setting for the files it needs, `pickFile`: a function that asks the user for one in place of the browser's file dialog. It gets `{ kind, accept, documentId, tool }`, and returns a `File`, or `null` when the user picks none. `kernel.updateSettings({ pickFile })` changes it while the viewer runs, and `null` is the viewer's own way again.

`PlatformToken` has `pickFile({ kind, accept, tool })`, for a plugin or a component of your own that needs a file. A kernel you create yourself asks for files with `platform: browserPlatform()` from `@embedpdf/web`: without a `platform` and without a `pickFile`, it rejects with `unsupported`.
