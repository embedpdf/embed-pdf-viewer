---
'@embedpdf/core-signature': patch
---

Checking a signature's trust no longer stalls or runs out of memory on a file built to make the search for a certificate path expensive. A file that offers more than 1,000 certificates for a path, more than 50 as one certificate's issuer, or a search that would need more than 1,000 signature checks in one validation now gives `trust: 'unknown'` with the `trustProblem` `'other'` and a `trustReason` that names the limit. Real signed files need a handful of each, and their verdicts are unchanged. Each check of a certificate under an issuer's key is made once for a whole validation, and only the one path that is validated is handed to PKI.js, where every path was listed before.
