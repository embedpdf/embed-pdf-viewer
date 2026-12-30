# A form that moves or changes after a signature, judged by Acrobat

Thirty-seven signed PDFs, every one opened and judged in Acrobat. `observations.json` holds Acrobat's
verdict for every signature in every file, with how the file was made. It was compiled from
Acrobat's own output and nothing in it was typed by hand.

`packages/core/signature/test/acrobat-form-moved.test.ts` holds the engine to it.

- Acrobat Pro 26.003.22210 on macOS, Dec 30 2026, through Acrobat JavaScript:
  `signatureValidate()` and `signatureInfo()`. Every file was asked about twice, with one answer.
- The test root was trusted for signed and certified documents.
- Every file starts from the same page with a text field `note` and three signature fields:
  `buyer`, `seller` and `sender`.
- The signatures are EmbedPDF's own, except the seller's in
  the two `while-seller-signs` files. The updates without a signature were written
  by hand.

A PDF keeps its form (`/AcroForm`) in the catalog, or in an object the catalog points at. What
the buyer's signature says when a later revision keeps the form somewhere else:

| The form moves                 | It says the same | `/XFA` added | A field lost |
| :----------------------------- | :--------------- | :----------- | :----------- |
| From one object to another     | Valid            | **Invalid**  | Valid        |
| From an object to the catalog  | **Invalid**      | **Invalid**  | **Invalid**  |
| From the catalog to an object  | **Invalid**      | **Invalid**  | **Invalid**  |

The seller's signature, made after the move, is valid in every one of them.

In four files the list of fields is an object of its own as well. A form that moves to another
object keeps the earlier signatures valid while its list gains a signature field. In
`form-object+moved-and-signature-reused.pdf` the same step gives the buyer's signature to `seller`,
and both fields are invalid.

## What the form itself may change

A font, `/DA`, `/Q` and `/NeedAppearances false` were also asked about with a form that moves to
another object, and a font and `/DA` under a certification that allows form filling, with the same
answers.

| A later revision                                             | The buyer's signature |
| :----------------------------------------------------------- | :-------------------- |
| Changes a font in the default resources (`/DR`)              | Valid                 |
| The same, `/DR` an object of its own                         | Valid                 |
| The same, and the page draws with that object too            | **Invalid**           |
| Changes the default appearance (`/DA`)                       | **Invalid**           |
| Adds a text alignment (`/Q`)                                 | **Invalid**           |
| Adds `/NeedAppearances false`                                | **Invalid**           |
| Takes `/NeedAppearances true` away                           | Valid                 |
| Frees the object that holds the form                         | **Invalid**           |

In `form-object+certified-p2+to-new-object-perms-gone.pdf` the form moves and says the same, and the
catalog loses `/Perms`. The certification is invalid.

Once a form says `/NeedAppearances true`, Acrobat no longer lists the signed field at all, so there is
no file for that.

## Where the engine is stricter

In `form-object+to-held-object-lost.pdf` the form loses its text field. Acrobat keeps the buyer's
signature valid. The engine lets a form gain signature fields and nothing else, whether it moves or
not, so it reports the change as forbidden.

In `form-object+other-font.pdf` only the font of the form's default resources changes. The engine
accepts a changed font when the same revision writes the form or moves it, and reports it as
forbidden here.
