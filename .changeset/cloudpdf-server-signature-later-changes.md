---
'@cloudpdf/server': patch
---

The analysis of a signature judges later changes by the rules of `SIGNATURE_POLICY_VERSION` 9, which follow Acrobat in three more places: what a comment points at, additions to a certified form whose page has a comment, and a new signature field under a name the signature locked. Cached analyses are computed again.
