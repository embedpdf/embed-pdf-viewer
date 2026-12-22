---
'@embedpdf/engine-core': minor
---

A signature needs no field: `doc.signatures.prepare({})` seals or certifies a document with nothing to place on a page first.

- Without a `field` the engine makes one, as it does for a document timestamp: a name no other field has (`Signature1`, `Signature2`, and so on) and one widget of no size on the first page, in the same revision as the signature. `SignaturePrepared.field` names it. It failed with `InvalidArg`.
- It works on a certified document that allows signing, where creating a field is refused.
- It needs `doc.sign`, not the right to sign a group's fields, and takes no `appearance`.
- `SIGNATURE_WITHOUT_FIELD_SINCE` is the version it arrived in on the wire.
