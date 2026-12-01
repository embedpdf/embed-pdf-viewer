---
'@embedpdf/engine-runtime': minor
---

`EPDFForm_AttachWidget` takes the new widget's value (`export_value`, before `split_objnum`). A checkbox or radio group may name its values in a list in the field (`/Opt`), as Acrobat does for values that repeat or aren't plain names: a widget's value is the list's entry at its place, and its on-state only a key. The new widget's value now goes in that list at its place, so it reads back as given; before, it had no entry and read `Yes`. A field without a list refuses a value other than the on-state. `EPDFForm_DetachWidget` takes the widget's entry out of the list, so the widgets after it keep their values; before, each read the value of the widget before it. A list that is an object of its own, or a parent field's, stays as it is: the field gets a list of its own. The new `EPDFForm_HasFieldValuesList` reads from the form model whether a checkbox or radio group has such a list.
