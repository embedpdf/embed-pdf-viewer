---
'@embedpdf/plugin-annotation': minor
---

A lender says everything it paints over a record in one call, `paintOf()`: its live drawing, its accent, a placeholder (the words an empty form field shows for its purpose, which the annotation layer writes in the field's box in design mode) and an outline (the edge of a record with no border of its own and no accent). A lender without `paintOf()` is asked for `painter()` and `accentOf()` as before, and `painter()` can now be left out.

A lent record follows its lender's live drawing: when the lender lists its records again and draws one another way, or no longer draws it, the record is made again. Before, it kept the drawing it had first, with `painter()` too. A lender keeps a record as it is by handing out the same function for it.

A lender can also paint what its tools place with `toolPaintOf()`, which gives the same paint: a form field tool's ghost is then the field it places, see-through, with its look, tint, outline and placeholder.
