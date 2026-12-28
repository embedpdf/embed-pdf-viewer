---
'@embedpdf/core': minor
---

Add `documents.onIdChanged`, which says when a document gets its own id in place of a temporary one, with `documentId` and `previousDocumentId`. A tab starts with a temporary id when its source is a function or names no id, and gets its own while it opens, or when `retry()` opens it. The event fires before anything reads the documents again, so code that keeps an id is never behind.
