---
'@embedpdf/angular': patch
---

Show the form's focus ring on a push button, an image field and a signature field while they hold the cursor. `<epdf-form-layer>` drew the ring, in the form's `focus.color`, for a text box, a checkbox, a radio button, a dropdown and a list only: after `form.focus()`, `form.focusNext()` or a press these three showed nothing, and after Tab they showed the browser's own outline. They now show the same ring as the other fields, however the cursor got there, and the browser's outline no longer shows on them. A control of your own is drawn as before: the layer adds no ring to it.

A press on one of the three now puts the cursor in it in Safari too, which gives a pressed button no focus of its own: the field is then the form's focused field, it shows the ring, and `form.focusNext()` goes on from it, as in every other browser. That holds for a signed signature field a session may only inspect, and for the layer's own control inside a control of yours (`native`).
