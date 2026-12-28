---
'@embedpdf/core-acrojs': minor
---

A PDF's script can read the page a field is on with `page`, as in `event.target.page`. It is a zero-based number, or an array of them when the field has more than one box, as in Acrobat. To give your own scripts the pages, pass the document's to `scriptFieldsFromSnapshot(snapshot, pages)`.

`getAnnot()` without a page finds nothing. Before, it searched every page it had, and could return an annotation of another page. `getAnnots(0)` now gives the annotations of that page, like `getAnnots({ nPage: 0 })`.
