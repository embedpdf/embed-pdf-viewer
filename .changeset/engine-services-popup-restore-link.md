---
'@embedpdf/engine-services': patch
---

An undo that brings a popup back (the undo of its delete, or the redo of its create) brings it back with its link to the note it shows, or not at all: when that note changed since, or shows another popup by then, the whole step is left alone, reported as a skipped `annotations.restore`, and nothing is written. Before, the popup came back without its link, and the note named no popup or another one.
