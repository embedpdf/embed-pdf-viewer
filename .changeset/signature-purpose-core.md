---
'@embedpdf/core-signature': minor
---

A signer is trusted only when its certificate is made for signing documents. A certificate whose key usage doesn't allow signing, or whose extended key usage names only other purposes, such as a web server's, is now `untrusted` with the `trustProblem` `not-for-signing` where it was `trusted`, and a good signature from it reads `valid-untrusted` where it read `valid`.
