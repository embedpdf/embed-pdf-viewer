# What follows the last signature, judged by Acrobat

Thirty-eight signed PDFs that each hold one or two later revisions, every one opened and judged in
Acrobat. `observations.json` holds Acrobat's verdict for every signature in every file, with how the
file was made. It was compiled from Acrobat's own output and nothing in it was typed by hand.

`packages/core/signature/test/acrobat-validation-data.test.ts` holds the engine to it. The other
folders ask whether a signature is still valid. This one asks what Acrobat says of a valid one:
that the document has not been modified, or that it changed after it was signed.

- Acrobat Pro 26.003.22210 on macOS, Dec 31 2026 and Jan 1 2027, through Acrobat JavaScript:
  `signatureValidate()` and `signatureInfo()`.
- The test root was trusted for signed and certified documents, and issued the signer and the
  timestamp authority.
- Every file starts from the same page with a filled-in text field `note` and two signature fields,
  `buyer` and `seller`. The signatures and the timestamp are EmbedPDF's own, and the updates after
  them were written by hand.
- The files with `shared-fonts` say a price on the page and keep one list of fonts for the page and
  the form. Those with `separate-objects` keep the field's appearance dictionary and a comment's
  popup in objects of their own.

| After the signature                                         | Acrobat      | The engine    |
| :---------------------------------------------------------- | :----------- | :------------ |
| Validation data, with or without an extension               | Not modified | `'unchanged'` |
| Document information or metadata, also another title        | Not modified | `'unchanged'` |
| Another font in the form's default resources                | Not modified | `'unchanged'` |
| A filled-in field or a comment, also beside validation data | Changed      | `'permitted'` |
| Another text on the page, also beside validation data       | **Invalid**  | `'forbidden'` |
| Another font on the page, also beside a filled-in field     | **Invalid**  | `'forbidden'` |
| Any object written again, if no changes are allowed (P=1)   | **Invalid**  | `'forbidden'` |
| The page's text or font, written again as it was            | **Invalid**  | `'unchanged'` |

Acrobat's bar above the page follows the same line: it reads "Signed and all signatures are valid",
and only after a filled-in field or a comment "but with unsigned changes after the last signature".

## Where the engine says something else

- **`signed+page-text-again.pdf` and `signed+page-font-again.pdf`** hold a revision that writes the
  page's text or font again, byte for byte. Acrobat accepts that for every other object tried, and
  calls the signature invalid for what a page draws with: its text, fonts and resources. The page
  shows what was signed, so the engine says `'unchanged'`.
- **After a certification that allows form filling**, Acrobat says of every later revision that the
  changes are permitted, also of one that holds nothing but an object nobody refers to. The engine
  says what changed, so validation data reads `'unchanged'` there as well.
- **`signed+look-of-unsigned-field.pdf`** gives a signature field that nobody signed a look. Acrobat
  says that nothing was modified. A reader sees the difference, so the engine says `'permitted'`.
- **The three files with `field-drawing`** replace the stored drawing of the text field and keep its
  value. Acrobat says that nothing was modified, and on its screen nothing is: it draws the field
  from the value and shows "Agreed". EmbedPDF shows the stored drawing, "Refused" in two of them, so
  the engine says `'permitted'`, whether or not the field was written again beside it.
