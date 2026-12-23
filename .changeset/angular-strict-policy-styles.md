---
'@embedpdf/angular': patch
---

Pages, layers and toolbars draw under a Content-Security-Policy without `'unsafe-inline'`. The components set their own fixed styles through the browser's style objects; Angular wrote them as `style` attributes, which such a policy refuses, so the Stage had no layout and showed no pages. A `style` you put on a component still wins over the component's own.
