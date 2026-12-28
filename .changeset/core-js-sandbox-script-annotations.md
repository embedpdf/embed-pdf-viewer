---
'@embedpdf/core-js-sandbox': minor
---

A script can ask for the annotations of any page while it runs. Reading them doesn't count toward `maxExecutionMs`, so a script that goes through every annotation of a long document isn't stopped for it.
