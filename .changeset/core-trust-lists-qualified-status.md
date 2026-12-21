---
'@embedpdf/core-trust-lists': minor
---

`euTrustedLists()` and `trustList()` answer qualified status by the EU's procedure (ETSI TS 119 615): the listed services a certificate's path ends at, what their records in force say about it, and what the certificate states about itself, with the Directive's rules before July 1 2016, both the time judged and the day the certificate was issued, the key's device, and a timestamp authority's status. It reads the version of each list trust read in the same check, and the procedure loads with the first question. A national list that holds criteria this version can't read, in any record, answers `'unknown'` to every question about qualified status, whether or not the extension is marked critical. A test list's records take `qualifications`, to try it without the network.
