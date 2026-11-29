---
'@embedpdf/engine-core': minor
---

A form field holds a placeholder: `FormField.placeholder`, the text the form's author wrote to show in the field while it is empty, such as `'name@example.com'`. It is kept with the field, beside its `purpose`, and is never the field's value. Every kind of field holds one or `null`, and the engine reads nothing into it: which fields show one, and how, is its reader's to decide.

- **Writes.** `FormFieldDraft` and `FormFieldPatch` take `placeholder`: a text, or `null` for none, which a draft also says by leaving it out. It takes what a purpose takes: 1 to 256 characters with no white space at its start or end and no NUL character. Anything else is refused with `InvalidArg` (`details.field: 'placeholder'`), not trimmed. `isFieldPlaceholder()` and `checkedPlaceholder()` are the rule, as `isFieldPurpose()` and `checkedPurpose()` are a purpose's.
- **Prediction.** `formFieldOfDraft()` and `formFieldAfter()` give the placeholder as the engine reads it back.
- **Transfer.** A form bundle's field carries it, a copy and an import write it, and `completeFormBundle()` reads a bundle kept from before it with `placeholder: null`.
- **The wire.** `FormFieldDTOSchema` reads a field of a server older than placeholders with `placeholder: null`, and the draft and patch schemas take the member. `FIELD_PLACEHOLDER_SINCE` (`'3.5'`) is the version it arrives in on the wire.
- **Conformance.** `runFieldPlaceholderConformance()` and its fixtures `FIELD_PLACEHOLDER_PDF` and `FIELD_PLACEHOLDER_SIGNED_PDF` hold both engines to the rules: text in any language through a save, an undo, a copy and an import, and what a signature allows.

A field built by hand as a `FormField` (a test fixture) needs `placeholder`.
