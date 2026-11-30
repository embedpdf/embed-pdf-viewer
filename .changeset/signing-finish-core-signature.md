---
'@embedpdf/core-signature': minor
---

`sign()` takes `afterPrepare`, a function it calls once the engine has prepared the signing and before the key is asked to sign. From the prepare until the signing is done the engine refuses every change to the document, so what is read there is exactly what the signature will cover: the place for a last check of it. When `afterPrepare` rejects, `sign()` cancels the signing and rejects with the same error, and the key signs nothing. Without the option `sign()` does what it did.
