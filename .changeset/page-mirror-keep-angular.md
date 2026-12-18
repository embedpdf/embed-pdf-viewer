---
'@embedpdf/angular': patch
---

The selection layer holds its page's text geometry while the page is shown and lets it go when it unmounts, so the selection plugin can drop the geometry of pages no longer on screen.
