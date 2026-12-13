---
'@embedpdf/engine-core': minor
---

Add `SyncApplyOptions.author` and `OpenOptions.annotationNamePrefix` to the annotation sync API. Author checks require a user ID and valid scope. A delete that arrives before the annotation now requires permission to delete the author's own annotation.

Synchronization now includes the note when creating a popup or undoing a popup move changes the note’s open flag.
