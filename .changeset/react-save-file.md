---
'@embedpdf/react': minor
---

`<Viewer>` takes a `saveFile` and a `printer`: every file the viewer saves, and every print, goes to them instead of a browser download and the print dialog.

```tsx
<Viewer
  engine={engine}
  plugins={plugins}
  saveFile={(file, { kind, documentId }) =>
    kind === 'document' ? upload(documentId, file) : saveFile(file)
  }
>
```

`saveFile` gets the `File`, what it is (`kind`) and `{ documentId }`. Look at `kind`: a snapshot comes from a document too, and only `'document'` is the document itself. The new `documents.save()` saves the document with it, waits for it, and keeps the changes unsaved when it fails.

Written inline is fine: each save calls the latest one, and nothing renders again. `saveFile()` and `browserPrinter()`, the viewer's own ways, can be imported from `@embedpdf/react/runtime`; `saveFile()` now also takes a `File`.
