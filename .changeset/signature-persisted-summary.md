---
'@embedpdf/core-signature': minor
---

Each signature verdict now has `persistedSummary`, the summary for the file as loaded whatever `until` asked for, and `invalidationPredicted`, which is `true` when a save would invalidate a signature that isn't invalid in the file. The two summaries differ only when unsaved edits were judged and they change the answer.

`invalidationPredicted` is derived from them: `summary` is `invalid` and `persistedSummary` isn't. A signature that is invalid in both was invalid before the edits. Only the check of changes after the signature runs a second time, and only when unsaved edits were judged.
