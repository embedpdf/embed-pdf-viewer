# @embedpdf/core-trust-lists

## 3.12.0

## 3.11.0

## 3.10.0

## 3.9.0

### Minor Changes

- [#1279](https://github.com/embedpdf/embed-pdf-viewer/pull/1279) by [@bobsingor](https://github.com/bobsingor) – `adobeTrustLists({ fetch, engine })` from `@embedpdf/core-trust-lists/adobe` trusts signers through Adobe's two lists, the Adobe Approved Trust List and Adobe's copy of the European Union's lists, as Acrobat does. Each file is a PDF Adobe certified: it is opened with the engine you pass, when it is no larger than 16 MiB, believed only when the certificate Adobe signs its lists with certified it, its signature is its only one and covers every byte, and its one attachment is read with limits. Its entries must say it is the file asked for, since Adobe signs both with one certificate. An entry that takes a certificate away is never trusted. As with the EU's lists, a file is used only while the certificate that signed it is valid, also one held since or read from a snapshot.

  An entry with Adobe's root mark vouches for signers and timestamp authorities under it, and for a certified document's certifier only when Adobe marks it for certified documents. Its policy restrictions apply. An entry without the root mark ends no path, and can still be on the way to one that has it, in either file. A path is held to the limits of every entry it passes, the signer's own included, for every certificate with an entry's key. `trustedThrough` reads `'adobe-approved'` or `'adobe-eu'`.

  A file counts for `maxAgeSeconds` after Adobe signed it, 30 days by default, is refreshed every `refreshSeconds`, and never goes back to an older one. A file that can't be used is one gap in the verdict. `trustListRoute({ adobe: { engine } })` serves Adobe's files by name, from Adobe's own server only. `readAdobeTrustList()` checks a file on a server into a snapshot, which `trustList()` answers from when its new `lists` option names Adobe's files. `createTestAdobeTrustList()` makes a file in Adobe's shape for tests.

  The EU's lists now vouch for a certified document's certifier as for any signer.

- [#1277](https://github.com/embedpdf/embed-pdf-viewer/pull/1277) by [@bobsingor](https://github.com/bobsingor) – Add EU trusted lists to `validateSignatures()` with `euTrustedLists({ fetch })` from `@embedpdf/core-trust-lists/eu`. By default, each check loads only the countries it needs. Results identify the provider in `trustedThrough` and report unavailable lists in `trustGaps`.

  Use `trustListRoute()` from `@embedpdf/core-trust-lists/server` to serve signed lists to browsers and `indexedDbTrustListCache()` to keep verified copies between visits. For server-side verification, use `readEuTrustedLists()` with `publisherFetch()` and pass the snapshot to `trustList()`. Use `createTestTrustList()` for offline tests.

- [#1282](https://github.com/embedpdf/embed-pdf-viewer/pull/1282) by [@bobsingor](https://github.com/bobsingor) – `euTrustedLists()` and `trustList()` now check whether certificates, signing devices and timestamp authorities qualify using the same lists as the trust check. A provider name mismatch or conflicting evidence leaves qualification unknown. Use `createTestTrustList()` with service qualifications for offline tests.

### Patch Changes

- [#1278](https://github.com/embedpdf/embed-pdf-viewer/pull/1278) by [@bobsingor](https://github.com/bobsingor) – Bound the relay's cache of failed publisher requests and clear expired failures on the next lookup. A national list can load as soon as the EU directory recovers or starts listing it.
