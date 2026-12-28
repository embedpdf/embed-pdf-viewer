---
'@embedpdf/plugin-commands': patch
---

A command run with an empty `documentId` no longer runs on the active document. An empty id is what a scope reads once its document has closed, so `execute('view:rotate-clockwise', { documentId: document.id })` could turn another document. Only a call that leaves the id out uses the document in scope, or the active one.
