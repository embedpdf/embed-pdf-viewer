---
'@embedpdf/core-signature': minor
---

Use `documentVerdict()` to summarize a document's signatures and timestamps.
It returns `null` when nothing is signed. Both the document and each signature now have
a `shownSummary` for display. Check `invalidationPredicted` before showing a valid result.
