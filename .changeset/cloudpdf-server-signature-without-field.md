---
'@cloudpdf/server': minor
---

`POST …/signatures/prepare` takes a signature with no `field`, as it does a document timestamp. The worker makes a field that shows nowhere, the answer names it in `field`, and it needs `doc.sign` for the document. It answered `400`.

A signing refused because an earlier signature locked the field says which one, in `details.lockedBy`.
