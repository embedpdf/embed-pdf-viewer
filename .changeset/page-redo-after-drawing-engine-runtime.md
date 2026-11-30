---
'@embedpdf/engine-runtime': patch
---

Redoing a page's delete deletes the page again after its annotations or form fields were drawn. When the page held annotations or fields of the file without a stored appearance, drawing them for the first time after the undo left a copy of each among the document's changes, so the redo took the page for one someone had changed and left it in place.
