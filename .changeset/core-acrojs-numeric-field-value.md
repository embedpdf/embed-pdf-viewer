---
'@embedpdf/core-acrojs': patch
---

`field.value` gives a script a number when the field holds one, as Acrobat does, so `getField('a').value + getField('b').value` adds the two: `120` and `25` make `145`, where they made `12025`. `valueAsString` still gives the text as it was typed (`020`), and text that is not a plain decimal number stays text.
