---
'@embedpdf/engine-core': patch
---

`analyze()` and `validateSignatures()` compare a form with the one it replaces when a later change keeps it somewhere else in the file, as Acrobat does (`SIGNATURE_POLICY_VERSION` 10).

- A form that moved to another object reads `permitted` when it says the same, also when a field is filled in or signed in the same change. It read `forbidden` in most cases.
- A form that moved between the document catalog and an object reads `forbidden`. It read `permitted` in some cases.
- A form that lost a field or gained anything a later change may not add reads `forbidden` wherever it moved, and so does a document whose form was removed. Both read `permitted` in some cases.
