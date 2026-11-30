---
'@embedpdf/web': minor
---

Add `FORM_BUTTON_FILL`, the style of the see-through button the form layer puts over a push button, a signature field and an image field. It fills the field's box and shows no outline of its own, so the browser's focus outline never shows on these fields: the layer draws its focus ring (`formFocusRingStyleOf()`) above them while they hold the cursor.

Add `bindPressFocus()`, which puts the cursor in a field box's own control after a press by hand that left the cursor nowhere, or in an element around the box. Safari gives a pressed button no focus, so there a pressed push button, signature field or image field was not the form's focused field. It acts on a click the browser made for a press only: a click from a script, whatever click count it gives itself, and a click from the keyboard move no cursor, and a press that moved the cursor elsewhere keeps it there.
