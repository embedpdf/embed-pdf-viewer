---
'@embedpdf/plugin-form': minor
---

The form plugin's host lens can write the day of signing again: `setSigningDate()` writes today's date into the session's own `date-signed` fields whatever they hold, as one change and one step to undo, in each field's date pattern, else `yyyy-mm-dd`. The signature plugin's `finish()` calls it right before it signs, so the signed revision holds the day of signing, not the day `prefill()` ran. A field anyone fills in is skipped, as `prefill()` skips it, and so is one that holds today's date already. It resolves `{ applied, skipped, failed }`, as `setValues()` does.

`commitDraftTexts()`, also on the host lens, writes every field's draft at once, as leaving each box would, and resolves each write's result. It is what a download already did before it read the file; `finish()` calls it before it checks the form, so the text someone is still typing is what gets checked and signed.

`validateConfirmed()`, also on the host lens, is `validateValues()` of the form as the engine holds it: it reads the form from the engine for the check, so none of the session's pending changes is in it, and resolves what `validateValues()` resolves with the form it read (`snapshot`; the new type is `FormConfirmedValidation`). `finish()` calls it once the engine has prepared the signing and takes no change, so its last check is of exactly what the signature covers. It writes nothing and doesn't change what the form plugin shows.
