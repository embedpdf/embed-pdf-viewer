---
'@cloudpdf/server': patch
---

The analysis of a signature reads `unchanged` when only data to check signatures with was added after it (`SIGNATURE_POLICY_VERSION` 10). It read `permitted`, as it does for a filled-in field. Cached analyses are computed again.

**Another font on the page.** When an update gave the page's text another font, and also wrote the list of fonts that the page shares with the form again as it was, the change was missed: the analysis read `permitted` or `unchanged`. It reads `forbidden`, as it does without the list. A font decides which characters a reader sees.

A field that got another drawing while the field itself was written again as it was is reported as changed. It could read `unchanged`, also for a field that a signature locks.

A signature stays `permitted` when a document timestamp copied the page's resources or the catalog, and an app then wrote the original again as it was. It read `forbidden`.
