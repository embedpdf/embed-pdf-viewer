---
'@embedpdf/engine-services': patch
---

`signatures.prepare()` and `sign()` refuse a signing that would sign a second field too, with `SignatureRefused` and the name of that field.

A field in a file can refer to an object the file doesn't have. When the new signature was written as that object, the field that referred to it was signed as well.
