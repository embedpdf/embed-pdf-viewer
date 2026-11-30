---
'@embedpdf/plugin-form': minor
---

The form plugin's host lens can write the day of signing again: `setSigningDate()` writes today's date into the session's own `date-signed` fields whatever they hold, as one change and one step to undo, in each field's date pattern, else `yyyy-mm-dd`. The signature plugin's `finish()` calls it before it checks the form, so a rule of the form that reads the day of signing is asked with the day that is signed, and the signed revision holds that day, not the day `prefill()` ran. A field anyone fills in is skipped, as `prefill()` skips it, and so is one that holds today's date already. It resolves `{ applied, skipped, failed }`, as `setValues()` does.

`commitDraftTexts()`, also on the host lens, writes every field's draft at once and resolves each draft's result. The signature plugin calls it before a signing, so the text someone is still typing is what gets checked and signed.

A draft now leaves in these ways and no other: the form takes it; text is typed in its place; `discardDraftText()` gives it up; or, once its box was left, its field takes another value. Before, any write of a draft took it, whatever the form said. What an app with its own text boxes sees:

- **`commitDraftText()` keeps a draft the form's own rules refuse.** Called again for it, it asks the form again and resolves that result, where it resolved `null`. `commitDraftTexts()` tells that draft as `rejected` each time without writing it, so a signing is refused until the person has dealt with it. Call `discardDraftText()` when a box that was left shows its field's value again and is left once more; the form layer's own text box does.
- **A download asks the form about a draft once,** as before, and leaves a refused one in its box: leaving that box afterwards asks the form again, and `onValidationRejected` fires again.
- **A draft whose write fails stays** when a download or `commitDraftTexts()` wrote it, and the next one writes it again. When `commitDraftText()` rejects, the draft is gone, as before: the box puts the field's value back.
- **A draft is written once while its write is on its way.** `commitDraftText()` for a draft a download is writing resolves that write's result, where it resolved `null`.

`validateConfirmed()`, also on the host lens, is `validateValues()` of the form as the engine holds it: it reads the form from the engine for the check, so none of the session's pending changes is in it, and resolves what `validateValues()` resolves with the form it read (`snapshot`; the new type is `FormConfirmedValidation`). `finish()` calls it once the engine has prepared the signing and takes no change, so its last check is of exactly what the signature covers. It writes nothing and doesn't change what the form plugin shows.
