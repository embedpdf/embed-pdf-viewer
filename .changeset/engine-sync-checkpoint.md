---
'@embedpdf/engine': patch
---

Notify `onPending` listeners when the local worker restores pending submissions at open or unlock. Shared views can resume sending without creating a new edit or undo entry.
