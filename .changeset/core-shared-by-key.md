---
'@embedpdf/core': minor
---

New `sharedByKey(create)`, next to `memo` and `memoByKey`: one object per key for as long as anyone holds it, then it's freed, and its key with it. Keys are primitives, such as a document's id. A workspace plugin can use it for what it caches by document, so a closed document doesn't stay in memory.
