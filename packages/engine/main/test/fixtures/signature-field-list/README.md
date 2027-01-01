# A list of fields in an object of its own, judged by Acrobat

Twenty-two signed PDFs, every one opened and judged in Acrobat. `observations.json` holds Acrobat's
verdict for every signature in every file, with how the file was made. It was compiled from
Acrobat's own output and nothing in it was typed by hand.

`packages/core/signature/test/acrobat-field-list.test.ts` holds the engine to it.

- Acrobat Pro 26.003.22210 on macOS, Dec 30 2026, through Acrobat JavaScript:
  `signatureValidate()` and `signatureInfo()`. Every file was asked about twice, with one answer. The
  files with `again` or `copied-catalog` in their name were asked about on Jan 1 2027.
- The test root was trusted for signed and certified documents. The
  timestamp authority was not, so Acrobat calls its identity unknown. The one in the `copied-catalog`
  files comes from the test root.
- Every file starts from the same page with a text field `note` and three signature fields:
  `buyer`, `seller` and `sender`.
- The signatures are EmbedPDF's own, except the first timestamp in the `other-timestamp` files. That
  one is written the way other software does it: next to its field, the revision gives the page a
  copy of its resources, or the catalog a store of validation data, an extension, or both. In the
  `copied-catalog` files it writes them in a copy of the catalog. The updates without a signature
  were written by hand.

A form's `/Fields` is a list inside the form, or an object of its own that the form points at.
Acrobat keeps every earlier signature valid when a new signature field joins the list, in both,
also when validation data follows the timestamp that added the field.

## What follows a timestamp other software made

| After such a timestamp                          | The buyer's signature |
| :---------------------------------------------- | :-------------------- |
| Validation data, in the store the file has      | Valid                 |
| Validation data, in a new store                 | Valid                 |
| A second timestamp                              | Valid                 |
| A comment on the page                           | Valid                 |
| Page resources with another font                | **Invalid**           |
| The resources it copied, written again          | Valid                 |
| The catalog it copied, written again            | Valid                 |

## Where the engine is stricter

In `list-own-form-object+lost.pdf` and `list-own-form-object+reordered.pdf` an update takes a field
off the list or changes its order. Acrobat keeps the buyer's signature valid. The engine lets the
list grow and nothing else, wherever it is kept, so it reports both as forbidden.
