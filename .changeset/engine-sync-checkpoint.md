---
'@embedpdf/engine': patch
---

Notify `onPending` listeners when the local worker restores pending submissions at open or unlock. Shared views can resume sending without creating a new edit or undo entry. When recovery is active, wait for local storage before publishing an edit or sending its submission. Other documents can continue working during that wait.
