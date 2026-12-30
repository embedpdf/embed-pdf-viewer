---
'@cloudpdf/server': patch
---

The analysis of a signature judges more changes made after it the way Acrobat does: a signature given to another field, a form that moved or changed, and a new field in a list that is an object of its own (`SIGNATURE_POLICY_VERSION` 10). Cached analyses are computed again.

- A signature that a later change gives to another signature field is reported as altered.
- A form that a later change keeps somewhere else in the file is compared with the one it replaces, and a change of its default appearance, text alignment or `/NeedAppearances` is reported as an alteration.
- A changed entry of a dictionary counts as a change whatever its name is. With some unusual names it was missed.
- A document timestamp or another signature in a new field is permitted when the form's `/Fields` list is an object of its own. It was reported as an alteration.
- Validation data in a new store, another timestamp or a metadata change is permitted after a document timestamp that other software made with a copy of the page's resources or an extension. It was reported as an alteration.
- A signing that would sign a second field too, because that field already refers to the object the signature is written as, is refused with `SignatureRefused`.
