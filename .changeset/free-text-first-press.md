---
'@embedpdf/plugin-annotation': patch
---

Fix the first press after typing in a free text box being lost when another drawing tool was picked: picking a tool other than the default one now ends the text edit (the typed text is kept), so the first press goes to the new tool.
