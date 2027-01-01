---
'@embedpdf/engine-services': patch
---

Write a formatted value into a text field whose file doesn't say which font to draw it with.

Some files leave out a field's default appearance (`/DA`). A value its format script made a text for was refused with "the appearance text could not be drawn", and the whole change with it. The value is now written, as a value without a format always was.
