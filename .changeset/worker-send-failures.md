---
'@embedpdf/engine': patch
---

A request that fails to reach the worker now rejects without blocking subsequent calls, including during startup. Clone errors identify the operation and explain how to supply plain data.
