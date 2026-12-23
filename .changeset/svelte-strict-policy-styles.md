---
'@embedpdf/svelte': patch
---

Pages, layers and toolbars draw under a Content-Security-Policy without `'unsafe-inline'`. The components set their own fixed styles through the browser's style objects; Svelte wrote them into an HTML string, whose `style` attributes such a policy refuses.
