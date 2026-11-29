---
'@cloudpdf/sdk': minor
---

A form field's `placeholder`, the text its author wants shown while the field is empty: `FormField` has it (a string or `null`), and `FormFieldDraft` and `FormFieldPatch` take it. It needs a server of version 3.5: an older one refuses a draft or a patch that names it.
