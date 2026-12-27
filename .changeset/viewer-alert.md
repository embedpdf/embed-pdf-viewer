---
'@embedpdf/viewer': minor
---

A new `alert` option shows a message of a script in a document your way, instead of in the browser's alert:

```js
EmbedPDF.init({
  target: '#viewer',
  src: '/order-form.pdf',
  alert: (message) => showDialog(message),
});
```

It gets the message and `{ documentId, title }`. Set `alert` on the running `<embedpdf-viewer>` element to change it, or `null` to give messages back to the browser. Only a document's messages come here, and only when the user did something: a script that runs by itself, as the document opens or before it's saved, shows none.

The page a PDF opens on no longer moves a view your app already chose: `goToPage()` as a document opens stays. A document's form plugin has `onSubmitted`, with the answers when the user submits.
