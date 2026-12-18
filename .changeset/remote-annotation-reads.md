---
'@embedpdf/engine-services': patch
---

Speed up remote annotation updates on pages with many comments. Individual edits and edits applied together can read the annotation being updated without repeatedly reading the whole page.
