---
'@cloudpdf/contract': minor
---

A form field's `placeholder`, the text its author wants shown while the field is empty: `FormField` has it, a string or `null`, and `FormFieldDraft` and `FormFieldPatch` take it, 1 to 256 characters; the `forms.create` and `forms.update` ops of `doc.changes` carry it the same way. It arrives in 3.5: a server older than that refuses a draft or a patch that names it with `InvalidArg`, so a client sends it only to a server that has it.
