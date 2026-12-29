---
'@embedpdf/viewer': minor
---

A new `pickFile` option asks the user for a file your way, instead of with the browser's file dialog: from a cloud drive, from your own library, or through a native app.

```js
EmbedPDF.init({
  target: '#viewer',
  src: '/contract.pdf',
  pickFile: (request) =>
    request.kind === 'document' ? pickContract() : pickFile(request),
});
```

It gets what the file is for (`kind`: a document to open, pages to insert, an attachment, a stamp, a stamp library or a signature), which files make sense, the document it goes into, and the spot on the page for a tool. It returns a `File`, or `null` when the user picks none. Files people drop on the viewer don't go through it.

Set `pickFile` on the running `<embedpdf-viewer>` element to change it, or `null` to go back to the browser's dialog. `pickFile()`, exported next to the viewer, is the viewer's own way, for what you leave to it.

In the signature maker, the area to upload a picture can be reached with the keyboard.
