---
'@embedpdf/plugin-annotation': minor
---

`annotation.update()` and `annotation.delete()` accept `history: false`, like `import()`, to keep a change out of undo and redo. Leaving it out keeps today's behavior.
