---
'@embedpdf/plugin-interaction': patch
---

Closing a document while a tool is armed no longer reports "a state update after the instance closed": a tool's cursor given back by a layer that unmounts after its document closed is left alone.
