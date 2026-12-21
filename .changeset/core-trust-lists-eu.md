---
'@embedpdf/core-trust-lists': minor
---

A new package, `@embedpdf/core-trust-lists`, trusts signers and timestamp authorities through the European Union's own trusted lists. `euTrustedLists({ fetch })` from `@embedpdf/core-trust-lists/eu` is a `TrustPort` for `validateSignatures()`: it checks the list of lists against the certificates the Official Journal printed, each national list against the certificates the list of lists gives for it, and answers a check with the services that could vouch for its signer, naming the provider, the service and the country in `trustedThrough`.

A check loads only the national list it needs, or the countries you name up front, or all of them. A list is refreshed on a schedule, never goes back to an older one, and every signature of one check is judged against the same version. A list that can't be used is a gap in the verdict, never a reason to trust or distrust. `indexedDbTrustListCache()` keeps the lists between visits. `trustListRoute()` from `@embedpdf/core-trust-lists/server` is the route a page fetches the lists through, by name. It calls only public addresses, and by default connects to the address its check found. `readEuTrustedLists()` and `trustList()` read the lists on a server and hand them to a page as a snapshot, and `createTestTrustList()` makes signed lists for tests.
