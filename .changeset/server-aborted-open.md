---
'@cloudpdf/server': patch
---

Reading a version's signatures no longer leaves that version open in the worker when the client disconnects while it opens. Before, each such request kept the version's memory and its open file until the worker stopped.
