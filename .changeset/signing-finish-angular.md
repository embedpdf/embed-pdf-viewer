---
'@embedpdf/angular': minor
---

`EpdfSignature` has `finish()` and `canFinish()`, the signature plugin's own: `finish()` seals a signer's part as their last step, and `canFinish()` says whether there is a field for them to sign. `canFinish()` updates a template or a `computed()` that calls it, as the service's other reads do.
