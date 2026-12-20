---
'@embedpdf/core-signature': patch
---

A self-signed signer's certificate that you list as it is is now trusted when it isn't a certificate authority. It read `untrusted`, with the `trustProblem` `other` and the `trustReason` "One of intermediate certificates is not a CA certificate", unless its basic constraints said `cA: true` and its key usage allowed `keyCertSign`. Self-signed certificates with no basic constraints, such as a digital ID Acrobat made, with `cA: false`, or of X.509 version 1, which has no extensions, are trusted when you list them.

Such a certificate is trusted without a path, as a timestamp authority's own certificate already is: it must have signed itself and be valid at the time it is judged. Its `path` holds it twice, as the signer's and as the one you trust, and `revocation` reads `good`, as before.
