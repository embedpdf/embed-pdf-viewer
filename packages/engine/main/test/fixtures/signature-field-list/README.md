# A list of fields in an object of its own, judged by Acrobat

Nine signed PDFs, every one opened and judged in Acrobat. `observations.json` holds Acrobat's
verdict for every signature in every file, with how the file was made. It was compiled from
Acrobat's own output and nothing in it was typed by hand.

`packages/core/signature/test/acrobat-field-list.test.ts` holds the engine to it.

- Acrobat Pro 26.003.22210 on macOS, Dec 30 2026, through Acrobat JavaScript:
  `signatureValidate()` and `signatureInfo()`. Every file was asked about twice, with one answer.
- The test root was trusted for signed and certified documents. The
  timestamp authority was not, so Acrobat calls its identity unknown.
- Every file starts from the same page with a text field `note` and three signature fields:
  `buyer`, `seller` and `sender`.
- The signatures are EmbedPDF's own. The updates without a signature were written by hand.

A form's `/Fields` is a list inside the form, or an object of its own that the form points at.
Acrobat keeps every earlier signature valid when a new signature field joins the list, in both.

## Where the engine is stricter

In `list-own-form-object+lost.pdf` and `list-own-form-object+reordered.pdf` an update takes a field
off the list or changes its order. Acrobat keeps the buyer's signature valid. The engine lets the
list grow and nothing else, wherever it is kept, so it reports both as forbidden.
