---
'@embedpdf/angular': minor
---

`provideEmbedPdf()` takes a `saveFile` and a `printer`: every file the viewer saves, and every print, goes to them instead of a browser download and the print dialog.

```ts
provideEmbedPdf(
  {
    engine,
    saveFile: (file, { purpose, documentId }) =>
      purpose === 'document:download'
        ? inject(Uploads).put(documentId, file)
        : saveFile(file),
  },
  withStage(),
);
```

`saveFile` gets the `File`, what it is (`purpose`) and `{ documentId }`. Look at `purpose`: a snapshot comes from a document too, and only `'document:download'` is the document itself. `EpdfDocuments` has a new `save()`: it saves the document with it, waits for it, and keeps the changes unsaved when it fails.

`saveFile` and the printer's methods are called in an injection context, so they can use `inject()`. `EpdfViewer.updateSettings({ saveFile, printer })` changes both while the viewer runs. `saveFile()` and `browserPrinter()`, the viewer's own ways, can be imported from `@embedpdf/angular/runtime`; `saveFile()` now also takes a `File`.
