---
'@embedpdf/engine-services': minor
---

Preparing a signature with no `field` makes one that shows nowhere, on the signing candidate, as preparing a document timestamp does.

Signing a field an earlier signature locked says so: `SignatureRefused` now names the signature that locked it, and `details.lockedBy` has its index and what covers the field, in the shape of `FormField.lockedBy`. A lock on every field, or on all but a few, also covers a field the engine would make.
