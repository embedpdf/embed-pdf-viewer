---
'@embedpdf/viewer-svelte': minor
---

`<PDFViewer>` takes a `pickFile`: when the viewer needs a file, it's asked for one instead of the browser's file dialog.

```svelte
<PDFViewer src="/contract.pdf" pickFile={pick} />
```

It gets what the file is for (`kind`: a document to open, pages to insert, an attachment, a stamp, a stamp library or a signature), which files make sense, the document it goes into, and the spot on the page for a tool. It returns a `File`, or `null` when the user picks none. It can change while the viewer runs, and written inline is fine. `pickFile()`, exported next to the viewer, is the viewer's own way, for what you leave to it.
