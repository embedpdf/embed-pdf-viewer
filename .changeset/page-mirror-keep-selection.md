---
'@embedpdf/plugin-selection': patch
---

The text geometry of pages that are no longer shown or selected is let go, so reading a long document no longer grows memory by every page visited (about 1 MB a page of text). The plugin keeps 16 pages nothing holds; the host lens has `hold(page)` for the layer that shows a page, and the pages of the selection are held while it stands.
