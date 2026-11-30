---
'@embedpdf/angular': minor
---

The form layer says which fields are required. The control of a required field has `aria-required`: a text box, a checkbox, a dropdown and a list. A radio button has none: the state is a radio group's, and a group's buttons stand apart on the page with no element around them. A signature field's and an image field's control is a button, whose role has no such state, so it has none either. Once the form's `fields.required` setting gives a color, a required field of the user's that is still empty has its edge in it, until it holds something; `--epdf-form-field-required` wins over the color. With no color given, a field looks as it did. `EpdfForm` has `validateValues()`.
