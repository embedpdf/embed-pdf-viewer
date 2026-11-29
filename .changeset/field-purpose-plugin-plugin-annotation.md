---
'@embedpdf/plugin-annotation': minor
---

A lender says everything it paints over a record in one call, `paintOf()`: its live drawing, its accent, a placeholder (the words an empty form field shows for its purpose, which the annotation layer writes in the field's box in design mode) and an outline (the edge of a record with no border of its own and no accent). A lender without `paintOf()` is asked for `painter()` and `accentOf()` as before, and `painter()` can now be left out.

A lender can also paint what its tools place with `toolPaintOf()`, which gives the same paint: a form field tool's ghost is then the field it places, see-through, with its look, tint, outline and placeholder.
