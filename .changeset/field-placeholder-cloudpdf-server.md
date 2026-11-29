---
'@cloudpdf/server': minor
---

A form field holds a placeholder, the text its author wants shown while the field is empty: a create (`POST .../form/fields`), an update (`PATCH .../form/fields/{field}`) and the `forms.create` and `forms.update` ops of a change take `placeholder`, and every field a response carries has it, a form export's too. It takes 1 to 256 characters with no white space at its start or end, or `null` for none; anything else is refused with `InvalidArg`. Writing it takes `doc.forms.modify`.

The form's and the form export's engine values are raised, so answers with the new member get new URLs.
