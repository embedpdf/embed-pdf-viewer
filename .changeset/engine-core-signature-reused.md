---
'@embedpdf/engine-core': patch
---

`analyze()` and `validateSignatures()` report a signature as altered when a later change gives it to another signature field, as Acrobat does (`SIGNATURE_POLICY_VERSION` 10).

A signature signs the fields that hold it in the revision it seals. When an update after it set the same signature, or a copy of it, as the value of another field, both fields read as validly signed. Both now read `forbidden`, and signatures made after that change keep their own verdict. One signature that was in two fields when it was made stays valid for both, and so does a field with more than one widget.
