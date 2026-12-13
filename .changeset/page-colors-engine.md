---
'@embedpdf/engine': minor
---

`localEngine({ pageColors: { background, foreground } })` draws every page for the screen in two colours, for a dark or a tinted theme: each pixel's lightness is mapped between the foreground (what black becomes) and the background (what white becomes). The page's pictures are left exactly as they are, and print pictures are never recoloured.
