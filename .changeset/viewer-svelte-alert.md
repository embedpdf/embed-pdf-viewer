---
'@embedpdf/viewer-svelte': minor
---

`<PDFViewer>` takes an `alert`: a message that a script in a document shows goes to it instead of the browser's alert, with `{ documentId, title }`. It can change while the viewer runs.

```svelte
<PDFViewer src="/order-form.pdf" alert={(message) => show(message)} />
```
