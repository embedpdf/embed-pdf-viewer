---
'@embedpdf/core-signature': minor
---

A certified document's certifier is now judged for a third use, `'certification'`, so a source can trust a certificate for signatures without trusting it to certify a document. `TrustUse` is `'signatures' | 'certification' | 'timestamps'`, and a request for the signature a document's `/Perms /DocMDP` names asks for `'certification'`. An anchor without that use gives the certification `'untrusted'`, with `'outside-limits'`.

`trustedCertificates()` entries, and ports written with `anchors()`, vouch for all three uses unless they say otherwise. A port written with `anchors()` and `timestampAnchors()` gives its `anchors()` for signatures and certifications alike.

A `trustAnchors()` answer can also name `candidates`: certificates a path may pass through on the way to an anchor, which end no path themselves. A list that names an intermediate certificate without trusting it can then help a signature whose document leaves that certificate out.
