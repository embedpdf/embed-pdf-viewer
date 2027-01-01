---
'@embedpdf/core-acrojs': minor
---

A script gets a page's annotations when it asks for them, instead of all of them before it starts. `ScriptWorldInput` and `ScriptInput` take `annotsOnPage`, which answers one page's.

A sandbox of your own keeps working: it gets the annotations of the pages in `annotPages` in `annots`, as before. To let its scripts find those of every page, set `asksForAnnots` on it, and give `__acrojsRun` and `__acrojsBoot` a fourth argument: a function that answers what `input.annotsOnPage` does, as objects of the VM.
