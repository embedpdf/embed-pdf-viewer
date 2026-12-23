---
'@embedpdf/engine-core': patch
---

With name prefixes, an edit or a delete that `sync.apply()` holds until its annotation arrives can no longer be lost to someone else's change with the same revision.

The second change was reported as `superseded`, even when the first was then refused, so a moderator's delete could be missing on a device that got the changes in that order. Each author's change now waits and is checked on its own. A change sent again with more rights than before is checked again too.
