---
'@embedpdf/core-annotation': patch
---

Every render item says how it blends with the page, a drawing in progress included: `blend` is now set for a highlighter stroke, a polygon, a measurement, a callout and a text highlight while they are being made. It was set only for a made annotation, a tool's ghost and a box or a line being dragged out, and the others left the blend to their shapes. A painter puts the blend on the item's frame, so a drawing the annotation layer raises above the form's fields multiplies with the page while it is drawn, as it does once made.
