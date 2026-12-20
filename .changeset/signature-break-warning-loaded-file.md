---
'@embedpdf/plugin-signature': patch
---

Fix `onInvalidationPredicted` firing for a signature that is already invalid in the opened file. The event now fires only when unsaved edits are why a signature reads invalid, which the verdict's new `invalidationPredicted` says.
