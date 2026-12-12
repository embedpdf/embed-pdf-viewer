---
'@embedpdf/engine-core': minor
---

Add sync records for annotations: a key for each annotation that is the same on every copy of a file, revisions, the records a local change sends, and what applying records from elsewhere or a server's answer does, so every device ends with the same annotations in whatever order the records arrive. Records can be checked as their author's own write: the author needs a user id, and is the one who last changed the annotation. A delete keeps whose annotation it was, so a later change to it is checked as a change to that person's annotation. Records travel as JSON with size and hash checks. Version 1 identifies an optional saved layer by its SHA-256 hash. Replies edited or created in the same batch that removes their parent retain their final contents and resources until the parent returns.
