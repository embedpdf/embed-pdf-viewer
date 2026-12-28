---
'@cloudpdf/engine': patch
---

A change you cancel after it was sent to the server is still announced to your own session. The server had often saved it by then: other sessions heard of it, and yours didn't, so what it showed stayed on the old version. Now a cancelled change that is already on its way runs to its end, and your session gets its event; the call itself still fails with `Aborted` right away. A change that wasn't sent yet is never sent, as before. Cancelling `signatures.prepare()` cancels the signing on the server too. Before, the document could refuse every change with `SigningPending` until that signing ran out.
