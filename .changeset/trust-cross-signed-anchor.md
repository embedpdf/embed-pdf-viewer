---
'@embedpdf/core-signature': patch
---

A certificate path that leads to one of your anchors is trusted when the certificates offered with it also hold a cross-signed copy of that anchor. Before, the copy, whose own issuer was not offered, stopped the search for every path: the signer or the timestamp's authority read as untrusted, and the reason named the anchor as a certificate without an issuer. DigiCert's public timestamp authority sends such a copy of "DigiCert Trusted Root G4" with its tokens, so its timestamps read as untrusted with that root among your anchors. A cross-signed intermediate whose other issuer is not offered did the same.

The search now follows only issuers that lead to an anchor. A path that reaches an anchor and fails there for another reason, such as an expired certificate, gives that reason. Validation also finishes when two of the certificates offered issued each other; before, it never did.
