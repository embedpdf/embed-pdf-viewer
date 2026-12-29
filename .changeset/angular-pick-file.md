---
'@embedpdf/angular': minor
---

`provideEmbedPdf()` takes a `pickFile`: when a tool needs a file, it's asked for one instead of the browser's file dialog.

```ts
provideEmbedPdf(
  {
    engine,
    pickFile: (request) =>
      request.kind === 'stamp' ? inject(StampPicker).pick() : pickFile(request),
  },
  withAnnotation(),
);
```

It gets `{ kind, accept, documentId, tool }`: what the file is for, which files make sense, the document it goes into, and the tool with the spot the user clicked. It returns a `File`, or `null` when the user picks none. It's called in an injection context, so it can use your services, and `EpdfViewer.updateSettings({ pickFile })` changes it while the viewer runs.

- **You no longer need `withFilePicker()`.** The stamp and attachment tools open the browser's file dialog by themselves. An app that left it out on purpose turns that off with `pickFile` as `() => null`.
- `withFilePicker()` is deprecated. A function you pass to it works until 4.0.
- `pickFile()`, the viewer's own way, can be imported from `@embedpdf/angular/runtime`, for what you leave to it.
