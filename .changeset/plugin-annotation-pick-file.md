---
'@embedpdf/plugin-annotation': minor
---

The stamp and attachment tools open the browser's file dialog without a file picker provider. Before, they did nothing until the app called `useFilePickerProvider()`, or `withFilePicker()` in Angular.

- **To pick files your own way,** give the viewer a `pickFile`. One that returns `null`, `() => null`, turns the dialog off, and so does `setFilePickerProvider(null)`.
- **A kernel you create yourself** opens the dialog with `platform: browserPlatform()` from `@embedpdf/web`.

A file isn't placed when the user switched to another tool while picking it, even if they switched back. Before, it was placed once they were back.

`setFilePickerProvider()` is deprecated in favor of the viewer's `pickFile`. A provider you set still goes first, and works until 4.0.
