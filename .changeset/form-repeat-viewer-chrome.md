---
'@embedpdf/viewer-chrome': minor
---

The form designer's sidebar repeats the selected field on more pages. Under **On more pages** it has **From page** and **To page**, which start at the whole document, and **Repeat on these pages**: a field with a value gets one more box on each page, all of the same field, and an image field such as initials becomes a new field on each page. Each copy stands at the same place on its page, and all of them are one step to undo. A line under the button says which pages the field is on now, or that it couldn't be done. The section doesn't show for a signature field, for a document of one page, or without the right to design the form. Its seven labels, `formDesign.repeatTitle`, `repeatFrom`, `repeatTo`, `repeat`, `repeated`, `repeatTooMany` and `repeatFailed`, are translated in all fifteen languages.
