---
'@embedpdf/plugin-form': minor
---

`form.isDesigning()` says whether the form is being designed now, and the form's state has it as `designing`: the active tool is one of the form's design tools (`form-edit`, a field tool, or a tool of your own that carries `form-design`), the user may design, and the annotation plugin is there. Read it for a Design switch of your own, where comparing tool ids misses a tool you add.
