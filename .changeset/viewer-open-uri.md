---
'@embedpdf/viewer': minor
---

A new `openUri` option opens the links in a document your way instead of in a new tab: every website, email address and phone number, from a link, a button, the outline or a script.

```js
EmbedPDF.init({
  target: '#viewer',
  src: '/contract.pdf',
  openUri: (uri) => askFirst(uri),
});
```

It gets the address, already checked, and `{ documentId }`, during the user's click, so it may open a window. Set `openUri` on the running `<embedpdf-viewer>` element to change it, or `null` to give links back to the browser. `openExternalUri()`, exported next to the viewer, is the viewer's own way, for the links you leave to it.

An `alert` you set for a document with `setUiAdapter()` stays when the user switches to another tab and back.
