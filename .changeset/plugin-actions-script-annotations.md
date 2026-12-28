---
'@embedpdf/plugin-actions': minor
---

A PDF's scripts find the annotations of every page with `getAnnot()` and `getAnnots()`, as in Acrobat. Before, most pages were out of their reach, so a button on the first page that hides a mark on the last one did nothing.

- **They read the annotations as the user sees them,** with changes that are still being saved. This needs the annotation plugin: without it, a script still finds only those of its own page and of the page that shows.
- **A page with many annotations no longer stops its scripts.** Before, with about a thousand on a page, every script there failed for running too long, also one that uses no annotations.
- **Scripts run in a session that may not read annotations.** Before, all of them failed there. One that asks for annotations now gets none, and `onScriptDiagnosticReported` says so.
