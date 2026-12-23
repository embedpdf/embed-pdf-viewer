---
'@embedpdf/viewer-angular': patch
---

`<epdf-pdf-viewer>` and the templates you put in it keep their layout under a Content-Security-Policy without `'unsafe-inline'`: the component sets its own style through the browser's style objects, not as a `style` attribute. A `style` you put on it still wins over its own.
