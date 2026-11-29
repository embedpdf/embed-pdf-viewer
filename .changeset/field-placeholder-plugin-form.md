---
'@embedpdf/plugin-form': minor
---

An empty field shows its own placeholder, the text its author wrote, before its purpose's label. What `listWidgets()` gives as a box's `placeholder` now follows one rule, while filling, in design mode and in a field tool's ghost: the field's own `placeholder`, shown as written and never translated; else the label of its purpose, in the viewer's language; else nothing. The conditions are the ones a label had: a text field, a dropdown, a signature field and an image field show it, while the field is empty, a signature box holds no drawn mark, and, while filling, the field is the user's.

- `form.update(ref, { placeholder })` and `form.create({ placeholder })` write it, and `null` takes it away. One the engine would refuse (an empty string, white space at an end, more than 256 characters) is rejected with `invalid-input` before anything shows or is sent, and never trimmed. A CloudPDF server older than placeholders refuses the change itself, which the verb rejects as `unsupported` with the engine's details.
- `getFieldSettings()` lists `placeholder` after the tooltip for the four kinds that show one: a `text` setting with `trimmed: true` and `maxLength`, the most characters a placeholder takes (the engine's `FIELD_PLACEHOLDER_MAX_LENGTH`). A panel writes a `trimmed` text without the white space typed at its ends, and `null` when nothing is left, and gives its input the setting's `maxLength`, so typing stops there and a longer paste is cut to it. `FormFieldSetting` has the new variant.
- A field tool gives its fields one: `formPlugin({ tools: [{ id: 'form-iban', extends: 'form-text', field: { placeholder: 'NL12 ABCD 0123 4567 89' } }] })`. The ghost shows it before the click, and a tool whose placeholder no field can have is refused when the document opens.
- A copy keeps it, and an undo puts it back in one step.

A field with a purpose and no placeholder of its own shows what it showed.
