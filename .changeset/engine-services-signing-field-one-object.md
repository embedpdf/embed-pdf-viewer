---
'@embedpdf/engine-services': patch
---

The field the engine makes for a seal, a certification or a document timestamp is one object with its widget, as pyHanko and DSS write it. On a certified document, a validator that looks for the signature on the page's annotation now finds it: DSS warned that the document had changes its certification doesn't allow.
