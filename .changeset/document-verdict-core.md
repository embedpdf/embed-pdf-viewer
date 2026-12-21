---
'@embedpdf/core-signature': minor
---

Add `documentVerdict()`, the verdict of a whole document from the results of `validateSignatures()`: the line a PDF app leads with, such as Acrobat's bar above the page. It is `null` for a document with no signature and no document timestamp; a document timestamp counts like a signature.

Its `summary`, `persistedSummary` and `shownSummary` are a signature's four words, each the worst of the same answer of every signature. `invalidationPredicted` says a save would make the document invalid. `decidedBy` is the result whose line the document's line repeats: the worst, where one a save would invalidate reads worse than any that holds, and among equal ones the one signed first. `coverage` says whether the signature or document timestamp signed last covers the whole file, and `certification` is the certification's result, or `null`.

Each signature's result gets `shownSummary`, the answer to show: the worse of `summary` and `persistedSummary`, so it never reads better than the opened file, except for a signature that holds in the opened file and that a save would invalidate, which keeps the opened file's answer while `invalidationPredicted` says the rest. A signature that is indeterminate in the opened file and that a save would invalidate reads `invalid`.
