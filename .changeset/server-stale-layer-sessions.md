---
'@cloudpdf/server': patch
---

A layer whose last write failed or was aborted is now closed in the worker once nobody asks for it, like any other idle layer. Before, its open PDF, and the temporary file of an aborted signing, stayed until the whole document closed, and it didn't count toward the most layers a document keeps open. A layer whose close fails is tried again.
