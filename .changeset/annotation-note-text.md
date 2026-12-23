---
'@embedpdf/plugin-annotation': minor
---

A note placed with the `note` tool asks for its text: the new `comments.onTextRequested` event fires with the note's `ref`, so your UI can put the cursor in a box right away. Notes your code creates, pasted notes and undo don't ask. `comments.requestText(ref)` asks for any other annotation, such as from your own Comment button. The `afterCreate.editText` setting, on by default and until now only for text boxes, turns it off for notes too.
