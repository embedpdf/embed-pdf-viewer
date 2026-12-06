---
'@embedpdf/engine-core': minor
---

Add sync records for annotations: a key for each annotation that is the same on every copy of a file, revisions, the records a local change sends, and what applying records from elsewhere or a server's answer does, so every device ends with the same annotations in whatever order the records arrive. Records can be checked as their author's own write, and travel as JSON with size and hash checks.
