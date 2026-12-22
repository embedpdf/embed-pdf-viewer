---
'@embedpdf/core-signature': minor
---

The holder of a signing key can state facts inside the signature, such as an email address it checked, and reading a signature gives them back.

- `RawSigner.claimedAttributes` takes the facts, so they go on the key you pass to `sign()` or to `buildDetachedCms()`. They are written as the claimed attributes of `signer-attributes-v2` (ETSI EN 319 122-1), inside the part the key signs: changing one breaks the signature.
- `claimedEmailAddress(email)`, `claimedText(oid, text)` and `claimedBytes(oid, bytes)` make a fact. For another type, pass a `ClaimedAttribute` of your own: `{ oid, values }`, with each value in DER.
- `ParsedCms` has `claimedAttributes` and `claimedAttributesProblem`, so the `cms` of a `validateSignatures()` result has them too. `claimedTextOf()` and `claimedBytesOf()` read a value, and `EMAIL_ADDRESS_OID` is the kind of an email address. A fact is the word of whoever holds the key: a verdict says nothing about whether it is true.
- The facts are read once, when `sign()` or `buildDetachedCms()` is called: a change to the list after that changes nothing.
- Facts that can't be written fail with `InvalidArg` before anything is prepared or signed, and `details.field` names the one. So do facts with the subFilter `'adbe.pkcs7.detached'`, and facts on a CMS key, which returns a finished signature: state them where that is built.
- `sign(doc, { key })` works with no `field`: the engine makes one that shows nowhere.

A signature that states nothing has the same signed attributes as before.
