---
'@embedpdf/viewer-chrome': patch
---

The Form design switch follows the form plugin's `isDesigning()`, where it knew seven tool ids. Under any other field tool, such as `form-image` or a tool of your own, it read off while the form was being designed, a press on it switched design on again where it should end it, and picking a field in the design sidebar dropped the tool for `form-edit`. A user who may not design no longer sees the switch on under `form-edit`.

`isFormDesignTool()` of `@embedpdf/viewer-chrome/commands` is deprecated: it knows those ids only. Ask `form.isDesigning()`, or `isDesigningForm()` in a command.
