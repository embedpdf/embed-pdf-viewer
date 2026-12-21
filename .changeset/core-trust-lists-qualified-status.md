---
'@embedpdf/core-trust-lists': minor
---

`euTrustedLists()` and `trustList()` answer qualified status by the EU's procedure (ETSI TS 119 615): the listed services a certificate's path ends at, what their records in force say about it, and what the certificate states about itself, with the Directive's rules before July 1 2016, both the time judged and the day the certificate was issued, the key's device, and a timestamp authority's status. It loads the list trust already loads, and the procedure loads with the first question. A test list's records take `qualifications`, to try it without the network.
