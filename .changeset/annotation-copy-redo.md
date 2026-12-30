---
'@embedpdf/plugin-annotation': patch
---

Reduce the delay when undoing and redoing a step that created, copied, changed
or deleted hundreds of annotations, including when an `onCreated` listener
reads the annotation list after each creation.
