---
'@embedpdf/engine-core': patch
---

`unflatten` and `flatten` now refuse a key with a `__proto__`, `constructor` or `prototype` segment, and `unflatten` follows only the fields its result holds itself.
