---
'@embedpdf/core': patch
---

`documents.onActiveChanged` fires once for a change, after every subscriber has read it, with the document that is active in the end. When a subscriber switched tabs during the change, it fired twice.
