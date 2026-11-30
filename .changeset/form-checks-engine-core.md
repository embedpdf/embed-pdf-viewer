---
'@embedpdf/engine-core': minor
---

`isKeystrokeOfFormat(format, keystroke)` is exported from `@embedpdf/engine-core/runtime`: whether a field's keystroke script is the one its date or time `format` goes with.

A field's `format` is read from its format script alone, so a field can show a date without checking one. This tells a caller that the file asks for the check too. The form plugin uses it to check a dropdown's date itself where the document's scripts run, since a dropdown's keystroke script is not run.
