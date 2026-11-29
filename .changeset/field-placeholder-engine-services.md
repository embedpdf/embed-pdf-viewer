---
'@embedpdf/engine-services': minor
---

Read and write a form field's placeholder, the author's text for the empty field, by one rule on the local and the cloud engine.

- **Stored** in the field's `/EMBD_Metadata` as `/Placeholder`, beside `/Purpose`, as a PDF text string, so text in any language is kept as it was written. Never in the tooltip (`/TU`) or the default value (`/DV`). An entry that is no placeholder a write takes (another tool's, or one with space around it) reads as `null`, so every placeholder read can be written back.
- **Writes.** A create and an update take `placeholder`, on every kind of field: a text sets it, `null` takes it away, and left out it stays. One that breaks the rule fails with `InvalidArg`, and nothing is written. It is form design (`doc.forms.modify`): a fill never writes it, and it is never the field's value.
- **Changes.** An update's `expect` compares it, and an undo puts it back.
- **Copies.** A copy, an export and an import keep it.
- **Signatures.** As for every design write, a field an earlier signature locked refuses it with `ProtectedDocument`. On a field a signature covers and leaves open it is written, and the change analysis judges it as it judges a purpose: a change of the field's own entry after the signature.
