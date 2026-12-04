---
'@embedpdf/core-signature': minor
---

`sign()` works out the room for the signature when the call gives no `contentsSizeBytes`, and a signing service or timestamp authority can say how large its answers get with `maxCmsBytes`. A raw key's signature is measured from its certificates and key before it signs. A CMS key's room is its `maxCmsBytes`, which `CmsSigner`, `remoteSigner()` and `httpTimestampAuthority()` take, and a timestamp token adds its authority's `maxCmsBytes`, or 10 KB. The room is rounded up to 4096 and is never less than before, 8192, or 16384 with a timestamp authority, so a signing that fit keeps its room. A `contentsSizeBytes` that a raw key's signature can't fit is refused before the key signs, with `SignatureRefused` and `details.reason: 'too-large'`.
