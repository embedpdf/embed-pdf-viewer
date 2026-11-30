---
'@embedpdf/engine-services': patch
---

The default lock of a signing asks `@embedpdf/engine-core`'s `fieldHoldsValue()` whether a field anyone fills in holds a value, where it had the rule of its own. It reads what it read, and locks what it locked.
