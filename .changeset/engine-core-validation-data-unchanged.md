---
'@embedpdf/engine-core': patch
---

`analyze()` and `validateSignatures()` read `unchanged` when only data to check signatures with was added after a signature, as Acrobat says "not modified" (`SIGNATURE_POLICY_VERSION` 10). They read `permitted`, as they do for a filled-in field.

The same holds for what is written beside it: the document information and metadata, the catalog's version and extensions, and the flags and default resources of the form. A filled-in field, a comment, a new field and another signature still read `permitted`. A certification that allows no changes still refuses all of it.
