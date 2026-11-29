---
'@embedpdf/plugin-form': minor
---

`form.validateValues()` checks the whole form against its own rules without writing, `validate()` also lists every required field, and a signature field with a mark drawn in it counts as filled in.

- **A signature field is filled in once it is signed or a mark is drawn in it.** Before, it stayed empty until it was signed, so a required signature field could never be completed where marks are drawn without signing (the signature plugin's `'visual'` mode). A box's `empty`, `validate()`, `focusNext({ empty: true })` and the placeholder all follow the one rule. Taking the mark out makes the field empty again.
- **`validate()` returns `required` too:** every required field the user fills in, empty or not, in page order, so "2 of 5" is `required.length - missing.length` of `required.length`. For a signature field it asks the right to sign the field, where it asked the right to fill it in: a signer whose scope has `fields:sign` for their group and no fill right for it now has their signature field counted, and a user who may fill in every field but sign only some is no longer asked for the others' signatures.
- **`validateValues()`** resolves what `validate()` returns, and `invalid`: each field of the user's whose value one of the field's own rules refuses, as `{ field, message }` with the rule's message (`null` when it gives none). It runs the keystroke and validate scripts of each field that holds a value, as entering that value would, whatever the `validation` setting says; without JavaScript, a date or a time is checked against its field's `format`. It changes no value, runs no calculation or format script, raises no alert and fires no event. It finds what a batch (`setValues()`, `importValues()`), the file itself, `validation: 'none'` or a rule that reads another field let through.
- **`focusNext({ required: true })`** goes only to the fields `validate()` counts as required.
- **`fields.required`**, a CSS color, is the edge of a required field of the user's that is still empty. It is `null` at first, which shows no such edge, and `--epdf-form-field-required` wins over the color once it is given.

An app that compares the whole result of `validate()` with what it expects sees the new member, and one that keeps a whole `FormSettings` object has a new `fields.required` to give.
