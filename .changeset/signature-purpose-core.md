---
'@embedpdf/core-signature': minor
---

A signer is trusted only when its certificate is made for signing documents. Its key usage, when present, must allow `digitalSignature` or `nonRepudiation`. Its extended key usage, when present, must include document signing (`1.3.6.1.5.5.7.3.36`), Adobe's (`1.2.840.113583.1.1.5`), Microsoft's document signing (`1.3.6.1.4.1.311.10.3.12`), email protection (`1.3.6.1.5.5.7.3.4`) or any purpose (`2.5.29.37.0`). A certificate that fails is `untrusted` with the `trustProblem` `not-for-signing`, and `trustReason` says whether its key usage or its extended key usage failed.

This changes results. A signer whose certificate isn't made for signing, such as a web server's, was `trusted` under a certificate you trust and is now `untrusted`, and a good signature reads `valid-untrusted` where it read `valid`. This holds for every source, a self-signed certificate listed as it is included, and also when a source couldn't answer.

Such a signer's path to the certificate you trust still holds, so whether it was withdrawn is still asked along that path: a withdrawal makes the signature `invalid`, as for any signer, and `revocation` says what was found. Long-term validation stays off for it.

Acrobat doesn't hold a certificate's extended key usage against a signer, and calls a signature from a web server's certificate valid under a root it trusts. This package refuses it, as it refuses any certificate whose extended key usage names only other purposes. For a key usage that doesn't allow signing, Acrobat calls the signature invalid, while this package reads it `valid-untrusted`: `invalid` takes proof, such as a withdrawal. A timestamp authority's certificate keeps its own rule.
