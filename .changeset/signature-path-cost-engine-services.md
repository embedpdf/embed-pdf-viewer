---
'@embedpdf/engine-services': patch
---

Reading or writing a document's security store now fails with `PayloadTooLarge` if it holds or would hold more than 2,000 certificates, OCSP responses or CRLs of any one kind. Reads return no partial data. Writes count only new entries and refuse the whole batch before making changes if any kind would exceed the limit.
