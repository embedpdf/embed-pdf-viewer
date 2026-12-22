# What may follow a signature, judged by Acrobat

Twenty-one signed PDFs that each add one thing after a signature, every one opened and judged in
Acrobat. `observations.json` holds Acrobat's verdict for every signature in every file, with how
the file was made. It was compiled from Acrobat's own output and nothing in it was typed by hand.

`packages/core/signature/test/acrobat-later-changes.test.ts` holds the engine to it: a signature
Acrobat reports as invalid must read `forbidden`, and one Acrobat reports as valid must not.

- Acrobat Pro 26.003.22210 on macOS, Dec 22 2026, through Acrobat JavaScript:
  `signatureValidate()` and `signatureInfo()`.
- The test roots were trusted for signed and certified documents.
- Every file starts from the document of `signature-compat`: one page with two text fields, two
  signature fields and a comment.
- EmbedPDF and pyHanko 0.38.2 each wrote part of the files, so neither one is judged by its own
  writing alone.

## A lock and a field that was not there yet

A signature can lock the document's form fields by name. The names it covers count for a field
that is added later too, whatever the field is for:

| The signature locks                     | Added after it                            | Acrobat     |
| :-------------------------------------- | :---------------------------------------- | :---------- |
| Every field                             | A document timestamp                      | **Invalid** |
| Every field                             | A signature in a new field, with or without a box | **Invalid** |
| Every field                             | A signature in a field that was there     | **Invalid** |
| Every field                             | Validation data, which adds no field      | Valid       |
| Every field but `ValueOne`              | A signature in the new field `Seal`       | **Invalid** |
| Every field but `Seal`                  | A signature in the new field `Seal`       | Valid       |
| `Seal` alone                            | A signature in the new field `Seal`       | **Invalid** |
| `ValueOne` alone                        | A signature in the new field `Seal`       | Valid       |

The later signature itself is valid in every one of them.

## A page with a comment

A comment names its page (`/P`), so the page can be reached through its own comment. It is still
the page, and what happens to it is judged as a change of the page:

| The document                             | Changed after the signature               | Acrobat     |
| :--------------------------------------- | :---------------------------------------- | :---------- |
| Certified for form filling, a comment on the page | A signature in a new field, validation data, a document timestamp | Valid |
| The same                                 | A form field moved                        | **Invalid** |
| Approved, a comment on the page          | The page turned, cropped, or given another content | **Invalid** |
| Approved, no comment on the page         | The page turned                           | **Invalid** |
| Approved, a comment that draws in the page's font | That font became another one     | **Invalid** |
| Approved, a comment on the page          | The page's font became another one, and is listed as a comment too | **Invalid** |
| Approved, a comment on the page          | The comment changed color                 | Valid       |
