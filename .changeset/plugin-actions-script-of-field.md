---
'@embedpdf/plugin-actions': patch
---

Say which field and which of its scripts a script error is about.

What `onScriptDiagnosticReported` and `onScriptFailed` carry has a `field` and a `script` when a form field's own script broke. When a script wrote to a field that can't take it, the diagnostic names that field.
