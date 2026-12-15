---
'@embedpdf/viewer': minor
---

Give a `documents` entry an `id` of your own, and the options a document opens with: `identity`, `scope`, `sync`, `syncStorage` and `annotationNamePrefix`. An option an entry gives replaces the viewer's for that document.

The `id` names a document the viewer reads itself (a URL, a `File` or bytes) in every event and in what you keep per document, such as a sync room. The viewer never changes an `id` you give: the second document under one fails to open, with a `conflict` error in its tab.
