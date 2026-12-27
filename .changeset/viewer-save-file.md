---
'@embedpdf/viewer': minor
---

A new `saveFile` option saves the viewer's files your way instead of as a browser download: to your server, to a folder, or through a native app.

```js
EmbedPDF.init({
  target: '#viewer',
  src: '/contract.pdf',
  saveFile: (file, { purpose, documentId }) =>
    purpose === 'document:download' ? upload(documentId, file) : saveFile(file),
});
```

It gets a `File`, the document it comes from, and what it is: only `purpose` `'document:download'` is the document itself, and an attachment, a snapshot or extracted pages come from a document too. The viewer waits for the promise you return, and the document's changes stay unsaved until it resolves. `viewer.documents.save()` saves from code. A save that fails also makes its command fail, `document:download` and `snapshot:save` included, so `onExecutionFailed` of `viewer.commands` hears it.

A new `printer` option gets every print instead of the browser's print dialog, for an app with a print path of its own.

Set `saveFile` and `printer` on the running `<embedpdf-viewer>` element to change them, or `null` to give files and prints back to the browser. `saveFile()` and `browserPrinter()`, exported next to the viewer, are the viewer's own ways, for what you leave to them.
