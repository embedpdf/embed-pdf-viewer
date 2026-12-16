---
'@embedpdf/engine': patch
---

Send an annotation change to its `sync.onChange` handler when the handler stops, or the document closes, while the change is still running. A handler now gets every change asked for while it listened, and `close()` resolves after the last one is handed over.

A handler can be called after its stop function, for a change asked for before. Each call still comes before the change's own promise resolves.

Every `close()` of a document now shares one close: a second call resolves when the first does, and a caller that stops waiting leaves the close running, so the changes asked for before it are still handed over. The stop function `onChange` returns ends its own call alone: called again it does nothing, also when the same function listens again by then.
