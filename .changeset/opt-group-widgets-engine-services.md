---
'@embedpdf/engine-services': minor
---

`addWidget()` and `repeat()` add widgets to a checkbox or radio group whose values a list in the field names (`/Opt`, `hasValuesList`): the new widget's value goes in the list at its place, so it reads back the value it was given and goes on with that value. A value the group has takes that value's on-state, and a new value the lowest number the group's widgets don't use; a repeat keeps each source's. Their undo takes the entries back out of the list and their redo puts them back, and removing or deleting a widget takes its entry out, so the widgets after it keep their values. A checkbox or radio group is read with `hasValuesList`.
