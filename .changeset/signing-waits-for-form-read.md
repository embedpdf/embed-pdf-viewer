---
'@embedpdf/plugin-signature': patch
---

`sign()`, `finish()`, `completeSignature()` and `addValidationInfo()` resolve once the signed document is read again. Before, they resolved as soon as the engine had sealed it, while the form plugin and the signature plugin were still reading the new version: with the engine in a worker, the form's fields read right after `await signature.finish()` showed `lockedBy: null` for the fields the signature had just locked, and a document timestamp was not listed yet. The wait never rejects, since the document is sealed by then: a signal that fires, or the document closing, only ends it, and the call resolves. `isBusy()` stays `true` until the call resolves, and a document closed while a signing runs no longer has `busy` written after it.
