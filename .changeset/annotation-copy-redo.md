---
'@embedpdf/plugin-annotation': patch
---

Reduce the delay when redoing hundreds of annotation copies, including when
an `onCreated` listener reads the annotation list after each creation.
