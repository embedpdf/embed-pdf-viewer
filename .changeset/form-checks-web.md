---
'@embedpdf/web': minor
---

The form layer's helpers draw the edge of a required field that is still empty, and say that a field is required. `formColorsOf()` reads the form's `fields.required` into `colors.required` (`null` while the setting gives no color), `requiredEdgeOf(widget, colors)` gives that color for a box that is the user's, required and empty, and `widgetBoxStyleOf()` and `listBoxStyleOf()` paint it: over the box's tint edge or its `fields.border` edge, and on a field with a border of its own too. `ariaRequiredOf(required)` is the `aria-required` attribute of a control, and `toggleSaysRequired(toggle)` says whether the control of a checkbox or a radio button has it: a checkbox does, a radio button doesn't, since the state is a radio group's. The theme has `--epdf-form-field-required`, which wins over the setting's color. `FieldAsked` is the new type for what a box says about being asked for. With no color given, every box is styled as it was.
