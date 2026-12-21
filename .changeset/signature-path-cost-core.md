---
'@embedpdf/core-signature': patch
---

Signature validation bounds the work of finding a certificate path and reports `trust: 'unknown'` when a limit is exceeded. The limits are 1,000 candidate certificates per path, 50 candidates for one issuer, and 1,000 certificate signature checks per validation. The issuer lookup matches composed and decomposed Unicode spellings of the same name.

If the engine reports that the document's security store is too large to read, trust and revocation are unknown for every signer and timestamp. In each case `trustProblem` is `'other'` and `trustReason` names the limit.
