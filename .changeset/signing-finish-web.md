---
'@embedpdf/web': patch
---

A form text box that someone typed in asks the form when it is left, also when its text reads as the field's value. Before, `createTextFieldEditor` took equal strings for "nothing was edited" and gave the edit up (`discardDraftText()`). That was wrong while something else was writing the box's text, such as a download or the signature plugin's `finish()` with the cursor still in the box: the form shows a text from the first step of its write, so the box read its own text back as the field's value. Leaving the box in that moment dropped the edit, the form then refused the text, and nothing remembered it: a signing after it signed the value the field had kept. The React, Vue, Svelte and Angular form layers use this editor, so the fix reaches all four.

One thing changes for a box where the cursor is: text typed and then typed back to the field's value is written when the box is left, which runs the field's scripts and changes nothing, where before nothing was asked. A box nobody typed in still gives its edit up when it is left showing its field's value.
