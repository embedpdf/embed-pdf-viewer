---
'@embedpdf/plugin-form': patch
---

Keep what the user typed when one of the form's scripts fails or writes where it may not.

- **A script that fails or hangs.** The value is written, the other totals still add up, and the failed script is reported with its field. The whole change was lost when a script ran out of time.
- **A script that writes to a field the user may not fill in**, one a signature locked, or an option a dropdown doesn't have. Only that write is left out, and reported as `'field-write-refused'` or `'invalid-field-value'`. The whole change was refused, and the typed value with it.
- **A change the engine refuses for what the scripts made.** The typed value goes again on its own. When the user changed the field again meanwhile, the newer value stays. Nothing goes again when it isn't known whether the change was written, such as after a timeout.
- **A change too big for the engine.** A value whose scripts write more than the engine takes in one change, or an import of that many values, goes as several changes. It is still one step to undo.
- **A validate script that resets the form.** The value just entered stays, as in Acrobat.

Only a script that says no (`event.rc = false`) refuses a value. `validateValues()` checks a field's allowed range against the number its format makes of the text, as typing does, and still rejects when a rule can't run to its end.
