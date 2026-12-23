---
'@embedpdf/viewer-svelte': patch
---

Your own toolbar items, panels and regions keep their layout under a Content-Security-Policy without `'unsafe-inline'`: the elements around them set their style through the browser's style objects, not as a `style` attribute.
