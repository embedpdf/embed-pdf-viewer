---
'@embedpdf/viewer-angular': minor
---

`<PDFViewer>` takes an `alert`: a message that a script in a document shows goes to it instead of the browser's alert, with `{ documentId, title }`. It can change while the viewer runs.

```html
<epdf-pdf-viewer src="/order-form.pdf" [alert]="showMessage" />
```
