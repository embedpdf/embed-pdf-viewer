---
'@embedpdf/engine-core': patch
---

Keep the final accepted version of each annotation when applying sync records, including the checked author and the owner of a deletion. Apply results still identify the records the caller submitted.

Keep peer revision ordering separate from server answers. Pending edits preserve the newest confirmed server row even when replies arrive out of order or a server revision matches a provisional one.
