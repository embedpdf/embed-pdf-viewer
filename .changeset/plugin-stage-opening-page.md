---
'@embedpdf/plugin-stage': minor
---

The page a PDF opens on no longer moves a view that your app or the user already chose. A `goToPage()` before or as the document opens, a view you restored and a page the user scrolled to all stay, whatever the PDF asks for. A document nobody moved yet opens where the PDF says. `resetView()` before the document shows now counts as well: it was lost to a page asked for earlier.
