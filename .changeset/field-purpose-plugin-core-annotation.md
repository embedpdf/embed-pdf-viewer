---
'@embedpdf/core-annotation': minor
---

A lent record can carry a `placeholder` (`RecordPlaceholder`: a few words and their color), which its render item hands to the layer: what an empty form field is for, shown in design mode.

A lent record can carry an `outline` too (`RecordOutline`: the lender's edge for a record with no border and no accent), and an accent can name the setting its color is the value of (`setting`, a path such as `'form.fields.tintColor'`), so a renderer lets what overrides that setting, its CSS variable on the web, win over the color. `unmadeItem()` takes the lender's paint (`LentPaint`: drawing, accent, outline, placeholder), so a tool's ghost is painted through the same path as the record it places.
