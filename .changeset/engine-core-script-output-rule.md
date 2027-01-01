---
'@embedpdf/engine-core': minor
---

Add `travelsWithOwnFill()`, which says what a form's scripts may write on a field the user may not fill in.

A change that fills in a field of the user's own may also carry a calculated total, and may show or hide a field. The engine checks every change with this rule, and a viewer can use it to leave out what the engine would refuse.
