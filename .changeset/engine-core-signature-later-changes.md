---
'@embedpdf/engine-core': patch
---

`analyze()` and `validateSignatures()` follow Acrobat in three more places when they judge a change after a signature (`SIGNATURE_POLICY_VERSION` 9).

- An object a comment points at, such as its page or a font, is judged by its own rules. It was judged as part of the comment.
- A signature or a document timestamp added to a certified form reads `permitted` when the page has a comment too. It read `forbidden` after a certification that allows form filling and no comments.
- A signature field added under a name an earlier signature locked reads `forbidden` for that signature. A lock on every field so also rules out a later signature or document timestamp in a new field, which the engine already refuses to make. Validation data stays `permitted`.
