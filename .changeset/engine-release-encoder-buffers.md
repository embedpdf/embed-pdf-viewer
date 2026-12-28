---
'@embedpdf/engine': patch
---

Reduce memory spikes when scrolling quickly through a PDF by releasing page pixels and canvases as soon as the image encoder finishes with them.
