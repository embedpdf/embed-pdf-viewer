---
'@embedpdf/engine-core': patch
---

`analyze()` and `validateSignatures()` report an earlier signature as `permitted` when a document timestamp or another signature is added in a new field to a form whose `/Fields` list is an object of its own (`SIGNATURE_POLICY_VERSION` 10). It read `forbidden`, though the same change to a list inside the form read `permitted`.

The list may gain new signature fields, at its end. A list that loses, replaces or reorders fields stays `forbidden`, and so does a form that points at another list.
