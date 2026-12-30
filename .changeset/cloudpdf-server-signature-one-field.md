---
'@cloudpdf/server': patch
---

The analysis of a signature reports it as altered when a later change gives it to another signature field, as Acrobat does (`SIGNATURE_POLICY_VERSION` 10). Cached analyses are computed again.

A signing that would sign a second field too, because that field already refers to the object the signature is written as, is refused with `SignatureRefused`.
