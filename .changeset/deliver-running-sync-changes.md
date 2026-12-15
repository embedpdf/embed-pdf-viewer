---
'@embedpdf/engine': patch
---

Send an annotation change to its `sync.onChange` handler when the handler stops, or the document closes, while the change is still running. A handler now gets every change asked for while it listened, and `close()` resolves after the last one is handed over.

A handler can be called after its stop function, for a change asked for before. Each call still comes before the change's own promise resolves.
