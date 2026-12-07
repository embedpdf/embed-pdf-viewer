---
'@embedpdf/engine-services': minor
---

The worker keeps the sync of each document a local engine opens: the key of every annotation in the file as opened, read without loading a page, and the records of each local write, worked out in the write's own job. Two new jobs apply records from elsewhere and take a snapshot. A create or update made for a record keeps the attribution the record carries and its name, even when another annotation on the page has that name, and a failed write job leaves the sync as it found it. An undo or a redo that would put an annotation back is left alone (a `skipped` item) when sync has made that annotation again since, as another object: it is back already, in the state another device gave it later.
