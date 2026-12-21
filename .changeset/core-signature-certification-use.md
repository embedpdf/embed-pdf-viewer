---
'@embedpdf/core-signature': minor
---

A certified document's certifier is now judged for a third use, `'certification'`, so a source can trust a certificate for signatures without trusting it to certify a document. `TrustUse` is `'signatures' | 'certification' | 'timestamps'`, and a request for a document's certification asks for `'certification'`: the signature the catalog of the revision it signed names in `/Perms /DocMDP`, with a DocMDP reference of its own. A later revision can't change which signature that is. An anchor without that use gives the certification `'untrusted'`, with `'outside-limits'`.

`trustedCertificates()` entries, and ports written with `anchors()`, vouch for all three uses unless they say otherwise. A port written with `anchors()` and `timestampAnchors()` gives its `anchors()` for signatures and certifications alike.

A `trustAnchors()` answer can also name `candidates`: certificates a path may pass through on the way to an anchor, which end no path themselves. A list that names an intermediate certificate without trusting it can then help a signature whose document leaves that certificate out.

A `trustAnchors()` answer can name `restrictions` too: certificates a source lists with limits, which end no path. Each has an anchor's fields, and a path through any certificate with the same public key is held to its `uses`, `signers`, `policies` and `periods`. A list that trusts an authority only below a root, within limits of its own, gives it in `candidates` and in `restrictions`. `TrustRestriction` is the type of one.
