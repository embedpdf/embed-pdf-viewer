---
'@embedpdf/engine-core': patch
---

`analyze()` and `validateSignatures()` read `unchanged` when only data to check signatures with was added after a signature, as Acrobat says "not modified" (`SIGNATURE_POLICY_VERSION` 10). They read `permitted`, as they do for a filled-in field.

The same holds for what is written beside it: the document information and metadata, the catalog's version and extensions, and the flags and default resources of the form. A filled-in field, a comment, a new field and another signature still read `permitted`. A certification that allows no changes still refuses all of it.

**The drawing of a field.** When an update gave a field another drawing and wrote the field itself again as it was, the change was missed and could read `unchanged`. It reads `permitted`, as it does when the field is left alone. A drawing that two fields share reads `forbidden` then, also when a signature locks one of them.

**What a timestamp copied.** Some software gives the page a copy of its resources, or the file a copy of its catalog, when it adds a document timestamp. A signature before it stays `permitted` when an app then writes the original again as it was. It read `forbidden`.
