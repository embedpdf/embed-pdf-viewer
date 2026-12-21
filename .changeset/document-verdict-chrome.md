---
'@embedpdf/viewer-chrome': minor
---

Add a line above the page that says what the document's signatures and document timestamps add up to, where Acrobat has its bar: "Signed, all signatures are valid", "At least one signature is invalid", and so on, in all 15 languages. It reads what the headline of the worst signature reads, so it never contradicts a signature's panel: after an unsaved change a signature forbids it reads "Signed and valid, invalid once saved", and a document that was opened invalid reads invalid whatever is unsaved. It names who certified a certified document when the certification is valid, says when something the signatures allow follows the last one, says "Validating…" while a check is still to come and "Validation failed" with "Try again" when one failed, and its "Signatures" button opens the signatures panel.

The line is the new `signatures` bar of the default layout, along `main` after the mode bars, with the `{ custom: 'signature-status' }` item and its `signature:status` command. It shows only while the document has signatures. Remove it with `layout.removeBar('signatures')`, or turn it off with the `signatures.checking` feature.

The signature panels read their headline from the verdict's new `shownSummary`, with the same words as before.
