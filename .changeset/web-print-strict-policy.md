---
'@embedpdf/web': patch
---

Printing works under a strict Content-Security-Policy, with Trusted Types on and no `'unsafe-inline'`. The print sheets are styled through a constructed style sheet, and no longer through a `<style>` element and an HTML string, which such a policy refuses. When the policy refuses the hidden frame that prints the PDF itself (`frame-src` without `blob:`), the pages print as pictures; in Firefox, preparing that print never finished.
