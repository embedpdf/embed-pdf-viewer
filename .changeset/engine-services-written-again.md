---
'@embedpdf/engine-services': patch
---

An object that an app writes again as it was no longer changes what `analyze()` says about a signature.

- **Another font on the page.** When an update gave the page's text another font, and also wrote the list of fonts that the page shares with the form again as it was, the change was missed: it read `permitted` or `unchanged`. It reads `forbidden`, as it does without the list. A font decides which characters a reader sees.
- **A comment and its popup.** A comment that was edited, with its popup written again as it was, reads `permitted`. It read `forbidden`.
- **Changed, then restored.** `later.undoneObjectNumbers` lists only objects that hold the signed value again after an update that changed the document. It also listed objects that an app wrote again as they were, and `modifications.undone` was set for them. It is empty when something else is still changed.
