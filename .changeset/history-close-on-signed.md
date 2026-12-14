---
'@embedpdf/plugin-history': patch
---

Skip clearing undo history when a signing listener has already closed the document. This prevents a state update warning after close.
